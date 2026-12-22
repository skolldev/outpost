package dev.outpost.retention;

import dev.outpost.db.PartitionManager;
import dev.outpost.pipeline.EventStore;
import dev.outpost.pipeline.EventStore.ExpiredEvents;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionTimedOutException;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class DataRetentionService {

	private static final Logger log = LoggerFactory.getLogger(DataRetentionService.class);

	public record CleanupResult(int events, int issues, int logs, int transactions, int spans, int droppedPartitions,
			int uptimeChecks, int uptimeIncidents, int deferredProjects) {
	}

	public record UptimeCleanup(int checks, int incidents) {
	}

	private record TelemetryCleanup(int logs, int transactions, int spans, int droppedPartitions, int uptimeChecks,
			int uptimeIncidents) {
	}

	private record TxnSpanCleanup(int transactions, int spans) {
	}

	private final JdbcClient jdbc;
	private final PartitionManager partitions;
	private final TransactionTemplate projectChunkTransaction;
	private final TransactionTemplate telemetryTransaction;
	private final EventStore eventStore;
	private final int eventChunkSize;
	private final int chunkTimeoutSeconds;
	private final AtomicInteger timedOutSteps = new AtomicInteger();

	public DataRetentionService(JdbcClient jdbc, PlatformTransactionManager transactionManager,
			PartitionManager partitions, EventStore eventStore,
			@Value("${outpost.retention.event-chunk-size:10000}") int eventChunkSize,
			@Value("${outpost.retention.chunk-timeout-seconds:30}") int chunkTimeoutSeconds) {
		if (eventChunkSize < 1) {
			throw new IllegalArgumentException("outpost.retention.event-chunk-size must be positive");
		}
		if (chunkTimeoutSeconds < 1) {
			throw new IllegalArgumentException("outpost.retention.chunk-timeout-seconds must be positive");
		}
		this.jdbc = jdbc;
		this.partitions = partitions;
		this.projectChunkTransaction = new TransactionTemplate(transactionManager);
		this.projectChunkTransaction.setTimeout(chunkTimeoutSeconds);
		this.telemetryTransaction = new TransactionTemplate(transactionManager);
		this.telemetryTransaction.setTimeout(chunkTimeoutSeconds);
		this.eventStore = eventStore;
		this.eventChunkSize = eventChunkSize;
		this.chunkTimeoutSeconds = chunkTimeoutSeconds;
	}

	int timedOutStepsSinceStart() {
		return timedOutSteps.get();
	}

	public CleanupResult cleanup(Instant cutoff) {
		Timestamp timestamp = Timestamp.from(cutoff);
		int events = 0;
		int issues = 0;
		int deferredProjects = 0;
		List<Long> projectIds = jdbc.sql("SELECT id FROM project ORDER BY id").query(Long.class).list();

		for (long projectId : projectIds) {
			int projectEvents = 0;
			while (true) {
				ExpiredEvents chunk;
				try {
					chunk = Objects.requireNonNull(projectChunkTransaction
						.execute(status -> eventStore.expireEvents(projectId, cutoff, eventChunkSize)));
				}
				catch (RuntimeException e) {
					if (!isTimeout(e)) {
						throw new IllegalStateException("retention failed for project " + projectId, e);
					}
					deferredProjects++;
					log.warn("deferring retention for project {}: a cleanup chunk passed {} s, {} events deleted before it",
							projectId, chunkTimeoutSeconds, projectEvents);
					break;
				}
				if (chunk.projectBusy()) {
					deferredProjects++;
					log.info("deferring retention for busy project {}", projectId);
					break;
				}
				events += chunk.events();
				projectEvents += chunk.events();
				issues += chunk.issues();
				if (chunk.events() < eventChunkSize) {
					break;
				}
			}
		}

		int droppedEventPartitions = deferredProjects == 0
				? runStep("event partition drop", 0,
						() -> partitions.dropExpiredPartitions(PartitionManager.EVENT, cutoff, chunkTimeoutSeconds, true))
				: 0;

		TelemetryCleanup telemetry = cleanupTelemetry(cutoff, timestamp);
		return new CleanupResult(events, issues, telemetry.logs(), telemetry.transactions(), telemetry.spans(),
				droppedEventPartitions + telemetry.droppedPartitions(), telemetry.uptimeChecks(),
				telemetry.uptimeIncidents(), deferredProjects);
	}

	private TelemetryCleanup cleanupTelemetry(Instant cutoff, Timestamp timestamp) {
		int droppedPartitions = dropExpiredPartitions(PartitionManager.LOG_RECORD, cutoff)
				+ dropExpiredPartitions(PartitionManager.TXN, cutoff)
				+ dropExpiredPartitions(PartitionManager.SPAN, cutoff);

		int logs = runStep("log_record boundary delete", 0,
				() -> boundaryDelete("DELETE FROM log_record WHERE \"timestamp\" < ?", timestamp));
		Timestamp boundaryWeekEnd = weekAfter(cutoff);
		TxnSpanCleanup txnSpan = runStep("txn/span boundary delete", new TxnSpanCleanup(0, 0),
				() -> Objects.requireNonNull(
						telemetryTransaction.execute(status -> cleanupBoundaryTxnAndSpans(timestamp, boundaryWeekEnd))));
		UptimeCleanup uptime = cleanupUptime(cutoff);

		return new TelemetryCleanup(logs, txnSpan.transactions(), txnSpan.spans(), droppedPartitions, uptime.checks(),
				uptime.incidents());
	}

	public UptimeCleanup cleanupUptime(Instant cutoff) {
		Timestamp timestamp = Timestamp.from(cutoff);
		int checks = runStep("uptime_check delete", 0,
				() -> boundaryDelete("DELETE FROM uptime_check WHERE checked_at < ?", timestamp));
		runStep("uptime_check_daily delete", 0, () -> boundaryDelete(
				"DELETE FROM uptime_check_daily WHERE day < (?::timestamptz AT TIME ZONE 'UTC')::date", timestamp));
		int incidents = runStep("uptime_incident delete", 0, () -> boundaryDelete(
				"DELETE FROM uptime_incident WHERE closed_at IS NOT NULL AND closed_at < ?", timestamp));
		return new UptimeCleanup(checks, incidents);
	}

	public int cleanupNotificationHistory(Instant cutoff) {
		return runStep("notification_history delete", 0,
				() -> boundaryDelete("DELETE FROM notification_history WHERE created_at < ?", Timestamp.from(cutoff)));
	}

	long uploadChunksStagedBefore(Instant cutoff) {
		return jdbc.sql("SELECT count(*) FROM upload_chunk WHERE created_at < ?")
			.param(Timestamp.from(cutoff))
			.query(Long.class)
			.single();
	}

	private int dropExpiredPartitions(String table, Instant cutoff) {
		return runStep(table + " partition drop", 0,
				() -> partitions.dropExpiredPartitions(table, cutoff, chunkTimeoutSeconds));
	}

	private int boundaryDelete(String sql, Timestamp cutoff) {
		return Objects.requireNonNull(telemetryTransaction.execute(status -> jdbc.sql(sql).param(cutoff).update()));
	}

	private TxnSpanCleanup cleanupBoundaryTxnAndSpans(Timestamp cutoff, Timestamp boundaryWeekEnd) {
		int transactions = jdbc.sql("DELETE FROM txn WHERE start_ts < ?").param(cutoff).update();
		int expiredSpans = jdbc.sql("DELETE FROM span WHERE start_ts < ?").param(cutoff).update();
		int orphanSpans = jdbc.sql("""
				DELETE FROM span s
				WHERE s.start_ts >= ? AND s.start_ts < ?
				  AND NOT EXISTS (SELECT 1 FROM txn t WHERE t.id = s.txn_id)
				""").param(cutoff).param(boundaryWeekEnd).update();
		return new TxnSpanCleanup(transactions, expiredSpans + orphanSpans);
	}

	private static Timestamp weekAfter(Instant cutoff) {
		return Timestamp.from(PartitionManager.weekStart(cutoff).plusWeeks(1).atStartOfDay(ZoneOffset.UTC).toInstant());
	}

	private <T> T runStep(String description, T timeoutFallback, Supplier<T> step) {
		try {
			return step.get();
		}
		catch (RuntimeException e) {
			if (!isTimeout(e)) {
				throw new IllegalStateException("retention step '" + description + "' failed", e);
			}
			timedOutSteps.incrementAndGet();
			log.warn("deferring retention step '{}': it passed {} s", description, chunkTimeoutSeconds);
			return timeoutFallback;
		}
	}

	private boolean isTimeout(RuntimeException exception) {
		if (exception instanceof TransactionTimedOutException || exception instanceof QueryTimeoutException) {
			return true;
		}
		for (Throwable cause = exception; cause != null; cause = cause.getCause()) {
			if (cause instanceof SQLException sqlException && "57014".equals(sqlException.getSQLState())) {
				return true;
			}
		}
		return false;
	}
}
