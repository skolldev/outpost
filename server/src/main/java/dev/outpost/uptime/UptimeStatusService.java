package dev.outpost.uptime;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import dev.outpost.query.KeysetPage;
import org.springframework.stereotype.Service;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * The read side of uptime monitoring: Monitors, their current state, open
 * Incidents, and the daily rollup of Uptime Checks the status page is drawn
 * from. Public because it has two consumers — {@link UptimeController} and
 * the MCP Surface's {@code uptime_status} Tool — each passing its own
 * {@link JdbcClient} so the MCP path's statement timeout can't leak into UI
 * queries.
 */
@Service
public class UptimeStatusService {

	/**
	 * The rollup's span in whole UTC days including today; the status page
	 * always requests this fixed window, independent of the global range filter.
	 */
	public static final int WINDOW_DAYS = 90;

	/**
	 * A built statement with its ordered bind params — the same shape as
	 * {@code dev.outpost.query.SearchQuery}, kept as a separate type per
	 * ADR-0016.
	 */
	public record UptimeQuery(String sql, List<Object> params) {
	}

	public record Monitor(long id, long projectId, String projectSlug, String environment, String url,
			int intervalSeconds, int timeoutSeconds, int consecutiveFailures, Instant createdAt) {
	}

	public record DayBucket(LocalDate date, long total, long failures, double uptimePct, Integer avgLatencyMs) {
	}

	public record OpenIncident(long id, long monitorId, Instant openedAt, String lastError) {
	}

	public record MonitorOverview(long id, long projectId, String projectSlug, String environment, String url,
			int intervalSeconds, String status, OpenIncident openIncident, List<DayBucket> days) {
	}

	public record Overview(List<MonitorOverview> monitors) {
	}

	/**
	 * One failed Uptime Check. Fields after {@code failureKind} are {@code null}
	 * on Checks recorded before failure details were captured;
	 * {@code responseExcerpt} and {@code responseHeaders} only exist for an
	 * HTTP error status.
	 */
	public record FailedCheck(long id, Instant checkedAt, Integer statusCode, int latencyMs, String error,
			FailureKind failureKind, String requestedUrl, String finalUrl, String responseExcerpt,
			Map<String, String> responseHeaders, Long incidentId) {
	}

	public record FailedCheckPage(List<FailedCheck> failedChecks, String nextCursor) {
	}

	/**
	 * One Incident in a Monitor's timeline. {@code openedAt} is when it was
	 * recognised, which downtime is measured from; {@code firstFailedAt} is the
	 * earliest of its failed Checks still retained, which precedes it.
	 */
	public record IncidentEntry(long id, Instant openedAt, Instant closedAt, Instant firstFailedAt, String lastError,
			long failedChecks) {
	}

	public record IncidentHistory(List<IncidentEntry> incidents) {
	}

	/** A failed-Check cursor that doesn't decode — the caller's fault, not a server error. */
	public static final class InvalidCursorException extends RuntimeException {

		InvalidCursorException(Throwable cause) {
			super("invalid cursor", cause);
		}
	}

	public static final int FAILED_CHECK_PAGE_SIZE = 50;

	private static final KeysetPage FAILED_CHECK_PAGE = KeysetPage.of(KeysetPage.KeyColumn.instant("c.checked_at",
			"checked_at"), KeysetPage.KeyColumn.longs("c.id"), FAILED_CHECK_PAGE_SIZE);

	private final JdbcClient jdbc;

	private final ObjectMapper json;

	public UptimeStatusService(JdbcClient jdbc, ObjectMapper json) {
		this.jdbc = jdbc;
		this.json = json;
	}

	public List<Monitor> monitors() {
		return monitors(jdbc, List.of());
	}

	public Optional<Monitor> monitor(long id) {
		UptimeQuery query = buildMonitorQuery(List.of(), id);
		return jdbc.sql(query.sql()).params(query.params()).query(UptimeStatusService::mapMonitor).optional();
	}

	/** The status page's overview: every Monitor, over the full {@link #WINDOW_DAYS} span. */
	public Overview overview() {
		return overview(jdbc, List.of(), WINDOW_DAYS);
	}

	/** One Monitor's slice of the overview, for its detail page; empty when it doesn't exist. */
	public Optional<MonitorOverview> monitorOverview(long id) {
		return overview(jdbc, List.of(), WINDOW_DAYS, id).monitors().stream().findFirst();
	}

	/**
	 * The Monitor's failed Uptime Checks inside the {@link #WINDOW_DAYS} span,
	 * newest first and keyset-paged, optionally narrowed to one UTC day or one
	 * Incident.
	 *
	 * @throws InvalidCursorException on a malformed cursor, before any statement runs
	 */
	public FailedCheckPage failedChecks(long monitorId, LocalDate day, Long incidentId, String cursor) {
		UptimeQuery query;
		try {
			query = buildFailedCheckQuery(monitorId, day, incidentId, cursor);
		}
		catch (IllegalArgumentException | java.time.DateTimeException e) {
			throw new InvalidCursorException(e);
		}
		List<Map<String, Object>> rows = jdbc.sql(query.sql()).params(query.params()).query((rs, i) -> {
			FailedCheck check = new FailedCheck(rs.getLong("id"), rs.getTimestamp("checked_at").toInstant(),
					(Integer) rs.getObject("status_code"), rs.getInt("latency_ms"), rs.getString("error"),
					FailureKind.fromWire(rs.getString("failure_kind")), rs.getString("requested_url"),
					rs.getString("final_url"), rs.getString("response_excerpt"),
					readHeaders(rs.getString("response_headers")), (Long) rs.getObject("incident_id", Long.class));
			Map<String, Object> row = new HashMap<>();
			row.put("checked_at", check.checkedAt());
			row.put("c.id", check.id());
			row.put("check", check);
			return row;
		}).list();
		KeysetPage.Page page = FAILED_CHECK_PAGE.paginate(rows);
		return new FailedCheckPage(page.rows().stream().map(row -> (FailedCheck) row.get("check")).toList(),
				page.nextCursor());
	}

	/** The Monitor's Incidents that overlap the {@link #WINDOW_DAYS} span (or one UTC day), newest first. */
	public IncidentHistory incidents(long monitorId, LocalDate day) {
		UptimeQuery query = buildIncidentHistoryQuery(monitorId, day);
		return new IncidentHistory(jdbc.sql(query.sql())
			.params(query.params())
			.query((rs, i) -> new IncidentEntry(rs.getLong("id"), rs.getTimestamp("opened_at").toInstant(),
					instantOrNull(rs.getTimestamp("closed_at")), instantOrNull(rs.getTimestamp("first_failed_at")),
					rs.getString("last_error"), rs.getLong("failed_checks")))
			.list());
	}

	/**
	 * Failed Checks only — served by the partial {@code idx_uptime_check_failed}
	 * index, so a healthy Monitor's successes are never read.
	 */
	public static UptimeQuery buildFailedCheckQuery(long monitorId, LocalDate day, Long incidentId, String cursor) {
		StringBuilder sql = new StringBuilder("""
				SELECT c.id, c.checked_at, c.status_code, c.latency_ms, c.error, c.failure_kind, c.requested_url,
					c.final_url, c.response_excerpt, c.response_headers::text AS response_headers, c.incident_id
				FROM uptime_check c
				WHERE c.monitor_id = ? AND NOT c.success
					AND c.checked_at >= (now() AT TIME ZONE 'UTC')::date - make_interval(days => ?)
				""");
		List<Object> params = new ArrayList<>();
		params.add(monitorId);
		params.add(WINDOW_DAYS - 1);
		if (day != null) {
			sql.append(" AND c.checked_at >= (?::date AT TIME ZONE 'UTC') AND c.checked_at < ((?::date + 1) AT TIME ZONE 'UTC')");
			params.add(day);
			params.add(day);
		}
		if (incidentId != null) {
			sql.append(" AND c.incident_id = ?");
			params.add(incidentId);
		}
		KeysetPage.Tail tail = FAILED_CHECK_PAGE.build(cursor);
		sql.append(tail.sql());
		params.addAll(tail.params());
		return new UptimeQuery(sql.toString(), params);
	}

	/**
	 * Incidents still open, or closed inside the window; with a day, those whose
	 * run of failures overlaps it. Few rows per Monitor, so unpaged.
	 */
	public static UptimeQuery buildIncidentHistoryQuery(long monitorId, LocalDate day) {
		StringBuilder sql = new StringBuilder("""
				SELECT * FROM (
					SELECT i.id, i.opened_at, i.closed_at, i.last_error,
						(SELECT min(c.checked_at) FROM uptime_check c WHERE c.incident_id = i.id) AS first_failed_at,
						(SELECT count(*) FROM uptime_check c WHERE c.incident_id = i.id) AS failed_checks
					FROM uptime_incident i
					WHERE i.monitor_id = ?
						AND (i.closed_at IS NULL
							OR i.closed_at >= (now() AT TIME ZONE 'UTC')::date - make_interval(days => ?))
				) incident WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();
		params.add(monitorId);
		params.add(WINDOW_DAYS - 1);
		if (day != null) {
			sql.append(" AND coalesce(first_failed_at, opened_at) < ((?::date + 1) AT TIME ZONE 'UTC')");
			sql.append(" AND (closed_at IS NULL OR closed_at >= (?::date AT TIME ZONE 'UTC'))");
			params.add(day);
			params.add(day);
		}
		sql.append(" ORDER BY opened_at DESC");
		return new UptimeQuery(sql.toString(), params);
	}

	private Map<String, String> readHeaders(String raw) {
		return raw == null ? null : json.readValue(raw, new TypeReference<Map<String, String>>() {
		});
	}

	private static Instant instantOrNull(java.sql.Timestamp timestamp) {
		return timestamp == null ? null : timestamp.toInstant();
	}

	/**
	 * Every Uptime Monitor in scope, its current state, its open Incident if
	 * any, and its daily Uptime Check rollup over the last {@code days} days.
	 * Both narrowings are predicates, not post-filters; a Monitor with no Check yet
	 * reads {@code unknown}, not {@code up}, and an Incident opened before the
	 * window still shows.
	 */
	public Overview overview(JdbcClient jdbc, List<Long> projectIds, int days) {
		return overview(jdbc, projectIds, days, null);
	}

	private Overview overview(JdbcClient jdbc, List<Long> projectIds, int days, Long monitorId) {
		UptimeQuery monitorQuery = buildMonitorQuery(projectIds, monitorId);
		List<Monitor> monitors = jdbc.sql(monitorQuery.sql())
			.params(monitorQuery.params())
			.query(UptimeStatusService::mapMonitor)
			.list();

		Map<Long, OpenIncident> incidents = new HashMap<>();
		UptimeQuery open = buildOpenIncidentQuery(projectIds, monitorId);
		jdbc.sql(open.sql())
			.params(open.params())
			.query((rs, i) -> new OpenIncident(rs.getLong("id"), rs.getLong("monitor_id"),
					rs.getTimestamp("opened_at").toInstant(), rs.getString("last_error")))
			.list()
			.forEach(incident -> incidents.put(incident.monitorId(), incident));

		Map<Long, List<DayBucket>> days_ = new HashMap<>();
		UptimeQuery rollup = buildDailyRollupQuery(projectIds, days, monitorId);
		jdbc.sql(rollup.sql()).params(rollup.params()).query((rs, i) -> {
			long total = rs.getLong("total");
			long failures = rs.getLong("failures");
			double pct = total == 0 ? 0 : Math.round((total - failures) * 10_000.0 / total) / 100.0;
			return Map.entry(rs.getLong("monitor_id"), new DayBucket(rs.getObject("day", LocalDate.class), total,
					failures, pct, rs.getInt("avg_latency_ms")));
		}).list().forEach(entry -> days_.computeIfAbsent(entry.getKey(), k -> new ArrayList<>()).add(entry.getValue()));

		Map<Long, Boolean> lastCheck = new HashMap<>();
		UptimeQuery last = buildLastCheckQuery(projectIds, monitorId);
		jdbc.sql(last.sql())
			.params(last.params())
			.query((rs, i) -> Map.entry(rs.getLong("monitor_id"), rs.getBoolean("success")))
			.list()
			.forEach(entry -> lastCheck.put(entry.getKey(), entry.getValue()));

		List<MonitorOverview> overviews = monitors.stream().map(m -> {
			OpenIncident incident = incidents.get(m.id());
			Boolean lastSuccess = lastCheck.get(m.id());
			String status = incident != null ? "down" : lastSuccess == null ? "unknown" : lastSuccess ? "up" : "down";
			return new MonitorOverview(m.id(), m.projectId(), m.projectSlug(), m.environment(), m.url(),
					m.intervalSeconds(), status, incident, days_.getOrDefault(m.id(), List.of()));
		}).toList();
		return new Overview(overviews);
	}

	private static List<Monitor> monitors(JdbcClient jdbc, List<Long> projectIds) {
		UptimeQuery query = buildMonitorQuery(projectIds, null);
		return jdbc.sql(query.sql()).params(query.params()).query(UptimeStatusService::mapMonitor).list();
	}

	/**
	 * The Monitors in scope, optionally narrowed to one by id. Extracted as a
	 * factory so a guard can {@code EXPLAIN} this exact statement.
	 */
	public static UptimeQuery buildMonitorQuery(List<Long> project, Long id) {
		StringBuilder sql = new StringBuilder("""
				SELECT m.id, m.project_id, p.slug, m.environment, m.url, m.interval_seconds, m.timeout_seconds,
					m.consecutive_failures, m.created_at
				FROM uptime_monitor m JOIN project p ON p.id = m.project_id WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();
		appendProjects(sql, "m.project_id", project, params);
		if (id != null) {
			sql.append(" AND m.id = ?");
			params.add(id);
		}
		sql.append(" ORDER BY p.slug, m.url");
		return new UptimeQuery(sql.toString(), params);
	}

	/**
	 * The still-open Incidents, which is what makes a Monitor read {@code down}.
	 * Answered via the partial unique index on open Incidents, so it costs one
	 * index scan regardless of history size.
	 */
	public static UptimeQuery buildOpenIncidentQuery(List<Long> project, Long monitor) {
		StringBuilder sql = new StringBuilder("""
				SELECT i.id, i.monitor_id, i.opened_at, i.last_error
				FROM uptime_incident i JOIN uptime_monitor m ON m.id = i.monitor_id
				WHERE i.closed_at IS NULL
				""");
		List<Object> params = new ArrayList<>();
		appendProjects(sql, "m.project_id", project, params);
		appendMonitor(sql, monitor, params);
		return new UptimeQuery(sql.toString(), params);
	}

	/**
	 * Uptime Checks rolled up per Monitor per UTC day over the last
	 * {@code days} days, read from {@code uptime_check_daily} — the rollup
	 * {@link UptimeCheckService} maintains as it records each Check — rather
	 * than aggregated from {@code uptime_check} per request. Cost is one row
	 * per Monitor per day, independent of how often a Monitor probes; the
	 * aggregate it replaces read every Check in the window (millions of rows
	 * for a handful of 30-second Monitors).
	 */
	public static UptimeQuery buildDailyRollupQuery(List<Long> project, int days, Long monitor) {
		StringBuilder sql = new StringBuilder("""
				SELECT d.monitor_id, d.day, d.total, d.failures,
					round(d.latency_sum_ms::numeric / d.total)::int AS avg_latency_ms
				FROM uptime_check_daily d JOIN uptime_monitor m ON m.id = d.monitor_id
				WHERE d.day >= (now() AT TIME ZONE 'UTC')::date - ?
				""");
		List<Object> params = new ArrayList<>();
		params.add(days - 1);
		appendProjects(sql, "m.project_id", project, params);
		appendMonitor(sql, monitor, params);
		sql.append(" ORDER BY d.day");
		return new UptimeQuery(sql.toString(), params);
	}

	/**
	 * The most recent Uptime Check per Monitor — the state reported when
	 * there's no open Incident. One {@code LIMIT 1} probe of
	 * {@code idx_uptime_check_monitor_ts} per Monitor, so it needs no time
	 * bound and costs O(monitors). Deliberately not {@code DISTINCT ON}:
	 * Postgres has no skip scan for it, so that form reads every Check of
	 * every Monitor to keep one each. A Monitor with no Check yet yields no
	 * row.
	 */
	public static UptimeQuery buildLastCheckQuery(List<Long> project, Long monitor) {
		StringBuilder sql = new StringBuilder("""
				SELECT m.id AS monitor_id, c.success
				FROM uptime_monitor m
				CROSS JOIN LATERAL (
					SELECT success FROM uptime_check
					WHERE monitor_id = m.id ORDER BY checked_at DESC LIMIT 1
				) c
				WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();
		appendProjects(sql, "m.project_id", project, params);
		appendMonitor(sql, monitor, params);
		return new UptimeQuery(sql.toString(), params);
	}

	private static void appendMonitor(StringBuilder sql, Long monitor, List<Object> params) {
		if (monitor != null) {
			sql.append(" AND m.id = ?");
			params.add(monitor);
		}
	}

	/** Adds {@code AND <column> IN (…)} only when the filter is non-empty. */
	private static void appendProjects(StringBuilder sql, String column, List<Long> project, List<Object> params) {
		if (project == null || project.isEmpty()) {
			return;
		}
		sql.append(" AND ").append(column).append(" IN (");
		for (int i = 0; i < project.size(); i++) {
			sql.append(i == 0 ? "?" : ",?");
		}
		sql.append(")");
		params.addAll(project);
	}

	private static Monitor mapMonitor(java.sql.ResultSet rs, int rowNum) throws java.sql.SQLException {
		return new Monitor(rs.getLong("id"), rs.getLong("project_id"), rs.getString("slug"),
				rs.getString("environment"), rs.getString("url"), rs.getInt("interval_seconds"),
				rs.getInt("timeout_seconds"), rs.getInt("consecutive_failures"),
				rs.getTimestamp("created_at").toInstant());
	}

}
