package dev.outpost.uptime;

import com.fasterxml.jackson.annotation.JsonIgnore;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import dev.outpost.query.BoundedCount;
import dev.outpost.query.KeysetPage;
import org.springframework.stereotype.Service;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

@Service
public class UptimeStatusService {

	public static final int WINDOW_DAYS = 90;

	public record UptimeQuery(String sql, List<Object> params) {
	}

	public record Monitor(long id, long projectId, String projectSlug, String environment, String url,
			int intervalSeconds, int timeoutSeconds, int consecutiveFailures, Instant createdAt) {
	}

	public record DayBucket(LocalDate date, long total, long failures, double uptimePct, Integer avgLatencyMs) {
	}

	public record OpenIncident(long id, long monitorId, Instant openedAt, String lastError) {
	}

	public enum LastCheck {

		SUCCEEDED, FAILED, NONE

	}

	public record MonitorOverview(long id, long projectId, String projectSlug, String environment, String url,
			int intervalSeconds, String status, @JsonIgnore LastCheck lastCheck, OpenIncident openIncident,
			List<DayBucket> days) {
	}

	public record Overview(List<MonitorOverview> monitors) {
	}

	public record FailedCheck(long id, Instant checkedAt, Integer statusCode, int latencyMs, String error,
			FailureKind failureKind, String requestedUrl, String finalUrl, String responseExcerpt,
			Map<String, String> responseHeaders, Long incidentId) {
	}

	public record FailedCheckPage(List<FailedCheck> failedChecks, String nextCursor) {
	}

	public record IncidentEntry(long id, @JsonIgnore long monitorId, Instant openedAt, Instant closedAt, Instant firstFailedAt,
			String lastError, long failedChecks) {
	}

	public record IncidentHistory(List<IncidentEntry> incidents) {
	}

	public static final class InvalidCursorException extends RuntimeException {

		InvalidCursorException(Throwable cause) {
			super("invalid cursor", cause);
		}
	}

	public static final int FAILED_CHECK_PAGE_SIZE = 50;

	public static final int INCIDENT_PAGE_SIZE = 100;

	private static final KeysetPage FAILED_CHECK_PAGE = KeysetPage.of(KeysetPage.KeyColumn.instant("c.checked_at",
			"checked_at"), KeysetPage.KeyColumn.longs("c.id"), FAILED_CHECK_PAGE_SIZE);

	private static final KeysetPage INCIDENT_PAGE = KeysetPage.of(KeysetPage.KeyColumn.instant("opened_at"),
			KeysetPage.KeyColumn.longs("id"), INCIDENT_PAGE_SIZE);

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
		return monitor(jdbc, id);
	}

	public Optional<Monitor> monitor(JdbcClient jdbc, long id) {
		UptimeQuery query = buildMonitorQuery(List.of(), List.of(), id);
		return jdbc.sql(query.sql()).params(query.params()).query(UptimeStatusService::mapMonitor).optional();
	}

	public Overview overview(List<Long> projectIds, List<String> environments) {
		return overview(jdbc, projectIds, environments, WINDOW_DAYS, null);
	}

	public Optional<MonitorOverview> monitorOverview(long id) {
		return overview(jdbc, List.of(), List.of(), WINDOW_DAYS, id).monitors().stream().findFirst();
	}

	public FailedCheckPage failedChecks(long monitorId, LocalDate day, Long incidentId, String cursor) {
		return failedChecks(jdbc, monitorId, startOf(day), endOf(day), incidentId, cursor, FAILED_CHECK_PAGE_SIZE);
	}

	public FailedCheckPage failedChecks(JdbcClient jdbc, long monitorId, Instant from, Instant to, Long incidentId,
			String cursor, int pageSize) {
		UptimeQuery query;
		try {
			query = buildFailedCheckQuery(monitorId, from, to, incidentId, cursor, pageSize);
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
		KeysetPage.Page page = FAILED_CHECK_PAGE.paginate(rows, pageSize);
		return new FailedCheckPage(page.rows().stream().map(row -> (FailedCheck) row.get("check")).toList(),
				page.nextCursor());
	}

	public static String cursorAfter(FailedCheck check) {
		return FAILED_CHECK_PAGE.cursorAfter(Map.of("checked_at", check.checkedAt(), "c.id", check.id()));
	}

	public long countFailedChecks(JdbcClient jdbc, long monitorId, Instant from, Instant to, Long incidentId) {
		UptimeQuery query = buildFailedCheckCountQuery(monitorId, from, to, incidentId);
		return jdbc.sql(query.sql()).params(query.params()).query(Long.class).single();
	}

	public IncidentHistory incidents(long monitorId, LocalDate day) {
		return incidents(jdbc, buildIncidentHistoryQuery(monitorId, startOf(day), endOf(day)));
	}

	public IncidentHistory incidentPage(JdbcClient jdbc, Long monitorId, Instant from, Instant to, String cursor) {
		UptimeQuery query;
		try {
			query = buildIncidentPageQuery(monitorId, from, to, cursor);
		}
		catch (IllegalArgumentException e) {
			throw new InvalidCursorException(e);
		}
		return incidents(jdbc, query);
	}

	public static String cursorAfter(IncidentEntry incident) {
		return INCIDENT_PAGE.cursorAfter(Map.of("opened_at", incident.openedAt(), "id", incident.id()));
	}

	public long countIncidents(JdbcClient jdbc, Long monitorId, Instant from, Instant to) {
		UptimeQuery query = buildIncidentCountQuery(monitorId, from, to);
		return jdbc.sql(query.sql()).params(query.params()).query(Long.class).single();
	}

	private static IncidentHistory incidents(JdbcClient jdbc, UptimeQuery query) {
		return new IncidentHistory(jdbc.sql(query.sql())
			.params(query.params())
			.query((rs, i) -> new IncidentEntry(rs.getLong("id"), rs.getLong("monitor_id"),
					rs.getTimestamp("opened_at").toInstant(), instantOrNull(rs.getTimestamp("closed_at")),
					instantOrNull(rs.getTimestamp("first_failed_at")), rs.getString("last_error"), rs.getLong("failed_checks")))
			.list());
	}

	public Optional<Long> incidentMonitor(JdbcClient jdbc, long incidentId) {
		UptimeQuery query = buildIncidentMonitorQuery(incidentId);
		return jdbc.sql(query.sql()).params(query.params()).query(Long.class).optional();
	}

	public static UptimeQuery buildIncidentMonitorQuery(long incidentId) {
		return new UptimeQuery("SELECT i.monitor_id FROM uptime_incident i WHERE i.id = ?", List.of(incidentId));
	}

	public static UptimeQuery buildFailedCheckQuery(long monitorId, Instant from, Instant to, Long incidentId,
			String cursor, int pageSize) {
		StringBuilder sql = new StringBuilder("""
				SELECT c.id, c.checked_at, c.status_code, c.latency_ms, c.error, c.failure_kind, c.requested_url,
					c.final_url, c.response_excerpt, c.response_headers::text AS response_headers, c.incident_id
				FROM uptime_check c
				""");
		List<Object> params = new ArrayList<>();
		appendFailedChecks(sql, params, monitorId, from, to, incidentId);
		KeysetPage.Tail tail = FAILED_CHECK_PAGE.build(cursor, pageSize + 1);
		sql.append(tail.sql());
		params.addAll(tail.params());
		return new UptimeQuery(sql.toString(), params);
	}

	public static UptimeQuery buildFailedCheckCountQuery(long monitorId, Instant from, Instant to, Long incidentId) {
		StringBuilder sql = new StringBuilder("SELECT 1 FROM uptime_check c ");
		List<Object> params = new ArrayList<>();
		appendFailedChecks(sql, params, monitorId, from, to, incidentId);
		return new UptimeQuery(BoundedCount.of(sql.toString()), params);
	}

	private static void appendFailedChecks(StringBuilder sql, List<Object> params, long monitorId, Instant from,
			Instant to, Long incidentId) {
		sql.append("WHERE c.monitor_id = ? AND NOT c.success AND c.checked_at >= ?");
		params.add(monitorId);
		params.add(Timestamp.from(from));
		if (to != null) {
			sql.append(" AND c.checked_at < ?");
			params.add(Timestamp.from(to));
		}
		if (incidentId != null) {
			sql.append(" AND c.incident_id = ?");
			params.add(incidentId);
		}
	}

	public static UptimeQuery buildIncidentHistoryQuery(Long monitorId, Instant from, Instant to) {
		StringBuilder sql = new StringBuilder();
		List<Object> params = new ArrayList<>();
		appendIncidents(sql, params, monitorId, from, to);
		sql.append(" ORDER BY opened_at DESC, id DESC");
		return new UptimeQuery(sql.toString(), params);
	}

	public static UptimeQuery buildIncidentPageQuery(Long monitorId, Instant from, Instant to, String cursor) {
		StringBuilder sql = new StringBuilder();
		List<Object> params = new ArrayList<>();
		appendIncidents(sql, params, monitorId, from, to);
		KeysetPage.Tail tail = INCIDENT_PAGE.build(cursor);
		sql.append(tail.sql());
		params.addAll(tail.params());
		return new UptimeQuery(sql.toString(), params);
	}

	public static UptimeQuery buildIncidentCountQuery(Long monitorId, Instant from, Instant to) {
		StringBuilder sql = new StringBuilder();
		List<Object> params = new ArrayList<>();
		appendIncidents(sql, params, monitorId, from, to);
		return new UptimeQuery(BoundedCount.of(sql.toString()), params);
	}

	private static void appendIncidents(StringBuilder sql, List<Object> params, Long monitorId, Instant from, Instant to) {
		sql.append("""
				SELECT * FROM (
					SELECT i.id, i.monitor_id, i.opened_at, i.closed_at, i.last_error,
						(SELECT min(c.checked_at) FROM uptime_check c WHERE c.incident_id = i.id) AS first_failed_at,
						(SELECT count(*) FROM uptime_check c WHERE c.incident_id = i.id) AS failed_checks
					FROM uptime_incident i
					WHERE (i.closed_at IS NULL OR i.closed_at >= ?)
				) incident WHERE 1=1
				""");
		params.add(Timestamp.from(from));
		if (monitorId != null) {
			sql.append(" AND monitor_id = ?");
			params.add(monitorId);
		}
		if (to != null) {
			sql.append(" AND coalesce(first_failed_at, opened_at) < ?");
			params.add(Timestamp.from(to));
		}
	}

	private Map<String, String> readHeaders(String raw) {
		return raw == null ? null : json.readValue(raw, new TypeReference<Map<String, String>>() {
		});
	}

	private static Instant instantOrNull(Timestamp timestamp) {
		return timestamp == null ? null : timestamp.toInstant();
	}

	public static Instant startOfHistory(int days) {
		return utcMidnight(LocalDate.now(ZoneOffset.UTC).minusDays(days - 1));
	}

	private static Instant startOf(LocalDate day) {
		Instant earliest = startOfHistory(WINDOW_DAYS);
		return day == null || utcMidnight(day).isBefore(earliest) ? earliest : utcMidnight(day);
	}

	private static Instant endOf(LocalDate day) {
		return day == null ? null : utcMidnight(day.plusDays(1));
	}

	private static Instant utcMidnight(LocalDate day) {
		return day.atStartOfDay(ZoneOffset.UTC).toInstant();
	}

	public Overview overview(JdbcClient jdbc, List<Long> projectIds, int days) {
		return overview(jdbc, projectIds, List.of(), days, null);
	}

	private Overview overview(JdbcClient jdbc, List<Long> projectIds, List<String> environments, int days,
			Long monitorId) {
		UptimeQuery monitorQuery = buildMonitorQuery(projectIds, environments, monitorId);
		List<Monitor> monitors = jdbc.sql(monitorQuery.sql())
			.params(monitorQuery.params())
			.query(UptimeStatusService::mapMonitor)
			.list();

		Map<Long, OpenIncident> incidents = new HashMap<>();
		UptimeQuery open = buildOpenIncidentQuery(projectIds, environments, monitorId);
		jdbc.sql(open.sql())
			.params(open.params())
			.query((rs, i) -> new OpenIncident(rs.getLong("id"), rs.getLong("monitor_id"),
					rs.getTimestamp("opened_at").toInstant(), rs.getString("last_error")))
			.list()
			.forEach(incident -> incidents.put(incident.monitorId(), incident));

		Map<Long, List<DayBucket>> days_ = new HashMap<>();
		UptimeQuery rollup = buildDailyRollupQuery(projectIds, environments, days, monitorId);
		jdbc.sql(rollup.sql()).params(rollup.params()).query((rs, i) -> {
			long total = rs.getLong("total");
			long failures = rs.getLong("failures");
			double pct = total == 0 ? 0 : Math.round((total - failures) * 10_000.0 / total) / 100.0;
			return Map.entry(rs.getLong("monitor_id"), new DayBucket(rs.getObject("day", LocalDate.class), total,
					failures, pct, rs.getObject("avg_latency_ms", Integer.class)));
		}).list().forEach(entry -> days_.computeIfAbsent(entry.getKey(), k -> new ArrayList<>()).add(entry.getValue()));

		Map<Long, LastCheck> lastCheck = new HashMap<>();
		UptimeQuery last = buildLastCheckQuery(projectIds, environments, monitorId);
		jdbc.sql(last.sql())
			.params(last.params())
			.query((rs, i) -> Map.entry(rs.getLong("monitor_id"),
					rs.getBoolean("success") ? LastCheck.SUCCEEDED : LastCheck.FAILED))
			.list()
			.forEach(entry -> lastCheck.put(entry.getKey(), entry.getValue()));

		List<MonitorOverview> overviews = monitors.stream().map(m -> {
			OpenIncident incident = incidents.get(m.id());
			LastCheck latest = lastCheck.getOrDefault(m.id(), LastCheck.NONE);
			String status = incident != null ? "down" : switch (latest) {
				case SUCCEEDED -> "up";
				case FAILED -> "down";
				case NONE -> "unknown";
			};
			return new MonitorOverview(m.id(), m.projectId(), m.projectSlug(), m.environment(), m.url(),
					m.intervalSeconds(), status, latest, incident, days_.getOrDefault(m.id(), List.of()));
		}).toList();
		return new Overview(overviews);
	}

	private static List<Monitor> monitors(JdbcClient jdbc, List<Long> projectIds) {
		UptimeQuery query = buildMonitorQuery(projectIds, List.of(), null);
		return jdbc.sql(query.sql()).params(query.params()).query(UptimeStatusService::mapMonitor).list();
	}

	public static UptimeQuery buildMonitorQuery(List<Long> project, List<String> environment, Long id) {
		StringBuilder sql = new StringBuilder("""
				SELECT m.id, m.project_id, p.slug, m.environment, m.url, m.interval_seconds, m.timeout_seconds,
					m.consecutive_failures, m.created_at
				FROM uptime_monitor m JOIN project p ON p.id = m.project_id WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();
		appendIn(sql, "m.project_id", project, params);
		appendIn(sql, "m.environment", environment, params);
		if (id != null) {
			sql.append(" AND m.id = ?");
			params.add(id);
		}
		sql.append(" ORDER BY p.slug, m.url");
		return new UptimeQuery(sql.toString(), params);
	}

	public static UptimeQuery buildOpenIncidentQuery(List<Long> project, List<String> environment, Long monitor) {
		StringBuilder sql = new StringBuilder("""
				SELECT i.id, i.monitor_id, i.opened_at, i.last_error
				FROM uptime_incident i JOIN uptime_monitor m ON m.id = i.monitor_id
				WHERE i.closed_at IS NULL
				""");
		List<Object> params = new ArrayList<>();
		appendIn(sql, "m.project_id", project, params);
		appendIn(sql, "m.environment", environment, params);
		appendMonitor(sql, monitor, params);
		return new UptimeQuery(sql.toString(), params);
	}

	public static UptimeQuery buildDailyRollupQuery(List<Long> project, List<String> environment, int days, Long monitor) {
		StringBuilder sql = new StringBuilder("""
				SELECT d.monitor_id, d.day, d.total, d.failures,
					round(d.success_latency_sum_ms::numeric / nullif(d.total - d.failures, 0))::int AS avg_latency_ms
				FROM uptime_check_daily d JOIN uptime_monitor m ON m.id = d.monitor_id
				WHERE d.day >= (now() AT TIME ZONE 'UTC')::date - ?
				""");
		List<Object> params = new ArrayList<>();
		params.add(days - 1);
		appendIn(sql, "m.project_id", project, params);
		appendIn(sql, "m.environment", environment, params);
		appendMonitor(sql, monitor, params);
		sql.append(" ORDER BY d.day");
		return new UptimeQuery(sql.toString(), params);
	}

	public static UptimeQuery buildLastCheckQuery(List<Long> project, List<String> environment, Long monitor) {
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
		appendIn(sql, "m.project_id", project, params);
		appendIn(sql, "m.environment", environment, params);
		appendMonitor(sql, monitor, params);
		return new UptimeQuery(sql.toString(), params);
	}

	private static void appendMonitor(StringBuilder sql, Long monitor, List<Object> params) {
		if (monitor != null) {
			sql.append(" AND m.id = ?");
			params.add(monitor);
		}
	}

	private static void appendIn(StringBuilder sql, String column, List<?> values, List<Object> params) {
		if (values == null || values.isEmpty()) {
			return;
		}
		sql.append(" AND ").append(column).append(" IN (");
		for (int i = 0; i < values.size(); i++) {
			sql.append(i == 0 ? "?" : ",?");
		}
		sql.append(")");
		params.addAll(values);
	}

	private static Monitor mapMonitor(java.sql.ResultSet rs, int rowNum) throws java.sql.SQLException {
		return new Monitor(rs.getLong("id"), rs.getLong("project_id"), rs.getString("slug"),
				rs.getString("environment"), rs.getString("url"), rs.getInt("interval_seconds"),
				rs.getInt("timeout_seconds"), rs.getInt("consecutive_failures"),
				rs.getTimestamp("created_at").toInstant());
	}

}
