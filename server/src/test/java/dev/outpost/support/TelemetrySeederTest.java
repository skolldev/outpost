package dev.outpost.support;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class TelemetrySeederTest {

	private static final TelemetrySeeder.Scale SCALE = TelemetrySeeder.Scale.GUARD;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	TelemetrySeeder.Seeded seeded;

	@BeforeAll
	void seed() {
		seeded = GuardDataset.seedUnlessUnwrittenSinceLastSeed(jdbc, partitions);
	}

	@Test
	void seedsTheRowCountsItWasAskedFor() {
		TelemetrySeeder.Seeded result = seeded;

		assertThat(result.events()).isGreaterThanOrEqualTo(SCALE.events());
		assertThat(result.logs()).isGreaterThanOrEqualTo(SCALE.logs());
		assertThat(result.txns()).isGreaterThanOrEqualTo(SCALE.txns());
		assertThat(result.spans()).isGreaterThanOrEqualTo(SCALE.spans());
		assertThat(result.projectIds()).hasSize(SCALE.projects());
	}

	@Test
	void spreadsEveryTelemetryTableOverManyWeeklyPartitions() {
		int expectedWeeks = SCALE.windowDays() / 7;

		for (String table : List.of("event", "log_record", "txn", "span")) {
			assertThat(partitionCount(table)).as("weekly partitions of " + table)
				.isGreaterThanOrEqualTo(expectedWeeks);
			assertThat(populatedWeeks(table)).as("weeks of " + table + " that actually hold rows")
				.isGreaterThanOrEqualTo(expectedWeeks);
		}
	}

	@Test
	void skewsEventsSoAFewIssuesOwnMostOfThem() {
		TelemetrySeeder.Seeded result = seeded;

		long busiest = jdbc.sql("SELECT max(event_count) FROM issue").query(Long.class).single();
		long uniform = result.events() / result.issues();

		assertThat(busiest).as("events on the busiest issue vs the %d a uniform spread would give", uniform)
			.isGreaterThan(uniform * 5);
	}

	@Test
	void seedsRealisticUserAndReleaseCardinality() {
		TelemetrySeeder.Seeded result = seeded;

		long users = jdbc.sql("SELECT count(DISTINCT user_ident) FROM event").query(Long.class).single();
		long releases = jdbc.sql("SELECT count(DISTINCT release) FROM event").query(Long.class).single();

		assertThat(users).isGreaterThan(1).isLessThan(result.events());
		assertThat(releases).isBetween(2L, (long) SCALE.releases() + 1);
	}

	@Test
	void seedsMoreTransactionGroupsThanTheLeaderboardReturns() {
		long groups = jdbc.sql("SELECT count(*) FROM (SELECT 1 FROM txn GROUP BY project_id, name, op) g")
			.query(Long.class)
			.single();
		long nullOp = jdbc.sql("SELECT count(*) FROM txn WHERE op IS NULL").query(Long.class).single();

		assertThat(groups).as("distinct Transaction Groups across the seeded Projects")
			.isGreaterThanOrEqualTo((long) SCALE.projects() * TelemetrySeeder.TRANSACTION_GROUPS_PER_PROJECT);
		assertThat(nullOp).as("Transactions with no op — 'no op' is a legitimate group").isPositive();
	}

	@Test
	void sharesTheKnownTraceAcrossAllFourTables() {
		TelemetrySeeder.Seeded result = seeded;

		for (String table : List.of("txn", "span", "event", "log_record")) {
			long rows = jdbc.sql("SELECT count(*) FROM " + table + " WHERE trace_id = ?")
				.param(result.traceId())
				.query(Long.class)
				.single();
			assertThat(rows).as("rows on the known trace in " + table).isPositive();
		}
	}

	@Test
	void analyzesSoThePlannerHasStatistics() {

		for (String table : List.of("event", "log_record", "txn", "span", "issue")) {
			Long analyzed = jdbc
				.sql("SELECT count(*) FROM pg_stats WHERE schemaname = 'public' AND tablename = ?")
				.param(table)
				.query(Long.class)
				.single();
			assertThat(analyzed).as("column statistics for " + table).isPositive();
		}
	}

	@Test
	void reportsThePostgresSettingsThatDecideWhetherARunIsMeasuringCacheOrDisk() {
		Map<String, String> settings = new TelemetrySeeder(jdbc, partitions).settings();

		assertThat(settings).containsKeys("shared_buffers", "work_mem", "synchronous_commit", "server_version");
	}

	private long partitionCount(String table) {
		return jdbc.sql("""
				SELECT count(*) FROM pg_inherits i
				JOIN pg_class p ON p.oid = i.inhparent
				WHERE p.relname = ?
				""").param(table).query(Long.class).single();
	}

	private long populatedWeeks(String table) {
		String column = table.equals("txn") || table.equals("span") ? "start_ts" : "\"timestamp\"";
		return jdbc.sql("SELECT count(DISTINCT date_trunc('week', " + column + ")) FROM " + table)
			.query(Long.class)
			.single();
	}

}
