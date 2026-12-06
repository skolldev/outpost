package dev.outpost.query;

import tools.jackson.databind.ObjectMapper;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/internal")
public class IssueController {

	static final int PAGE_SIZE = 50;
	private static final int SPARKLINE_DAYS = 14;

	static final int FREQUENCY_MAX_BUCKETS = 72;

	static final List<String> STATUSES = List.of("unresolved", "resolved", "ignored");

	private static final KeysetPage BY_LAST_SEEN = KeysetPage.of(KeysetPage.KeyColumn.instant("last_seen"),
			KeysetPage.KeyColumn.longs("id"), PAGE_SIZE);
	private static final KeysetPage BY_EVENT_COUNT = KeysetPage.of(KeysetPage.KeyColumn.longs("event_count"),
			KeysetPage.KeyColumn.longs("id"), PAGE_SIZE);
	private static final KeysetPage BY_FIRST_SEEN = KeysetPage.of(KeysetPage.KeyColumn.instant("first_seen"),
			KeysetPage.KeyColumn.longs("id"), PAGE_SIZE);

	private static final KeysetPage EVENTS = KeysetPage.of(KeysetPage.KeyColumn.instant("\"timestamp\"", "timestamp"),
			KeysetPage.KeyColumn.uuid("id"), PAGE_SIZE);

	private final JdbcTemplate jdbc;
	private final ObjectMapper mapper;

	public IssueController(JdbcTemplate jdbc, ObjectMapper mapper) {
		this.jdbc = jdbc;
		this.mapper = mapper;
	}

	@GetMapping("/issues")
	public Map<String, Object> issues(@RequestParam(required = false) List<Long> project,
			@RequestParam(required = false) List<String> environment,
			@RequestParam(required = false) String status,
			@RequestParam(required = false) String release,
			@RequestParam(required = false) Instant from,
			@RequestParam(required = false) Instant to,
			@RequestParam(required = false) String query,
			@RequestParam(defaultValue = "last_seen") String sort,
			@RequestParam(required = false) String cursor) {

		SearchQuery search = buildIssueQuery(project, environment, status, release, from, to, query, sort, cursor);
		KeysetPage page = issuePage(sort);

		List<Map<String, Object>> rows = jdbc.query(search.sql(), this::mapIssue, search.params().toArray());
		KeysetPage.Page result = page.paginate(rows);
		attachAggregates(result.rows());

		Map<String, Object> body = new LinkedHashMap<>();
		body.put("issues", result.rows());
		body.put("next_cursor", result.nextCursor());
		return body;
	}

	static KeysetPage issuePage(String sort) {
		return switch (sort) {
			case "count" -> BY_EVENT_COUNT;
			case "first_seen" -> BY_FIRST_SEEN;
			case null, default -> BY_LAST_SEEN;
		};
	}

	static int pageSize() {
		return PAGE_SIZE;
	}

	static Instant sparklineSince() {
		return sparklineSince(LocalDate.now(ZoneOffset.UTC));
	}

	private static Instant sparklineSince(LocalDate today) {
		return today.minusDays(SPARKLINE_DAYS - 1L).atStartOfDay().toInstant(ZoneOffset.UTC);
	}

	static SearchQuery buildIssueQuery(List<Long> project, List<String> environment, String status, String release,
			Instant from, Instant to, String query, String sort, String cursor) {

		StringBuilder sql = new StringBuilder("""
				SELECT id, project_id, fingerprint, title, culprit, level, status, first_seen, last_seen, event_count,
				       users_affected, ignored_event_count, last_ignored_at
				FROM issue WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();

		QuerySupport.appendInClause(sql, "project_id", project, params);
		if (status != null && !status.isBlank()) {
			sql.append(" AND status = ?");
			params.add(status);
		}
		if (environment != null && !environment.isEmpty()) {
			sql.append(" AND EXISTS (SELECT 1 FROM issue_env_stats s WHERE s.issue_id = issue.id AND s.environment IN ("
					+ QuerySupport.placeholders(environment.size()) + "))");
			params.addAll(environment);
		}
		if (release != null && !release.isBlank()) {
			sql.append(" AND EXISTS (SELECT 1 FROM issue_release_stats s WHERE s.issue_id = issue.id AND s.release = ?)");
			params.add(release);
		}
		if (from != null) {
			java.sql.Timestamp since = java.sql.Timestamp.from(from);
			if (canReturnIgnored(status)) {
				sql.append(" AND (last_seen >= ? OR (status = 'ignored' AND last_ignored_at >= ?))");
				params.add(since);
			}
			else {
				sql.append(" AND last_seen >= ?");
			}
			params.add(since);
		}
		if (to != null) {
			sql.append(" AND first_seen <= ?");
			params.add(java.sql.Timestamp.from(to));
		}
		if (query != null && !query.isBlank()) {
			sql.append(" AND (title ILIKE ? OR culprit ILIKE ?)");
			params.add(QuerySupport.containing(query));
			params.add(QuerySupport.containing(query));
		}

		KeysetPage.Tail tail = issuePage(sort).build(cursor);
		sql.append(tail.sql());
		params.addAll(tail.params());
		return new SearchQuery(sql.toString(), params);
	}

	private static boolean canReturnIgnored(String status) {
		return status == null || status.isBlank() || "ignored".equals(status);
	}

	static SearchQuery buildSparklineQuery(List<Long> issueIds, Instant since) {
		List<Object> params = new ArrayList<>(issueIds);
		params.add(java.sql.Timestamp.from(since));
		return new SearchQuery("""
				SELECT issue_id, date_trunc('day', "timestamp" AT TIME ZONE 'UTC')::date AS day, count(*) AS n
				FROM event WHERE issue_id IN (%s) AND "timestamp" >= ?
				GROUP BY issue_id, day
				""".formatted(QuerySupport.placeholders(issueIds.size())), params);
	}

	static SearchQuery buildEnvironmentRollupQuery(List<Long> issueIds) {
		return new SearchQuery(
				"SELECT issue_id, environment FROM issue_env_stats WHERE issue_id IN (%s) ORDER BY environment"
					.formatted(QuerySupport.placeholders(issueIds.size())),
				new ArrayList<>(issueIds));
	}

	private void attachAggregates(List<Map<String, Object>> rows) {
		if (rows.isEmpty()) {
			return;
		}
		List<Long> ids = rows.stream().map(r -> (Long) r.get("id")).toList();

		Map<Long, long[]> sparklines = new HashMap<>();
		LocalDate today = LocalDate.now(ZoneOffset.UTC);
		SearchQuery sparkline = buildSparklineQuery(ids, sparklineSince(today));
		jdbc.query(sparkline.sql(), rs -> {
			long[] days = sparklines.computeIfAbsent(rs.getLong("issue_id"), k -> new long[SPARKLINE_DAYS]);
			int offset = (int) (today.toEpochDay() - rs.getDate("day").toLocalDate().toEpochDay());
			if (offset >= 0 && offset < SPARKLINE_DAYS) {
				days[SPARKLINE_DAYS - 1 - offset] += rs.getLong("n");
			}
		}, sparkline.params().toArray());

		Map<Long, List<String>> environments = new HashMap<>();
		SearchQuery rollup = buildEnvironmentRollupQuery(ids);
		jdbc.query(rollup.sql(), rs -> {
			environments.computeIfAbsent(rs.getLong("issue_id"), k -> new ArrayList<>()).add(rs.getString("environment"));
		}, rollup.params().toArray());

		for (Map<String, Object> row : rows) {
			Long id = (Long) row.get("id");
			row.put("sparkline", sparklines.getOrDefault(id, new long[SPARKLINE_DAYS]));
			row.put("environments", environments.getOrDefault(id, List.of()));
		}
	}

	@GetMapping("/issues/{id}")
	public ResponseEntity<Map<String, Object>> issue(@PathVariable long id) {
		List<Map<String, Object>> rows = jdbc.query("""
				SELECT id, project_id, fingerprint, title, culprit, level, status, first_seen, last_seen, event_count,
				       users_affected, ignored_event_count, last_ignored_at
				FROM issue WHERE id = ?
				""", this::mapIssue, id);
		if (rows.isEmpty()) {
			return ResponseEntity.notFound().build();
		}
		Map<String, Object> issue = rows.get(0);
		EdgeReleases releases = edgeReleases(jdbc, id);
		issue.put("first_release", releases.first());
		issue.put("last_release", releases.last());
		issue.put("env_stats", jdbc.query("""
				SELECT environment, event_count, last_seen FROM issue_env_stats WHERE issue_id = ? ORDER BY environment
				""", (rs, i) -> Map.of("environment", rs.getString("environment"), "event_count",
				rs.getLong("event_count"), "last_seen", rs.getTimestamp("last_seen").toInstant()), id));
		return ResponseEntity.ok(issue);
	}

	record EdgeReleases(String first, String last) {
	}

	static final String EDGE_RELEASES = """
			SELECT (SELECT e.release FROM event e
			        WHERE e.issue_id = i.id AND e."timestamp" = i.first_seen
			        LIMIT 1) AS first_release,
			       (SELECT e.release FROM event e
			        WHERE e.issue_id = i.id AND e."timestamp" = i.last_seen
			        LIMIT 1) AS last_release
			FROM issue i WHERE i.id = ?
			""";

	static EdgeReleases edgeReleases(JdbcTemplate jdbc, long issueId) {
		return jdbc
			.query(EDGE_RELEASES,
					(rs, i) -> new EdgeReleases(rs.getString("first_release"), rs.getString("last_release")), issueId)
			.stream()
			.findFirst()
			.orElse(new EdgeReleases(null, null));
	}

	record FrequencyBucket(Instant start, long count) {
	}

	record EventFrequency(Instant from, Instant to, long bucketSeconds, List<FrequencyBucket> buckets) {
	}

	@GetMapping("/issues/{id}/frequency")
	public ResponseEntity<EventFrequency> frequency(@PathVariable long id,
			@RequestParam(required = false) List<String> environment,
			@RequestParam(required = false) Instant from, @RequestParam(required = false) Instant to) {
		List<Instant> firstSeen = jdbc.query("SELECT first_seen FROM issue WHERE id = ?",
				(rs, i) -> rs.getTimestamp("first_seen").toInstant(), id);
		if (firstSeen.isEmpty()) {
			return ResponseEntity.notFound().build();
		}
		Instant upper = to != null ? to : Instant.now();
		Instant lower = from != null ? from : firstSeen.get(0);
		return ResponseEntity.ok(eventFrequency(jdbc, id, environment, lower, upper));
	}

	static EventFrequency eventFrequency(JdbcTemplate jdbc, long issueId, List<String> environment, Instant from,
			Instant to) {
		Instant lower = from.isAfter(to) ? to : from;
		Duration bucket = TimeBuckets.width(lower, to, FREQUENCY_MAX_BUCKETS);
		Instant start = TimeBuckets.alignDown(lower, bucket);
		SearchQuery search = buildFrequencyQuery(issueId, environment, start, to, bucket);
		Map<Instant, Long> counts = new HashMap<>();
		jdbc.query(search.sql(), rs -> {
			counts.put(rs.getTimestamp("bucket").toInstant(), rs.getLong("n"));
		}, search.params().toArray());
		List<FrequencyBucket> buckets = new ArrayList<>();
		for (Instant at = start; at.isBefore(to) || buckets.isEmpty(); at = at.plus(bucket)) {
			buckets.add(new FrequencyBucket(at, counts.getOrDefault(at, 0L)));
		}
		return new EventFrequency(start, to, bucket.toSeconds(), buckets);
	}

	static SearchQuery buildFrequencyQuery(long issueId, List<String> environment, Instant from, Instant to,
			Duration bucket) {
		StringBuilder sql = new StringBuilder("""
				SELECT date_bin(?::interval, "timestamp", ?) AS bucket, count(*) AS n
				FROM event WHERE issue_id = ?
				""");
		List<Object> params = new ArrayList<>();
		params.add(bucket.toSeconds() + " seconds");
		params.add(TimeBuckets.originParam());
		params.add(issueId);
		if (environment != null && !environment.isEmpty()) {
			sql.append(" AND environment IN (").append(QuerySupport.placeholders(environment.size())).append(")");
			params.addAll(environment);
		}
		TimeWindow.between(from, to).appendTo(sql, "\"timestamp\"", params);
		sql.append(" GROUP BY bucket");
		return new SearchQuery(sql.toString(), params);
	}

	@PatchMapping("/issues/{id}")
	public ResponseEntity<Map<String, Object>> updateIssue(@PathVariable long id,
			@RequestBody Map<String, String> body) {
		String status = body.get("status");
		if (!STATUSES.contains(status)) {
			return ResponseEntity.badRequest().body(Map.of("detail", "status must be unresolved, resolved or ignored"));
		}
		int updated = jdbc.update("UPDATE issue SET status = ? WHERE id = ?", status, id);
		return updated > 0 ? issue(id) : ResponseEntity.notFound().build();
	}

	@GetMapping("/issues/{id}/events")
	public Map<String, Object> issueEvents(@PathVariable long id,
			@RequestParam(required = false) List<String> environment,
			@RequestParam(required = false) String cursor) {
		StringBuilder sql = new StringBuilder("""
				SELECT id, "timestamp", environment, release, level, message, user_ident, trace_id
				FROM event WHERE issue_id = ?
				""");
		List<Object> params = new ArrayList<>();
		params.add(id);
		if (environment != null && !environment.isEmpty()) {
			sql.append(" AND environment IN (").append(QuerySupport.placeholders(environment.size())).append(")");
			params.addAll(environment);
		}
		KeysetPage.Tail tail = EVENTS.build(cursor);
		sql.append(tail.sql());
		params.addAll(tail.params());

		List<Map<String, Object>> rows = jdbc.query(sql.toString(), (rs, i) -> {
			Map<String, Object> row = new LinkedHashMap<>();
			row.put("id", rs.getObject("id", UUID.class));
			row.put("timestamp", rs.getTimestamp("timestamp").toInstant());
			row.put("environment", rs.getString("environment"));
			row.put("release", rs.getString("release"));
			row.put("level", rs.getString("level"));
			row.put("message", rs.getString("message"));
			row.put("user_ident", rs.getString("user_ident"));
			row.put("trace_id", rs.getString("trace_id"));
			return row;
		}, params.toArray());

		KeysetPage.Page page = EVENTS.paginate(rows);
		Map<String, Object> body = new LinkedHashMap<>();
		body.put("events", page.rows());
		body.put("next_cursor", page.nextCursor());
		return body;
	}

	static final String EVENT_BY_ID = """
			SELECT id, project_id, issue_id, environment, release, "timestamp", trace_id, level, message,
			       exception_type, user_ident, data, symbolication_status
			FROM event WHERE id = ?
			""";

	static final String NEWER_EVENT_IN_ISSUE = """
			SELECT id FROM event WHERE issue_id = ? AND ("timestamp", id) > (?, ?)
			ORDER BY "timestamp" ASC, id ASC LIMIT 1
			""";

	static final String OLDER_EVENT_IN_ISSUE = """
			SELECT id FROM event WHERE issue_id = ? AND ("timestamp", id) < (?, ?)
			ORDER BY "timestamp" DESC, id DESC LIMIT 1
			""";

	@GetMapping("/events/{id}")
	public ResponseEntity<Map<String, Object>> event(@PathVariable UUID id) {
		List<Map<String, Object>> rows = jdbc.query(EVENT_BY_ID, (rs, i) -> {
			Map<String, Object> row = new LinkedHashMap<>();
			row.put("id", rs.getObject("id", UUID.class));
			row.put("project_id", rs.getLong("project_id"));
			row.put("issue_id", rs.getLong("issue_id"));
			row.put("environment", rs.getString("environment"));
			row.put("release", rs.getString("release"));
			row.put("timestamp", rs.getTimestamp("timestamp").toInstant());
			row.put("trace_id", rs.getString("trace_id"));
			row.put("level", rs.getString("level"));
			row.put("message", rs.getString("message"));
			row.put("exception_type", rs.getString("exception_type"));
			row.put("user_ident", rs.getString("user_ident"));
			row.put("data", QuerySupport.parseJson(mapper, rs.getString("data")));
			row.put("symbolication_status", rs.getString("symbolication_status"));
			return row;
		}, id);
		if (rows.isEmpty()) {
			return ResponseEntity.notFound().build();
		}
		Map<String, Object> event = rows.get(0);
		long issueId = (Long) event.get("issue_id");
		Instant ts = (Instant) event.get("timestamp");
		event.put("prev_event_id", neighbor(issueId, ts, (UUID) event.get("id"), false));
		event.put("next_event_id", neighbor(issueId, ts, (UUID) event.get("id"), true));
		return ResponseEntity.ok(event);
	}

	private UUID neighbor(long issueId, Instant ts, UUID id, boolean newer) {
		String sql = newer ? NEWER_EVENT_IN_ISSUE : OLDER_EVENT_IN_ISSUE;
		List<UUID> found = jdbc.query(sql, (rs, i) -> rs.getObject("id", UUID.class), issueId,
				java.sql.Timestamp.from(ts), id);
		return found.isEmpty() ? null : found.get(0);
	}

	private Map<String, Object> mapIssue(ResultSet rs, int rowNum) throws SQLException {
		Map<String, Object> row = new LinkedHashMap<>();
		row.put("id", rs.getLong("id"));
		row.put("project_id", rs.getLong("project_id"));
		row.put("title", rs.getString("title"));
		row.put("culprit", rs.getString("culprit"));
		row.put("level", rs.getString("level"));
		row.put("status", rs.getString("status"));
		row.put("first_seen", rs.getTimestamp("first_seen").toInstant());
		row.put("last_seen", rs.getTimestamp("last_seen").toInstant());
		row.put("event_count", rs.getLong("event_count"));
		row.put("users_affected", rs.getLong("users_affected"));
		row.put("ignored_event_count", rs.getLong("ignored_event_count"));
		java.sql.Timestamp lastIgnoredAt = rs.getTimestamp("last_ignored_at");
		row.put("last_ignored_at", lastIgnoredAt == null ? null : lastIgnoredAt.toInstant());
		return row;
	}
}
