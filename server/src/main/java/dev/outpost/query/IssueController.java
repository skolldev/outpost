package dev.outpost.query;

import tools.jackson.databind.ObjectMapper;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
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

	private static final Logger log = LoggerFactory.getLogger(IssueController.class);

	static final int PAGE_SIZE = 50;
	private static final int SPARKLINE_DAYS = 14;

	static final String MUTED = "muted";

	static final List<String> STATUSES = List.of("unresolved", "resolved", MUTED);

	static final String UNKNOWN_STATUS = "status must be unresolved, resolved or muted";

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
	private final IssueActivityService activity;

	public IssueController(JdbcTemplate jdbc, ObjectMapper mapper, IssueActivityService activity) {
		this.jdbc = jdbc;
		this.mapper = mapper;
		this.activity = activity;
	}

	@GetMapping("/issues")
	public Map<String, Object> issues(@RequestParam(required = false) List<Long> project,
			@RequestParam(required = false) List<String> environment,
			@RequestParam(required = false) String status,
			@RequestParam(required = false) String release,
			@RequestParam(required = false) Instant from,
			@RequestParam(required = false) Instant to,
			@RequestParam(name = "event_from", required = false) Instant eventFrom,
			@RequestParam(name = "event_to", required = false) Instant eventTo,
			@RequestParam(required = false) String query,
			@RequestParam(defaultValue = "last_seen") String sort,
			@RequestParam(required = false) String cursor) {

		IssueFilter filter = new IssueFilter(project, environment, status, release, from, to, query)
			.withEventIn(TimeWindow.between(eventFrom, eventTo));
		SearchQuery search = buildIssueQuery(filter, sort, cursor);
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
		return buildIssueQuery(new IssueFilter(project, environment, status, release, from, to, query), sort, cursor);
	}

	static SearchQuery buildIssueQuery(IssueFilter filter, String sort, String cursor) {
		StringBuilder sql = new StringBuilder("""
				SELECT id, project_id, fingerprint, title, culprit, level, status, first_seen, last_seen, event_count,
				       users_affected, drops_new_events, dropped_event_count, last_dropped_at
				FROM issue WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();
		filter.appendTo(sql, params);

		KeysetPage.Tail tail = issuePage(sort).build(cursor);
		sql.append(tail.sql());
		params.addAll(tail.params());
		return new SearchQuery(sql.toString(), params);
	}

	static SearchQuery buildIssueCountQuery(IssueFilter filter) {
		StringBuilder sql = new StringBuilder("SELECT 1 FROM issue WHERE 1=1");
		List<Object> params = new ArrayList<>();
		filter.appendTo(sql, params);
		return new SearchQuery(BoundedCount.of(sql.toString()), params);
	}

	static SearchQuery buildIssuesReceivingEventsSinceQuery(IssueFilter filter, Instant since) {
		StringBuilder sql = new StringBuilder("SELECT 1 FROM issue WHERE 1=1");
		List<Object> params = new ArrayList<>();
		filter.appendTo(sql, params);
		sql.append(" AND last_received_at > ?");
		params.add(java.sql.Timestamp.from(since));
		return new SearchQuery(BoundedCount.of(sql.toString()), params);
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
				       users_affected, drops_new_events, dropped_event_count, last_dropped_at
				FROM issue WHERE id = ?
				""", this::mapIssue, id);
		if (rows.isEmpty()) {
			return ResponseEntity.notFound().build();
		}
		Map<String, Object> issue = rows.get(0);
		IssueActivityService.EdgeReleases releases = activity.edgeReleases(id);
		issue.put("first_release", releases.first());
		issue.put("last_release", releases.last());
		issue.put("env_stats", jdbc.query("""
				SELECT environment, event_count, last_seen FROM issue_env_stats WHERE issue_id = ? ORDER BY environment
				""", (rs, i) -> Map.of("environment", rs.getString("environment"), "event_count",
				rs.getLong("event_count"), "last_seen", rs.getTimestamp("last_seen").toInstant()), id));
		return ResponseEntity.ok(issue);
	}

	@GetMapping("/issues/{id}/frequency")
	public ResponseEntity<IssueActivityService.EventFrequency> frequency(@PathVariable long id,
			@RequestParam(required = false) List<String> environment,
			@RequestParam(required = false) Instant from, @RequestParam(required = false) Instant to) {
		return activity.firstSeen(id)
			.map(firstSeen -> ResponseEntity.ok(activity.eventFrequency(id, environment,
					from != null ? from : firstSeen, to != null ? to : Instant.now())))
			.orElse(ResponseEntity.notFound().build());
	}

	@PatchMapping("/issues/{id}")
	public ResponseEntity<Map<String, Object>> updateIssue(@PathVariable long id,
			@RequestBody Map<String, Object> body) {
		Object status = body.get("status");
		Object drops = body.get("drops_new_events");
		if (status != null && !STATUSES.contains(status)) {
			return badRequest(UNKNOWN_STATUS);
		}
		if (drops != null && !(drops instanceof Boolean)) {
			return badRequest("drops_new_events must be true or false");
		}
		if (status == null && drops == null) {
			return badRequest("send status, drops_new_events, or both");
		}
		List<String> current = jdbc.query("SELECT status FROM issue WHERE id = ?", (rs, i) -> rs.getString("status"),
				id);
		if (current.isEmpty()) {
			return ResponseEntity.notFound().build();
		}
		String nextStatus = status == null ? current.get(0) : (String) status;
		if (Boolean.TRUE.equals(drops) && !MUTED.equals(nextStatus)) {
			return badRequest("drops_new_events applies only to a muted Issue");
		}
		SearchQuery change = buildStatusChange(id, nextStatus, (Boolean) drops);
		jdbc.query(change.sql(), (rs, i) -> rs.getString("previous_status"), change.params().toArray());
		log.debug("issue {} changed from {} to {}, drops new Events: {}", id, current.get(0), nextStatus,
				drops == null ? "unchanged" : drops);
		return issue(id);
	}

	static SearchQuery buildStatusChange(long id, String status, @Nullable Boolean dropsNewEvents) {
		return new SearchQuery("""
				WITH before AS (SELECT id, status FROM issue WHERE id = ? FOR NO KEY UPDATE)
				UPDATE issue SET status = ?,
				    drops_new_events = CASE WHEN ?::text <> 'muted' THEN false
				                            ELSE COALESCE(?::boolean, issue.drops_new_events) END
				FROM before WHERE issue.id = before.id
				RETURNING before.status AS previous_status
				""", Arrays.asList(id, status, status, dropsNewEvents));
	}

	private static ResponseEntity<Map<String, Object>> badRequest(String detail) {
		return ResponseEntity.badRequest().body(Map.of("detail", detail));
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

	private static final String EVENTS_NEWER = """
			SELECT id FROM event WHERE issue_id = ? AND ("timestamp", id) > (?, ?)
			""";

	private static final String CLOSEST_NEWER = """
			ORDER BY "timestamp" ASC, id ASC LIMIT 1
			""";

	private static final String EVENTS_OLDER = """
			SELECT id FROM event WHERE issue_id = ? AND ("timestamp", id) < (?, ?)
			""";

	private static final String CLOSEST_OLDER = """
			ORDER BY "timestamp" DESC, id DESC LIMIT 1
			""";

	static final String NEWER_EVENT_IN_ISSUE = EVENTS_NEWER + CLOSEST_NEWER;

	static final String OLDER_EVENT_IN_ISSUE = EVENTS_OLDER + CLOSEST_OLDER;

	static SearchQuery buildNeighbourQuery(long issueId, Instant ts, UUID id, boolean newer,
			@Nullable List<String> environment) {
		List<Object> params = new ArrayList<>(List.of(issueId, java.sql.Timestamp.from(ts), id));
		if (environment == null || environment.isEmpty()) {
			return new SearchQuery(newer ? NEWER_EVENT_IN_ISSUE : OLDER_EVENT_IN_ISSUE, params);
		}
		StringBuilder sql = new StringBuilder(newer ? EVENTS_NEWER : EVENTS_OLDER);
		QuerySupport.appendInClause(sql, "environment", environment, params);
		sql.append(" AND \"timestamp\" <= (SELECT max(last_seen) FROM issue_env_stats WHERE issue_id = ?");
		params.add(issueId);
		QuerySupport.appendInClause(sql, "environment", environment, params);
		sql.append(") ").append(newer ? CLOSEST_NEWER : CLOSEST_OLDER);
		return new SearchQuery(sql.toString(), params);
	}

	@GetMapping("/events/{id}")
	public ResponseEntity<Map<String, Object>> event(@PathVariable UUID id,
			@RequestParam(required = false) List<String> environment) {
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
		event.put("prev_event_id", neighbor(issueId, ts, id, false, environment));
		event.put("next_event_id", neighbor(issueId, ts, id, true, environment));
		return ResponseEntity.ok(event);
	}

	private UUID neighbor(long issueId, Instant ts, UUID id, boolean newer, List<String> environment) {
		SearchQuery query = buildNeighbourQuery(issueId, ts, id, newer, environment);
		List<UUID> found = jdbc.query(query.sql(), (rs, i) -> rs.getObject("id", UUID.class),
				query.params().toArray());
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
		row.put("drops_new_events", rs.getBoolean("drops_new_events"));
		row.put("dropped_event_count", rs.getLong("dropped_event_count"));
		java.sql.Timestamp lastDroppedAt = rs.getTimestamp("last_dropped_at");
		row.put("last_dropped_at", lastDroppedAt == null ? null : lastDroppedAt.toInstant());
		return row;
	}
}
