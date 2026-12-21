package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.db.PartitionManager;
import dev.outpost.support.PlanFacts;
import java.time.DayOfWeek;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

public final class QueryGuard {

	static final List<String> TELEMETRY_TABLES = PartitionManager.TABLES;

	private static final Map<String, String> FULL_SCAN_COLUMNS = Map.of(PartitionManager.EVENT, "message",
			PartitionManager.LOG_RECORD, "body", PartitionManager.TXN, "status", PartitionManager.SPAN, "description",
			"uptime_check", "error");

	private static final DateTimeFormatter PARTITION_SUFFIX = DateTimeFormatter.BASIC_ISO_DATE;

	private static final long MIN_MATERIAL_PARTITION_ROWS = 100;

	private static final ObjectMapper PLANS = new ObjectMapper();

	private QueryGuard() {
	}

	static void assertUnderCeiling(PlanFacts facts, long ceiling, String what) {
		assertThat(facts.logicalIo()).as("shared blocks touched by %s%n%s", what, facts.plan()).isLessThan(ceiling);
	}

	static void assertNoTempFiles(PlanFacts facts, String what) {
		assertThat(facts.tempBlocks()).as("temp-file blocks for %s — a normal page should sort in memory%n%s", what,
				facts.plan()).isZero();
	}

	public static void assertNoJit(PlanFacts facts, String what) {
		assertThat(facts.jitFunctions())
			.as("functions JIT-compiled for %s (%.1f ms) — some branch of the plan, executed or not, is estimated "
					+ "above jit_above_cost, and a page pays the compile on every request%n%s", what, facts.jitMillis(),
					facts.plan())
			.isZero();
	}

	static void assertNoSequentialScanOfTelemetry(JdbcClient jdbc, PlanFacts facts, String what) {
		Set<String> scans = new LinkedHashSet<>();
		for (String table : TELEMETRY_TABLES) {
			long threshold = Math.max(MIN_MATERIAL_PARTITION_ROWS, rowCount(jdbc, table) / 100);
			for (String partition : facts.sequentialScansOf(table)) {
				if (rowCount(jdbc, partition) > threshold) {
					scans.add(partition);
				}
			}
		}
		assertThat(scans)
			.as("sequential scans of populated telemetry partitions by %s — a selective lookup must use an index%n%s",
					what, facts.plan())
			.isEmpty();
	}

	static void assertPrunesFrom(JdbcClient jdbc, PlanFacts facts, String table, Instant from, String what) {
		Set<String> allowed = partitionsFrom(jdbc, table, from);
		assertThat(partitionCount(jdbc, table))
			.as("weekly partitions of %s — pruning cannot be tested against a single-partition dataset", table)
			.isGreaterThan(allowed.size());
		assertThat(facts.partitionsScanned(table))
			.as("partitions of %s read by %s; a bound at %s allows only %s%n%s", table, what, from, allowed,
					facts.plan())
			.isSubsetOf(allowed);
	}

	static void assertWalksIndex(JdbcClient jdbc, PlanFacts facts, String table, List<String> indexes, String what) {
		assertReadsOnlyIndex(jdbc, facts, table, indexes, what);
		assertThat(facts.ran("Sort")).as("%s sorts rather than walking %s in order%n%s", what, indexes, facts.plan())
			.isFalse();
	}

	static void assertReadsOnlyIndex(JdbcClient jdbc, PlanFacts facts, String table, List<String> indexes,
			String what) {
		Set<String> family = new LinkedHashSet<>();
		for (String index : indexes) {
			assertThat(exists(jdbc, index))
				.as("index %s does not exist — the guard names an index the migrations do not create", index)
				.isTrue();
			family.addAll(indexFamily(jdbc, index));
		}

		Set<String> used = new LinkedHashSet<>();
		indexesOf(jdbc, table).forEach((name, relation) -> {
			if (facts.indexesUsed().contains(name) && rowCount(jdbc, relation) > 0) {
				used.add(name);
			}
		});
		assertThat(used).as("indexes of populated %s partitions read by %s — it must read %s and nothing else%n%s",
				table, what, indexes, facts.plan()).isNotEmpty().isSubsetOf(family);
	}

	static void assertCeilingCanFail(JdbcClient jdbc, long ceiling, String table) {
		long fullScan = fullScanCost(jdbc, table);
		assertThat(ceiling).as("ceiling %d vs the %d blocks a full scan of %s costs on this dataset", ceiling, fullScan,
				table).isLessThan(fullScan);
	}

	static void assertReadsAtMostRows(PlanFacts facts, String table, long ceiling, String what) {
		assertThat(rowsRead(facts, table))
			.as("rows of %s read by %s, kept or filtered out — it must stop after %d%n%s", table, what, ceiling,
					facts.plan())
			.isLessThanOrEqualTo(ceiling);
	}

	static long rowsRead(PlanFacts facts, String table) {
		long rows = 0;
		for (JsonNode statement : PLANS.readTree(facts.plan())) {
			rows += rowsRead(statement.get("Plan"), table);
		}
		return rows;
	}

	private static long rowsRead(JsonNode node, String table) {
		if (node == null || !node.isObject()) {
			return 0;
		}
		long rows = 0;
		String relation = node.path("Relation Name").asString("");
		if (relation.equals(table) || relation.startsWith(table + "_p")) {
			rows += (node.path("Actual Rows").asLong() + node.path("Rows Removed by Filter").asLong()
					+ node.path("Rows Removed by Index Recheck").asLong()) * node.path("Actual Loops").asLong(1);
		}
		for (JsonNode child : node.path("Plans")) {
			rows += rowsRead(child, table);
		}
		return rows;
	}

	static long fullScanCost(JdbcClient jdbc, String table) {
		String column = FULL_SCAN_COLUMNS.get(table);
		if (column == null) {
			throw new IllegalArgumentException(
					"no full-scan column registered for " + table + "; known tables are " + FULL_SCAN_COLUMNS.keySet());
		}
		return PlanFacts.explain(jdbc, "SELECT count(" + column + ") FROM " + table, List.of()).logicalIo();
	}

	private static boolean exists(JdbcClient jdbc, String index) {
		return jdbc.sql("""
				SELECT count(*) FROM pg_class c JOIN pg_index x ON x.indexrelid = c.oid WHERE c.relname = ?
				""").param(index).query(Long.class).single() > 0;
	}

	private static Set<String> indexFamily(JdbcClient jdbc, String index) {
		Set<String> family = new LinkedHashSet<>(List.of(index));
		family.addAll(jdbc.sql("""
				SELECT c.relname FROM pg_inherits i
				JOIN pg_class c ON c.oid = i.inhrelid
				JOIN pg_class p ON p.oid = i.inhparent
				WHERE p.relname = ?
				""").param(index).query(String.class).list());
		return family;
	}

	private static Map<String, String> indexesOf(JdbcClient jdbc, String table) {
		Map<String, String> indexes = new LinkedHashMap<>();
		jdbc.sql("""
				SELECT c.relname AS index_name, t.relname AS table_name FROM pg_index x
				JOIN pg_class c ON c.oid = x.indexrelid
				JOIN pg_class t ON t.oid = x.indrelid
				WHERE t.relname = ? OR t.relname LIKE ?
				""")
			.param(table)
			.param(table + "\\_p%")
			.query((rs, i) -> Map.entry(rs.getString("index_name"), rs.getString("table_name")))
			.list()
			.forEach(entry -> indexes.put(entry.getKey(), entry.getValue()));
		return indexes;
	}

	static long partitionCount(JdbcClient jdbc, String table) {
		return jdbc.sql("""
				SELECT count(*) FROM pg_inherits i JOIN pg_class p ON p.oid = i.inhparent WHERE p.relname = ?
				""").param(table).query(Long.class).single();
	}

	private static Set<String> partitionsFrom(JdbcClient jdbc, String table, Instant from) {
		String earliest = table + "_p" + PARTITION_SUFFIX.format(weekStart(from));
		return new LinkedHashSet<>(jdbc.sql("""
				SELECT c.relname FROM pg_inherits i
				JOIN pg_class c ON c.oid = i.inhrelid
				JOIN pg_class p ON p.oid = i.inhparent
				WHERE p.relname = ? AND c.relname >= ?
				""").param(table).param(earliest).query(String.class).list());
	}

	private static long rowCount(JdbcClient jdbc, String relation) {
		return jdbc.sql("SELECT count(*) FROM " + relation).query(Long.class).single();
	}

	static Instant startOfPartitionHolding(Instant timestamp) {
		return weekStart(timestamp).atStartOfDay(ZoneOffset.UTC).toInstant();
	}

	static Instant endOfLatestHourInsideOnePartition(Instant now) {
		Instant partitionStart = startOfPartitionHolding(now);
		return now.minus(Duration.ofHours(1)).isBefore(partitionStart) ? partitionStart : now;
	}

	private static LocalDate weekStart(Instant timestamp) {
		return timestamp.atZone(ZoneOffset.UTC).toLocalDate().with(DayOfWeek.MONDAY);
	}

}
