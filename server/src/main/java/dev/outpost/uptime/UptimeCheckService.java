package dev.outpost.uptime;

import dev.outpost.notifications.NotificationOccurrence;
import dev.outpost.notifications.NotificationPublisher;
import dev.outpost.uptime.UptimeProber.ProbeResult;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

@Service
public class UptimeCheckService {

	static final int FAILURES_TO_OPEN_INCIDENT = 3;

	private final JdbcClient jdbc;
	private final TransactionTemplate transaction;
	private final NotificationPublisher notifications;

	private final ObjectMapper json;

	public UptimeCheckService(JdbcClient jdbc, PlatformTransactionManager transactionManager,
			NotificationPublisher notifications, ObjectMapper json) {
		this.jdbc = jdbc;
		this.transaction = new TransactionTemplate(transactionManager);
		this.notifications = notifications;
		this.json = json;
	}

	public void recordResult(long monitorId, int intervalSeconds, ProbeResult result) {
		AtomicReference<NotificationOccurrence> occurrence = new AtomicReference<>();
		transaction.executeWithoutResult(status -> {
			long checkId = jdbc.sql("""
					INSERT INTO uptime_check (monitor_id, success, status_code, latency_ms, error, failure_kind,
						requested_url, final_url, response_excerpt, response_headers)
					VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb) RETURNING id
					""")
				.param(monitorId)
				.param(result.success())
				.param(result.statusCode())
				.param(result.latencyMs())
				.param(result.error())
				.param(result.failureKind() == null ? null : result.failureKind().wire())
				.param(result.requestedUrl())
				.param(result.finalUrl())
				.param(result.responseExcerpt())
				.param(result.responseHeaders() == null ? null : json.writeValueAsString(result.responseHeaders()))
				.query(Long.class)
				.single();
			jdbc.sql("""
					INSERT INTO uptime_check_daily (monitor_id, day, total, failures, success_latency_sum_ms)
					VALUES (?, (now() AT TIME ZONE 'UTC')::date, 1, ?, ?)
					ON CONFLICT (monitor_id, day) DO UPDATE SET
						total = uptime_check_daily.total + 1,
						failures = uptime_check_daily.failures + EXCLUDED.failures,
						success_latency_sum_ms = uptime_check_daily.success_latency_sum_ms + EXCLUDED.success_latency_sum_ms
					""")
				.param(monitorId)
				.param(result.success() ? 0 : 1)
				.param(result.success() ? result.latencyMs() : 0)
				.update();
			if (result.success()) {
				jdbc.sql("""
						UPDATE uptime_monitor SET consecutive_failures = 0,
							next_check_at = now() + make_interval(secs => ?)
						WHERE id = ?
						""").param(intervalSeconds).param(monitorId).update();
				occurrence.set(closeIncident(monitorId));
			}
			else {
				int failures = jdbc.sql("""
						UPDATE uptime_monitor SET consecutive_failures = consecutive_failures + 1,
							next_check_at = now() + make_interval(secs => ?)
						WHERE id = ? RETURNING consecutive_failures
						""").param(intervalSeconds).param(monitorId).query(Integer.class).single();
				if (failures >= FAILURES_TO_OPEN_INCIDENT) {
					OpenedIncident opened = openIncident(monitorId, result.error());
					tagFailures(monitorId, checkId, opened, failures);
					occurrence.set(opened.occurrence());
				}
			}
		});
		NotificationOccurrence pending = occurrence.get();
		if (pending != null) {
			try {
				notifications.publish(pending);
			}
			catch (RuntimeException notificationFailureMustNotFailTheCheck) {
			}
		}
	}

	private void tagFailures(long monitorId, long checkId, OpenedIncident opened, int failures) {
		if (opened.inserted()) {
			jdbc.sql("""
					UPDATE uptime_check SET incident_id = ?
					WHERE id IN (SELECT id FROM uptime_check WHERE monitor_id = ?
						ORDER BY checked_at DESC, id DESC LIMIT ?)
					""").param(opened.id()).param(monitorId).param(failures).update();
		}
		else {
			jdbc.sql("UPDATE uptime_check SET incident_id = ? WHERE id = ?").param(opened.id()).param(checkId).update();
		}
	}

	private OpenedIncident openIncident(long monitorId, String failureReason) {
		Incident incident = jdbc.sql("""
				INSERT INTO uptime_incident (monitor_id, last_error) VALUES (?, ?)
				ON CONFLICT (monitor_id) WHERE closed_at IS NULL
				DO UPDATE SET last_error = EXCLUDED.last_error
				RETURNING id, opened_at, closed_at, (xmax = 0) AS inserted
				""")
			.param(monitorId)
			.param(failureReason)
			.query((rs, i) -> new Incident(rs.getLong("id"), rs.getTimestamp("opened_at").toInstant(), null,
					rs.getBoolean("inserted")))
			.single();
		if (!incident.inserted()) {
			return new OpenedIncident(incident.id(), false, null);
		}
		Monitor monitor = loadMonitor(monitorId);
		NotificationOccurrence occurrence = monitor == null ? null
				: new NotificationOccurrence.IncidentStarted(monitor.projectId(), monitorId, monitor.url(),
						monitor.environment(), failureReason, incident.openedAt());
		return new OpenedIncident(incident.id(), true, occurrence);
	}

	private NotificationOccurrence closeIncident(long monitorId) {
		Incident incident = jdbc.sql("""
				UPDATE uptime_incident SET closed_at = now()
				WHERE monitor_id = ? AND closed_at IS NULL
				RETURNING id, opened_at, closed_at
				""")
			.param(monitorId)
			.query((rs, i) -> new Incident(rs.getLong("id"), rs.getTimestamp("opened_at").toInstant(),
					rs.getTimestamp("closed_at").toInstant(), false))
			.optional()
			.orElse(null);
		if (incident == null) {
			return null;
		}
		Monitor monitor = loadMonitor(monitorId);
		if (monitor == null) {
			return null;
		}
		Duration downtime = Duration.between(incident.openedAt(), incident.closedAt());
		return new NotificationOccurrence.IncidentResolved(monitor.projectId(), monitorId, monitor.url(),
				monitor.environment(), incident.openedAt(), incident.closedAt(), downtime);
	}

	private Monitor loadMonitor(long monitorId) {
		return jdbc.sql("SELECT project_id, url, environment FROM uptime_monitor WHERE id = ?")
			.param(monitorId)
			.query((rs, i) -> new Monitor(rs.getLong("project_id"), rs.getString("url"), rs.getString("environment")))
			.optional()
			.orElse(null);
	}

	private record Incident(long id, Instant openedAt, Instant closedAt, boolean inserted) {
	}

	private record OpenedIncident(long id, boolean inserted, NotificationOccurrence occurrence) {
	}

	private record Monitor(long projectId, String url, String environment) {
	}
}
