package dev.outpost.query;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.jspecify.annotations.Nullable;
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

	static final Duration MAX_WINDOW = Duration.ofDays(30);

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

	private static final String TOTAL_MS_IN_ANY_READ_ORDER = "sum((duration_ms * 1000)::bigint) / 1000.0";

	private static final String STATISTICS = """
			count(*) AS txn_count,
			       (%1$s)::double precision AS total_ms,
			       (%1$s / count(*))::double precision AS avg_ms,
			       max(duration_ms) AS max_ms,
			       max(start_ts) AS last_seen,
			       percentile_cont(ARRAY[0.5, 0.95, 0.99]::double precision[])
			           WITHIN GROUP (ORDER BY duration_ms) AS percentiles""".formatted(TOTAL_MS_IN_ANY_READ_ORDER);

	public record TransactionGroup(long projectId, String name, String op, long count, Instant lastSeen,
			double totalMs, double avgMs, double maxMs, double p50Ms, double p95Ms, double p99Ms) {
	}

	public record Leaderboard(Instant from, Instant to, boolean rangeClamped, long distinctGroups, boolean truncated,
			List<TransactionGroup> groups) {
	}

	record GroupCounts(long distinct, long ranked) {
	}

	public record TrendPoint(Instant start, long count, double p50Ms, double p95Ms) {
	}

	public record Trend(Instant from, long bucketSeconds, List<TrendPoint> points) {
	}

	public record GroupDetail(Instant from, Instant to, boolean rangeClamped, TransactionGroup group,
			long transactionsWithErrors, Trend trend) {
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
		if (!SORTS.containsKey(sort)) {
			return ResponseEntity.badRequest()
				.body(Map.of("detail", "sort must be one of " + String.join(", ", SORTS.keySet())));
		}

		TimeWindow window = statisticsWindow(TimeWindow.between(from, to));
		TransactionFilter filter = TransactionFilter.of(project, environment, release, window).containing(query);
		SearchQuery search = buildLeaderboardQuery(filter, sort);

		List<TransactionGroup> groups = jdbc.sql(search.sql()).params(search.params()).query((rs, i) -> {
			Array percentiles = rs.getArray("percentiles");
			Double[] p = (Double[]) percentiles.getArray();
			return new TransactionGroup(rs.getLong("project_id"), rs.getString("name"), rs.getString("op"),
					rs.getLong("txn_count"), rs.getTimestamp("last_seen").toInstant(), rs.getDouble("total_ms"),
					rs.getDouble("avg_ms"), rs.getDouble("max_ms"), p[0], p[1], p[2]);
		}).list();

		boolean truncated = groups.size() > MAX_GROUPS;
		if (truncated) {
			groups = groups.subList(0, MAX_GROUPS);
		}

		SearchQuery cardinality = buildGroupCountsQuery(filter);
		long distinctGroups = jdbc.sql(cardinality.sql()).params(cardinality.params())
			.query(TransactionGroupController::mapGroupCounts)
			.single()
			.distinct();

		return ResponseEntity
			.ok(new Leaderboard(window.from(), window.to(), window.clamped(), distinctGroups, truncated, groups));
	}

	@GetMapping("/transaction-groups/detail")
	public ResponseEntity<?> detail(@RequestParam long project, @RequestParam String name,
			@RequestParam(required = false) String op, @RequestParam(required = false) List<String> environment,
			@RequestParam(required = false) String release, @RequestParam(required = false) Instant from,
			@RequestParam(required = false) Instant to) {
		if (name.isBlank()) {
			return ResponseEntity.badRequest().body(Map.of("detail", "name is required"));
		}

		String resolvedOp = op != null && !op.isBlank() ? op : null;
		TimeWindow window = statisticsWindow(TimeWindow.between(from, to));
		TransactionFilter filter = TransactionFilter.of(List.of(project), environment, release, window)
			.inGroup(name, resolvedOp);
		SearchQuery search = buildDetailQuery(filter);

		Optional<TransactionGroup> group = jdbc.sql(search.sql()).params(search.params()).query((rs, i) -> {
			long count = rs.getLong("txn_count");
			if (count == 0) {
				return null;
			}
			Double[] p = (Double[]) rs.getArray("percentiles").getArray();
			return new TransactionGroup(project, name, resolvedOp, count, rs.getTimestamp("last_seen").toInstant(),
					rs.getDouble("total_ms"), rs.getDouble("avg_ms"), rs.getDouble("max_ms"), p[0], p[1], p[2]);
		}).optional();

		return group
			.<ResponseEntity<?>>map(found -> ResponseEntity.ok(new GroupDetail(window.from(), window.to(),
					window.clamped(), found, transactionsWithErrors(filter), trend(filter))))
			.orElseGet(() -> ResponseEntity.status(HttpStatus.NOT_FOUND)
				.body(new GroupDetailNotFound(window.from(), window.to(), window.clamped(),
						"no Transactions in this Transaction Group for the current filters")));
	}

	private long transactionsWithErrors(TransactionFilter filter) {
		SearchQuery search = buildErrorQuery(filter);
		return jdbc.sql(search.sql()).params(search.params()).query(Long.class).single();
	}

	private Trend trend(TransactionFilter filter) {
		TimeWindow window = filter.window();
		Duration bucket = TimeBuckets.width(window.from(), window.to());
		SearchQuery search = buildTrendQuery(filter);

		List<TrendPoint> points = jdbc.sql(search.sql()).params(search.params()).query((rs, i) -> {
			Double[] p = (Double[]) rs.getArray("percentiles").getArray();
			return new TrendPoint(rs.getTimestamp("bucket").toInstant(), rs.getLong("txn_count"), p[0], p[1]);
		}).list();

		return new Trend(TimeBuckets.alignDown(window.from(), bucket), bucket.toSeconds(), points);
	}

	record GroupPosition(double sortValue, long projectId, String name, @Nullable String op) {

		private static final String GROUP = "(project_id, name, op IS NULL, coalesce(op, ''))";

		private static final String NOT_THIS_GROUP_AGAIN_IF_ITS_STATISTICS_CHANGED = GROUP + " <> (?, ?, ?, ?)";

		private void appendAfter(StringBuilder sql, String order, List<Object> params) {
			List<Object> group = List.of(projectId, name, op == null, op == null ? "" : op);
			sql.append("\nWHERE (%s < ? OR (%s = ? AND %s > (?, ?, ?, ?)))".formatted(order, order, GROUP));
			params.add(sortValue);
			params.add(sortValue);
			params.addAll(group);
			sql.append("\n  AND ").append(NOT_THIS_GROUP_AGAIN_IF_ITS_STATISTICS_CHANGED);
			params.addAll(group);
		}
	}

	static SearchQuery buildLeaderboardQuery(TransactionFilter filter, String sort) {
		return buildLeaderboardQuery(filter, sort, null);
	}

	static SearchQuery buildLeaderboardQuery(TransactionFilter filter, String sort, @Nullable GroupPosition after) {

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
		filter.appendTo(sql, params);

		sql.append("""

				GROUP BY project_id, name, op
				HAVING count(*) >= %d
				) g""".formatted(MIN_SAMPLES));
		if (after != null) {
			after.appendAfter(sql, order, params);
		}
		sql.append("""

				ORDER BY %s DESC, project_id, name, op
				LIMIT %d
				""".formatted(order, MAX_GROUPS + 1));
		return new SearchQuery(sql.toString(), params);
	}

	static SearchQuery buildDetailQuery(TransactionFilter filter) {

		StringBuilder sql = new StringBuilder("""
				SELECT %s
				FROM txn WHERE 1=1
				""".formatted(STATISTICS));
		List<Object> params = new ArrayList<>();
		filter.appendTo(sql, params);
		return new SearchQuery(sql.toString(), params);
	}

	static SearchQuery buildTrendQuery(TransactionFilter filter) {

		StringBuilder sql = new StringBuilder("""
				SELECT date_bin(?::interval, start_ts, ?) AS bucket,
				       count(*) AS txn_count,
				       percentile_cont(ARRAY[0.5, 0.95]::double precision[])
				           WITHIN GROUP (ORDER BY duration_ms) AS percentiles
				FROM txn WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();
		params.add(TimeBuckets.width(filter.window().from(), filter.window().to()).toSeconds() + " seconds");
		params.add(TimeBuckets.originParam());

		filter.appendTo(sql, params);

		sql.append("\nGROUP BY bucket ORDER BY bucket");
		return new SearchQuery(sql.toString(), params);
	}

	static SearchQuery buildErrorQuery(TransactionFilter filter) {

		StringBuilder sql = new StringBuilder("SELECT count(*) FROM txn t WHERE " + TraceController.TRACE_OF_T_HAS_ERRORS);
		List<Object> params = new ArrayList<>();
		filter.appendTo(sql, "t", params);
		return new SearchQuery(sql.toString(), params);
	}

	static SearchQuery buildGroupCountsQuery(TransactionFilter filter) {

		StringBuilder inner = new StringBuilder("""
				SELECT count(*) AS txn_count FROM txn WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();
		filter.appendTo(inner, params);
		inner.append("\nGROUP BY project_id, name, op");

		return new SearchQuery("""
				SELECT count(*) AS distinct_groups, count(*) FILTER (WHERE txn_count >= %d) AS ranked_groups
				FROM (%s) g
				""".formatted(MIN_SAMPLES, inner), params);
	}

	static GroupCounts mapGroupCounts(ResultSet rs, int row) throws SQLException {
		return new GroupCounts(rs.getLong("distinct_groups"), rs.getLong("ranked_groups"));
	}

	static TimeWindow statisticsWindow(TimeWindow requested) {
		return requested.capped(MAX_WINDOW);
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
