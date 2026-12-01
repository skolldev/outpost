package dev.outpost.query;

import java.sql.Array;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/internal")
public class TransactionGroupController {

	private static final int MAX_GROUPS = 100;

	private static final int MIN_SAMPLES = 5;

	private static final Duration MAX_WINDOW = Duration.ofDays(30);

	private static final Map<String, String> SORTS = sorts();

	private static final String DEFAULT_SORT = "total_ms";

	private static Map<String, String> sorts() {
		Map<String, String> sorts = new LinkedHashMap<>();
		sorts.put("total_ms", "total_ms");
		sorts.put("p95", "percentiles[2]");
		sorts.put("p50", "percentiles[1]");
		sorts.put("count", "txn_count");
		return Collections.unmodifiableMap(sorts);
	}

	private static final String STATISTICS = """
			count(*) AS txn_count,
			       sum(duration_ms) AS total_ms,
			       avg(duration_ms) AS avg_ms,
			       max(duration_ms) AS max_ms,
			       percentile_cont(ARRAY[0.5, 0.95, 0.99]::double precision[])
			           WITHIN GROUP (ORDER BY duration_ms) AS percentiles""";

	public record TransactionGroup(long projectId, String name, String op, long count, double totalMs, double avgMs,
			double maxMs, double p50Ms, double p95Ms, double p99Ms) {
	}

	public record Leaderboard(Instant from, Instant to, boolean rangeClamped, long distinctGroups, boolean truncated,
			List<TransactionGroup> groups) {
	}

	public record TrendPoint(Instant start, long count, double p50Ms, double p95Ms) {
	}

	public record Trend(Instant from, long bucketSeconds, List<TrendPoint> points) {
	}

	public record GroupDetail(Instant from, Instant to, boolean rangeClamped, TransactionGroup group, Trend trend) {
	}

	public record GroupDetailNotFound(Instant from, Instant to, boolean rangeClamped, String detail) {
	}

	private final JdbcClient jdbc;

	public TransactionGroupController(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	@GetMapping("/transaction-groups")
	public ResponseEntity<?> leaderboard(@RequestParam(required = false) List<Long> project,
			@RequestParam(required = false) List<String> environment, @RequestParam(required = false) String release,
			@RequestParam(required = false) String query, @RequestParam(defaultValue = DEFAULT_SORT) String sort,
			@RequestParam(required = false) Instant from, @RequestParam(required = false) Instant to) {
		if (from != null && to != null && !from.isBefore(to)) {
			return ResponseEntity.badRequest().body(Map.of("detail", "from must be before to"));
		}
		if (!SORTS.containsKey(sort)) {
			return ResponseEntity.badRequest()
				.body(Map.of("detail", "sort must be one of " + String.join(", ", SORTS.keySet())));
		}

		Window window = Window.resolve(from, to);
		SearchQuery search = buildLeaderboardQuery(project, environment, release, query, sort, window.from(),
				window.to());

		List<TransactionGroup> groups = jdbc.sql(search.sql()).params(search.params()).query((rs, i) -> {
			Array percentiles = rs.getArray("percentiles");
			Double[] p = (Double[]) percentiles.getArray();
			return new TransactionGroup(rs.getLong("project_id"), rs.getString("name"), rs.getString("op"),
					rs.getLong("txn_count"), rs.getDouble("total_ms"), rs.getDouble("avg_ms"), rs.getDouble("max_ms"),
					p[0], p[1], p[2]);
		}).list();

		boolean truncated = groups.size() > MAX_GROUPS;
		if (truncated) {
			groups = groups.subList(0, MAX_GROUPS);
		}

		SearchQuery cardinality = buildDistinctGroupQuery(project, environment, release, query, window.from(),
				window.to());
		long distinctGroups = jdbc.sql(cardinality.sql()).params(cardinality.params()).query(Long.class).single();

		return ResponseEntity
			.ok(new Leaderboard(window.from(), window.to(), window.clamped(), distinctGroups, truncated, groups));
	}

	@GetMapping("/transaction-groups/detail")
	public ResponseEntity<?> detail(@RequestParam long project, @RequestParam String name,
			@RequestParam(required = false) String op, @RequestParam(required = false) List<String> environment,
			@RequestParam(required = false) String release, @RequestParam(required = false) Instant from,
			@RequestParam(required = false) Instant to) {
		if (from != null && to != null && !from.isBefore(to)) {
			return ResponseEntity.badRequest().body(Map.of("detail", "from must be before to"));
		}
		if (name.isBlank()) {
			return ResponseEntity.badRequest().body(Map.of("detail", "name is required"));
		}

		String resolvedOp = op != null && !op.isBlank() ? op : null;
		Window window = Window.resolve(from, to);
		SearchQuery search = buildDetailQuery(project, name, resolvedOp, environment, release, window.from(),
				window.to());

		Optional<TransactionGroup> group = jdbc.sql(search.sql()).params(search.params()).query((rs, i) -> {
			long count = rs.getLong("txn_count");
			if (count == 0) {
				return null;
			}
			Double[] p = (Double[]) rs.getArray("percentiles").getArray();
			return new TransactionGroup(project, name, resolvedOp, count, rs.getDouble("total_ms"),
					rs.getDouble("avg_ms"), rs.getDouble("max_ms"), p[0], p[1], p[2]);
		}).optional();

		return group
			.<ResponseEntity<?>>map(found -> ResponseEntity.ok(new GroupDetail(window.from(), window.to(),
					window.clamped(), found, trend(project, name, resolvedOp, environment, release, window))))
			.orElseGet(() -> ResponseEntity.status(HttpStatus.NOT_FOUND)
				.body(new GroupDetailNotFound(window.from(), window.to(), window.clamped(),
						"no Transactions in this Transaction Group for the current filters")));
	}

	private Trend trend(long project, String name, String op, List<String> environment, String release,
			Window window) {
		Duration bucket = TimeBuckets.width(window.from(), window.to());
		SearchQuery search = buildTrendQuery(project, name, op, environment, release, window.from(), window.to());

		List<TrendPoint> points = jdbc.sql(search.sql()).params(search.params()).query((rs, i) -> {
			Double[] p = (Double[]) rs.getArray("percentiles").getArray();
			return new TrendPoint(rs.getTimestamp("bucket").toInstant(), rs.getLong("txn_count"), p[0], p[1]);
		}).list();

		return new Trend(TimeBuckets.alignDown(window.from(), bucket), bucket.toSeconds(), points);
	}

	public record Window(Instant from, Instant to, boolean clamped) {

		static Window resolve(Instant from, Instant to) {
			Instant upper = to != null ? to : Instant.now();
			Instant earliest = upper.minus(MAX_WINDOW);
			if (from != null && !from.isBefore(earliest)) {
				return new Window(from, upper, false);
			}
			return new Window(earliest, upper, true);
		}
	}

	static SearchQuery buildLeaderboardQuery(List<Long> project, List<String> environment, String release, String query,
			String sort, Instant from, Instant to) {

		String order = SORTS.get(sort);
		if (order == null) {
			throw new IllegalArgumentException("unknown sort: " + sort);
		}

		StringBuilder sql = new StringBuilder("""
				SELECT * FROM (
				SELECT project_id, name, op,
				       %s
				FROM txn WHERE 1=1
				""".formatted(STATISTICS));
		List<Object> params = new ArrayList<>();
		appendFilters(sql, project, environment, release, query, from, to, params);

		sql.append("""

				GROUP BY project_id, name, op
				HAVING count(*) >= %d
				) g
				ORDER BY %s DESC, project_id, name, op
				LIMIT %d
				""".formatted(MIN_SAMPLES, order, MAX_GROUPS + 1));
		return new SearchQuery(sql.toString(), params);
	}

	static SearchQuery buildDetailQuery(long project, String name, String op, List<String> environment, String release,
			Instant from, Instant to) {

		StringBuilder sql = new StringBuilder("""
				SELECT %s
				FROM txn WHERE 1=1
				""".formatted(STATISTICS));
		List<Object> params = new ArrayList<>();
		appendFilters(sql, List.of(project), environment, release, null, from, to, params);
		appendKey(sql, name, op, params);
		return new SearchQuery(sql.toString(), params);
	}

	static SearchQuery buildTrendQuery(long project, String name, String op, List<String> environment, String release,
			Instant from, Instant to) {

		StringBuilder sql = new StringBuilder("""
				SELECT date_bin(?::interval, start_ts, ?) AS bucket,
				       count(*) AS txn_count,
				       percentile_cont(ARRAY[0.5, 0.95]::double precision[])
				           WITHIN GROUP (ORDER BY duration_ms) AS percentiles
				FROM txn WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();
		params.add(TimeBuckets.width(from, to).toSeconds() + " seconds");
		params.add(TimeBuckets.originParam());

		appendFilters(sql, List.of(project), environment, release, null, from, to, params);
		appendKey(sql, name, op, params);

		sql.append("\nGROUP BY bucket ORDER BY bucket");
		return new SearchQuery(sql.toString(), params);
	}

	private static void appendKey(StringBuilder sql, String name, String op, List<Object> params) {
		sql.append(" AND name = ?");
		params.add(name);
		if (op == null) {
			sql.append(" AND op IS NULL");
		}
		else {
			sql.append(" AND op = ?");
			params.add(op);
		}
	}

	static SearchQuery buildDistinctGroupQuery(List<Long> project, List<String> environment, String release,
			String query, Instant from, Instant to) {

		StringBuilder inner = new StringBuilder("""
				SELECT project_id, name, op FROM txn WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();
		appendFilters(inner, project, environment, release, query, from, to, params);
		inner.append("\nGROUP BY project_id, name, op");

		return new SearchQuery("SELECT count(*) FROM (%s) g".formatted(inner), params);
	}

	private static void appendFilters(StringBuilder sql, List<Long> project, List<String> environment, String release,
			String query, Instant from, Instant to, List<Object> params) {
		QuerySupport.appendInClause(sql, "project_id", project, params);
		QuerySupport.appendInClause(sql, "environment", environment, params);
		if (release != null && !release.isBlank()) {
			sql.append(" AND release = ?");
			params.add(release);
		}
		if (query != null && !query.isBlank()) {
			sql.append(" AND name ILIKE ?");
			params.add("%" + query + "%");
		}
		sql.append(" AND start_ts >= ?");
		params.add(java.sql.Timestamp.from(from));
		sql.append(" AND start_ts < ?");
		params.add(java.sql.Timestamp.from(to));
	}

	static Window window(Instant from, Instant to) {
		return Window.resolve(from, to);
	}

	static List<String> sortKeys() {
		return List.copyOf(SORTS.keySet());
	}

	static int maxGroups() {
		return MAX_GROUPS;
	}

	static int minSamples() {
		return MIN_SAMPLES;
	}

}
