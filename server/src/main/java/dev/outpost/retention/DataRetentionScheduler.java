package dev.outpost.retention;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.event.Level;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

@Component
public class DataRetentionScheduler implements SmartLifecycle {

	private static final Logger log = LoggerFactory.getLogger(DataRetentionScheduler.class);
	private static final LocalTime RUN_TIME = LocalTime.of(2, 0);

	private static final Duration NOTIFICATION_HISTORY_RETENTION = Duration.ofDays(30);

	private static final Duration UPLOAD_STAGING = Duration.ofHours(24);

	private final DataRetentionSettings settings;
	private final DataRetentionService cleanup;
	private ScheduledExecutorService executor;
	private volatile boolean running;

	public DataRetentionScheduler(DataRetentionSettings settings, DataRetentionService cleanup) {
		this.settings = settings;
		this.cleanup = cleanup;
	}

	@Override
	public synchronized void start() {
		if (running) {
			return;
		}
		running = true;
		executor = Executors.newSingleThreadScheduledExecutor(runnable -> {
			Thread thread = new Thread(runnable, "data-retention");
			thread.setDaemon(true);
			return thread;
		});
		Instant now = Instant.now();
		long initialDelay = Math.max(0, Duration.between(now, nextRunAfter(now)).toMillis());
		executor.scheduleAtFixedRate(this::runSafely, initialDelay, Duration.ofDays(1).toMillis(),
				TimeUnit.MILLISECONDS);
		log.info("data retention scheduler started: runs daily at {} UTC, next at {}", RUN_TIME, nextRunAfter(now));
	}

	@Override
	public synchronized void stop() {
		running = false;
		if (executor != null) {
			executor.shutdownNow();
		}
	}

	@Override
	public boolean isRunning() {
		return running;
	}

	void runOnce(Instant runInstant) {
		long startedAt = System.nanoTime();
		int timedOutBefore = cleanup.timedOutStepsSinceStart();
		int notifications = cleanup.cleanupNotificationHistory(runInstant.minus(NOTIFICATION_HISTORY_RETENTION));
		DataRetentionSettings.Policy policy = settings.get();
		if (policy.enabled()) {
			DataRetentionService.CleanupResult result = cleanup
				.cleanup(runInstant.minus(Duration.ofDays(policy.retentionDays())));
			int timedOut = cleanup.timedOutStepsSinceStart() - timedOutBefore;
			log.atLevel(finishedLevel(result.deferredProjects() + timedOut))
				.log("data retention run finished in {} ms, keeping {} days: deleted {} events, {} issues; "
						+ "dropped {} telemetry partitions; boundary-deleted {} logs, {} transactions, {} spans; "
						+ "{} uptime checks, {} closed incidents, {} notifications; "
						+ "{} projects deferred, {} steps timed out", millisSince(startedAt), policy.retentionDays(),
						result.events(), result.issues(), result.droppedPartitions(), result.logs(),
						result.transactions(), result.spans(), result.uptimeChecks(), result.uptimeIncidents(),
						notifications, result.deferredProjects(), timedOut);
		}
		else {
			int uptimeDays = DataRetentionSettings.DEFAULT.retentionDays();
			DataRetentionService.UptimeCleanup result = cleanup
				.cleanupUptime(runInstant.minus(Duration.ofDays(uptimeDays)));
			int timedOut = cleanup.timedOutStepsSinceStart() - timedOutBefore;
			log.atLevel(finishedLevel(timedOut))
				.log("data retention run finished in {} ms, keeping all telemetry: deleted {} uptime checks, "
						+ "{} closed incidents, {} notifications; {} steps timed out", millisSince(startedAt),
						result.checks(), result.incidents(), notifications, timedOut);
		}
		warnAboutAbandonedUploads(runInstant);
	}

	private void warnAboutAbandonedUploads(Instant runInstant) {
		long abandoned = cleanup.uploadChunksStagedBefore(runInstant.minus(UPLOAD_STAGING));
		if (abandoned > 0) {
			log.warn("{} upload chunks were staged over {} h ago and never assembled; nothing deletes them", abandoned,
					UPLOAD_STAGING.toHours());
		}
	}

	private static Level finishedLevel(int unfinishedWork) {
		return unfinishedWork > 0 ? Level.WARN : Level.INFO;
	}

	private static long millisSince(long nanoTime) {
		return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - nanoTime);
	}

	static Instant nextRunAfter(Instant instant) {
		ZonedDateTime now = instant.atZone(ZoneOffset.UTC);
		ZonedDateTime candidate = now.toLocalDate().atTime(RUN_TIME).atZone(ZoneOffset.UTC);
		if (!candidate.toInstant().isAfter(instant)) {
			candidate = candidate.plusDays(1);
		}
		return candidate.toInstant();
	}

	private void runSafely() {
		long startedAt = System.nanoTime();
		try {
			runOnce(Instant.now());
		}
		catch (Throwable wouldCancelEveryLaterRun) {
			if (!running) {
				log.info("data retention run cut short by shutdown after {} ms", millisSince(startedAt));
				return;
			}
			log.error("data retention run failed after {} ms; will retry at the next daily run", millisSince(startedAt),
					wouldCancelEveryLaterRun);
		}
	}
}
