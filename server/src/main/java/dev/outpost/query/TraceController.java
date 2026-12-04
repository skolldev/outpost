package dev.outpost.query;

import tools.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/internal")
public class TraceController {

	private static final int PAGE_SIZE = 50;

	private static final KeysetPage PAGE = KeysetPage.of(KeysetPage.KeyColumn.instant("start_ts"),
			KeysetPage.KeyColumn.uuid("id"), PAGE_SIZE);

	private static final int NEWEST_CANDIDATES = 2_000;

	private static final String TRACE_OF_T_HAS_ERRORS = "EXISTS (SELECT 1 FROM event e WHERE e.trace_id = t.trace_id)";

	private static final String REPRESENTATIVE_COLUMNS = """
			t.id, t.project_id, t.environment, t.release, t.trace_id, t.name, t.op, \
			t.start_ts, t.end_ts, t.duration_ms, t.status""";

	private static final String O_OUTRANKS_T = """
			((o.parent_span_id IS NULL AND t.parent_span_id IS NOT NULL) \
			OR ((o.parent_span_id IS NULL) = (t.parent_span_id IS NULL) \
			AND (o.start_ts, o.id) < (t.start_ts, t.id)))""";

	private final JdbcTemplate jdbc;
	private final ObjectMapper mapper;

	public TraceController(JdbcTemplate jdbc, ObjectMapper mapper) {
		this.jdbc = jdbc;
		this.mapper = mapper;
	}

	static KeysetPage tracePage() {
		return PAGE;
	}

	static int pageSize() {
		return PAGE_SIZE;
	}

	@GetMapping("/traces")
	public ResponseEntity<Map<String, Object>> traces(@RequestParam(required = false) List<Long> project,
			@RequestParam(required = false) List<String> environment,
			@RequestParam(required = false) String release,
			@RequestParam(required = false) String query,
			@RequestParam(required = false) String name,
			@RequestParam(required = false) String op,
			@RequestParam(name = "no_op", required = false) boolean noOp,
			@RequestParam(name = "min_duration", required = false) Double minDuration,
			@RequestParam(name = "max_duration", required = false) Double maxDuration,
			@RequestParam(name = "has_errors", required = false) Boolean hasErrors,
			@RequestParam(required = false) Instant from,
			@RequestParam(required = false) Instant to,
			@RequestParam(required = false) String cursor) {

		if (noOp && op != null && !op.isBlank()) {
			return ResponseEntity.badRequest()
				.body(Map.of("detail", "Choose an op or no op, not both."));
		}

		Criteria criteria = new Criteria(project, environment, release, query, name, op, noOp, minDuration,
				maxDuration, from, to);
		List<Map<String, Object>> rows = search(criteria, hasErrors, cursor, this::traceRows);

		KeysetPage.Page page = PAGE.paginate(rows);
		Map<String, Object> body = new LinkedHashMap<>();
		body.put("traces", page.rows());
		body.put("next_cursor", page.nextCursor());
		return ResponseEntity.ok(body);
	}

	private List<Map<String, Object>> traceRows(SearchQuery search) {
		return jdbc.query(search.sql(), (rs, i) -> {
			Map<String, Object> row = new LinkedHashMap<>();
			row.put("id", rs.getObject("id", UUID.class));
			row.put("project_id", rs.getLong("project_id"));
			row.put("environment", rs.getString("environment"));
			row.put("release", rs.getString("release"));
			row.put("trace_id", rs.getString("trace_id"));
			row.put("name", rs.getString("name"));
			row.put("op", rs.getString("op"));
			row.put("start_ts", rs.getTimestamp("start_ts").toInstant());
			row.put("end_ts", rs.getTimestamp("end_ts").toInstant());
			row.put("duration_ms", rs.getDouble("duration_ms"));
			row.put("status", rs.getString("status"));
			row.put("span_count", rs.getLong("span_count"));
			row.put("error_count", rs.getLong("error_count"));
			return row;
		}, search.params().toArray());
	}

	static <R> List<R> search(Criteria criteria, Boolean hasErrors, String cursor,
			Function<SearchQuery, List<R>> run) {
		List<R> rows = run.apply(buildSearchQuery(criteria, hasErrors, cursor));
		boolean newestCandidatesLeaveTheNextPageUnproven = Boolean.TRUE.equals(hasErrors) && rows.size() <= PAGE_SIZE;
		return newestCandidatesLeaveTheNextPageUnproven ? run.apply(buildEveryErrorTraceQuery(criteria, cursor))
				: rows;
	}

	static SearchQuery buildSearchQuery(Criteria criteria, Boolean hasErrors, String cursor) {
		List<Object> params = new ArrayList<>();
		String pageSql = Boolean.TRUE.equals(hasErrors)
				? errorTracesAmongTheNewestTransactions(criteria, cursor, params)
				: newestTransactionsWalkedUntilThePageIsFull(criteria, cursor, params);
		return new SearchQuery(withCounts(pageSql), params);
	}

	static SearchQuery buildEveryErrorTraceQuery(Criteria criteria, String cursor) {
		List<Object> params = new ArrayList<>();
		return new SearchQuery(withCounts(everyErrorTraceSortedThenPaged(criteria, cursor, params)), params);
	}

	private static String withCounts(String pageSql) {
		return "SELECT p.*,\n"
				+ "       (SELECT count(*) FROM span s WHERE s.trace_id = p.trace_id) AS span_count,\n"
				+ "       (SELECT count(*) FROM event e WHERE e.trace_id = p.trace_id) AS error_count\n"
				+ "FROM (" + pageSql + ") p ORDER BY p.start_ts DESC, p.id DESC";
	}

	private static String newestTransactionsWalkedUntilThePageIsFull(Criteria criteria, String cursor,
			List<Object> params) {
		StringBuilder sql = new StringBuilder("SELECT ").append(REPRESENTATIVE_COLUMNS).append(" FROM txn t WHERE 1=1");
		criteria.appendTo(sql, "t", params);
		appendNoMatchingTransactionOutranksT(sql, criteria, params);
		appendPageTail(sql, cursor, params);
		return sql.toString();
	}

	private static String errorTracesAmongTheNewestTransactions(Criteria criteria, String cursor,
			List<Object> params) {
		StringBuilder sql = new StringBuilder("SELECT ").append(REPRESENTATIVE_COLUMNS)
			.append(" FROM (SELECT ")
			.append(REPRESENTATIVE_COLUMNS)
			.append(", t.parent_span_id FROM txn t WHERE 1=1");
		criteria.appendTo(sql, "t", params);
		KeysetPage.Tail newestCandidates = PAGE.build(cursor, NEWEST_CANDIDATES);
		sql.append(newestCandidates.sql());
		params.addAll(newestCandidates.params());
		sql.append(") t WHERE ").append(TRACE_OF_T_HAS_ERRORS);
		appendNoMatchingTransactionOutranksT(sql, criteria, params);
		sql.append(PAGE.build(null).sql());
		return sql.toString();
	}

	private static String everyErrorTraceSortedThenPaged(Criteria criteria, String cursor, List<Object> params) {
		StringBuilder sql = new StringBuilder("SELECT * FROM (SELECT DISTINCT ON (t.trace_id) ")
			.append(REPRESENTATIVE_COLUMNS)
			.append(" FROM txn t WHERE 1=1");
		criteria.appendTo(sql, "t", params);
		sql.append(" AND ").append(TRACE_OF_T_HAS_ERRORS);
		sql.append(" ORDER BY t.trace_id, (t.parent_span_id IS NULL) DESC, t.start_ts, t.id) traces WHERE 1=1");
		appendPageTail(sql, cursor, params);
		return sql.toString();
	}

	private static void appendNoMatchingTransactionOutranksT(StringBuilder sql, Criteria criteria,
			List<Object> params) {
		sql.append(" AND NOT EXISTS (SELECT 1 FROM txn o WHERE o.trace_id = t.trace_id");
		criteria.appendTo(sql, "o", params);
		sql.append(" AND ").append(O_OUTRANKS_T).append(")");
	}

	private static void appendPageTail(StringBuilder sql, String cursor, List<Object> params) {
		KeysetPage.Tail tail = PAGE.build(cursor);
		sql.append(tail.sql());
		params.addAll(tail.params());
	}

	record Criteria(List<Long> project, List<String> environment, String release, String query, String name,
			String op, boolean noOp, Double minDuration, Double maxDuration, Instant from, Instant to) {

		void appendTo(StringBuilder sql, String alias, List<Object> params) {
			QuerySupport.appendInClause(sql, alias + ".project_id", project, params);
			QuerySupport.appendInClause(sql, alias + ".environment", environment, params);
			if (release != null && !release.isBlank()) {
				sql.append(" AND ").append(alias).append(".release = ?");
				params.add(release);
			}
			if (query != null && !query.isBlank()) {
				sql.append(" AND ").append(alias).append(".name ILIKE ?");
				params.add("%" + query + "%");
			}
			if (name != null && !name.isBlank()) {
				sql.append(" AND ").append(alias).append(".name = ?");
				params.add(name);
			}
			if (noOp) {
				sql.append(" AND ").append(alias).append(".op IS NULL");
			}
			else if (op != null && !op.isBlank()) {
				sql.append(" AND ").append(alias).append(".op = ?");
				params.add(op);
			}
			if (minDuration != null) {
				sql.append(" AND ").append(alias).append(".duration_ms >= ?");
				params.add(minDuration);
			}
			if (maxDuration != null) {
				sql.append(" AND ").append(alias).append(".duration_ms <= ?");
				params.add(maxDuration);
			}
			if (from != null) {
				sql.append(" AND ").append(alias).append(".start_ts >= ?");
				params.add(java.sql.Timestamp.from(from));
			}
			if (to != null) {
				sql.append(" AND ").append(alias).append(".start_ts <= ?");
				params.add(java.sql.Timestamp.from(to));
			}
		}
	}

	static final String TRANSACTIONS_BY_TRACE = """
			SELECT id, project_id, environment, release, trace_id, span_id, parent_span_id, name, op,
			       start_ts, end_ts, duration_ms, status, data
			FROM txn WHERE trace_id = ? ORDER BY start_ts
			""";

	static final String SPANS_BY_TRACE = """
			SELECT id, txn_id, project_id, trace_id, span_id, parent_span_id, op, description,
			       start_ts, end_ts, duration_ms, status, data
			FROM span WHERE trace_id = ? ORDER BY start_ts
			""";

	static final String EVENTS_BY_TRACE = """
			SELECT id, project_id, issue_id, environment, "timestamp", trace_id, level, message, exception_type,
			       data #>> '{contexts,trace,span_id}' AS span_id
			FROM event WHERE trace_id = ? ORDER BY "timestamp"
			""";

	static final String LOGS_BY_TRACE = """
			SELECT id, project_id, environment, "timestamp", trace_id, span_id, level, severity_number,
			       body, attributes, release
			FROM log_record WHERE trace_id = ? ORDER BY "timestamp"
			""";

	static List<String> traceDetailQueries() {
		return List.of(TRANSACTIONS_BY_TRACE, SPANS_BY_TRACE, EVENTS_BY_TRACE, LOGS_BY_TRACE);
	}

	@GetMapping("/traces/{trace_id}")
	public ResponseEntity<Map<String, Object>> trace(@PathVariable("trace_id") String traceId) {
		List<Map<String, Object>> transactions = jdbc.query(TRANSACTIONS_BY_TRACE, (rs, i) -> {
			Map<String, Object> row = new LinkedHashMap<>();
			row.put("id", rs.getObject("id", UUID.class));
			row.put("project_id", rs.getLong("project_id"));
			row.put("environment", rs.getString("environment"));
			row.put("release", rs.getString("release"));
			row.put("trace_id", rs.getString("trace_id"));
			row.put("span_id", rs.getString("span_id"));
			row.put("parent_span_id", rs.getString("parent_span_id"));
			row.put("name", rs.getString("name"));
			row.put("op", rs.getString("op"));
			row.put("start_ts", rs.getTimestamp("start_ts").toInstant());
			row.put("end_ts", rs.getTimestamp("end_ts").toInstant());
			row.put("duration_ms", rs.getDouble("duration_ms"));
			row.put("status", rs.getString("status"));
			row.put("data", QuerySupport.parseJson(mapper, rs.getString("data")));
			return row;
		}, traceId);

		if (transactions.isEmpty()) {
			boolean referenced = !jdbc.queryForList("SELECT 1 FROM event WHERE trace_id = ? LIMIT 1", traceId).isEmpty()
					|| !jdbc.queryForList("SELECT 1 FROM span WHERE trace_id = ? LIMIT 1", traceId).isEmpty();
			if (!referenced) {
				return ResponseEntity.notFound().build();
			}
		}

		List<Map<String, Object>> spans = jdbc.query(SPANS_BY_TRACE, (rs, i) -> {
			Map<String, Object> row = new LinkedHashMap<>();
			row.put("id", rs.getObject("id", UUID.class));
			row.put("txn_id", rs.getObject("txn_id", UUID.class));
			row.put("project_id", rs.getLong("project_id"));
			row.put("trace_id", rs.getString("trace_id"));
			row.put("span_id", rs.getString("span_id"));
			row.put("parent_span_id", rs.getString("parent_span_id"));
			row.put("op", rs.getString("op"));
			row.put("description", rs.getString("description"));
			row.put("start_ts", rs.getTimestamp("start_ts").toInstant());
			row.put("end_ts", rs.getTimestamp("end_ts").toInstant());
			row.put("duration_ms", rs.getDouble("duration_ms"));
			row.put("status", rs.getString("status"));
			row.put("data", QuerySupport.parseJson(mapper, rs.getString("data")));
			return row;
		}, traceId);

		List<Map<String, Object>> errors = jdbc.query(EVENTS_BY_TRACE, (rs, i) -> {
			Map<String, Object> row = new LinkedHashMap<>();
			row.put("id", rs.getObject("id", UUID.class));
			row.put("project_id", rs.getLong("project_id"));
			row.put("issue_id", rs.getLong("issue_id"));
			row.put("environment", rs.getString("environment"));
			row.put("timestamp", rs.getTimestamp("timestamp").toInstant());
			row.put("span_id", rs.getString("span_id"));
			row.put("level", rs.getString("level"));
			row.put("message", rs.getString("message"));
			row.put("exception_type", rs.getString("exception_type"));
			return row;
		}, traceId);

		List<Map<String, Object>> logs = jdbc.query(LOGS_BY_TRACE, (rs, i) -> {
			Map<String, Object> row = new LinkedHashMap<>();
			row.put("id", rs.getObject("id", UUID.class));
			row.put("project_id", rs.getLong("project_id"));
			row.put("environment", rs.getString("environment"));
			row.put("timestamp", rs.getTimestamp("timestamp").toInstant());
			row.put("trace_id", rs.getString("trace_id"));
			row.put("span_id", rs.getString("span_id"));
			row.put("level", rs.getString("level"));
			row.put("severity_number", rs.getObject("severity_number", Integer.class));
			row.put("body", rs.getString("body"));
			row.put("attributes", QuerySupport.parseJson(mapper, rs.getString("attributes")));
			row.put("release", rs.getString("release"));
			return row;
		}, traceId);

		Map<String, Object> body = new LinkedHashMap<>();
		body.put("trace_id", traceId);
		body.put("transactions", transactions);
		body.put("spans", spans);
		body.put("errors", errors);
		body.put("logs", logs);
		return ResponseEntity.ok(body);
	}
}
