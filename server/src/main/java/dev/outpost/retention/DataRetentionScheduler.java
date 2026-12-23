package dev.outpost.retention;

import java.time.Clock;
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
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

@Component
public class DataRetentionScheduler implements SmartLifecycle {

	private static final Logger log = LoggerFactory.getLogger(DataRetentionScheduler.class);
	private static final LocalTime RUN_TIME = LocalTime.of(2, 0);

	private static final Duration CLOCK_CHECK_INTERVAL = Duration.ofSeconds(10);

	private static final Duration NOTIFICATION_HISTORY_RETENTION = Duration.ofDays(30);

	private static final Duration UPLOAD_STAGING = Duration.ofHours(24);

	private final DataRetentionSettings settings;
	private final DataRetentionService cleanup;
	private final RetentionRuns runs;
	private final Clock clock;
	private final Duration clockCheckInterval;
	private ScheduledExecutorService executor;
	private volatile Instant nextRun;
	private volatile Instant lastRunScheduledFor;
	private volatile boolean running;

	@Autowired
	public DataRetentionScheduler(DataRetentionSettings settings, DataRetentionService cleanup, RetentionRuns runs) {
		this(settings, cleanup, runs, Clock.systemUTC(), CLOCK_CHECK_INTERVAL);
	}

	DataRetentionScheduler(DataRetentionSettings settings, DataRetentionService cleanup, RetentionRuns runs, Clock clock,
			Duration clockCheckInterval) {
		this.settings = settings;
		this.cleanup = cleanup;
		this.runs = runs;
		this.clock = clock;
		this.clockCheckInterval = clockCheckInterval;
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
		if (nextRun == null) {
			nextRun = nextRunAfter(clock.instant());
		}
		executor.scheduleWithFixedDelay(this::runIfDue, clockCheckInterval.toMillis(), clockCheckInterval.toMillis(),
				TimeUnit.MILLISECONDS);
		log.info("data retention scheduler started: runs daily at {} UTC, next at {}", RUN_TIME, nextRun);
	}

	private void runIfDue() {
		Instant now = clock.instant();
		Instant upcoming = nextRunAfter(now);
		if (!now.isBefore(nextRun)) {
			lastRunScheduledFor = upcoming.minus(Duration.ofDays(1));
			nextRun = upcoming;
			runSafely(now);
		}
		else if (!upcoming.equals(lastRunScheduledFor)) {
			nextRun = upcoming;
		}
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

	public void runOnce(Instant runInstant) {
		long startedAt = System.nanoTime();
		int timedOutBefore = cleanup.timedOutStepsSinceStart();
		int notifications = cleanup.cleanupNotificationHistory(runInstant.minus(NOTIFICATION_HISTORY_RETENTION));
		DataRetentionSettings.Policy policy = settings.get();
		if (policy.enabled()) {
			DataRetentionService.CleanupResult result = cleanup
				.cleanup(runInstant.minus(Duration.ofDays(policy.retentionDays())));
			int timedOut = cleanup.timedOutStepsSinceStart() - timedOutBefore;
			long took = millisSince(startedAt);
			log.atLevel(finishedLevel(result.deferredProjects() + timedOut))
				.log("data retention run finished in {} ms, keeping {} days: deleted {} events, {} issues; "
						+ "dropped {} telemetry partitions; boundary-deleted {} logs, {} transactions, {} spans; "
						+ "{} uptime checks, {} closed incidents, {} notifications; "
						+ "{} projects deferred, {} steps timed out", took, policy.retentionDays(),
						result.events(), result.issues(), result.droppedPartitions(), result.logs(),
						result.transactions(), result.spans(), result.uptimeChecks(), result.uptimeIncidents(),
						notifications, result.deferredProjects(), timedOut);
			record(new RetentionRun(runInstant.plusMillis(took), took, false,
					true, result.events(), result.issues(), result.droppedPartitions(), result.logs(),
					result.transactions(), result.spans(), result.uptimeChecks(), result.uptimeIncidents(),
					notifications, result.deferredProjects(), timedOut));
		}
		else {
			int uptimeDays = DataRetentionSettings.DEFAULT.retentionDays();
			DataRetentionService.UptimeCleanup result = cleanup
				.cleanupUptime(runInstant.minus(Duration.ofDays(uptimeDays)));
			int timedOut = cleanup.timedOutStepsSinceStart() - timedOutBefore;
			long took = millisSince(startedAt);
			log.atLevel(finishedLevel(timedOut))
				.log("data retention run finished in {} ms, keeping all telemetry: deleted {} uptime checks, "
						+ "{} closed incidents, {} notifications; {} steps timed out", took,
						result.checks(), result.incidents(), notifications, timedOut);
			record(new RetentionRun(runInstant.plusMillis(took), took, false,
					false, 0, 0, 0, 0, 0, 0, result.checks(), result.incidents(), notifications, 0, timedOut));
		}
		warnAboutAbandonedUploads(runInstant);
	}

	private void warnAboutAbandonedUploads(Instant runInstant) {
		try {
			long abandoned = cleanup.uploadChunksStagedBefore(runInstant.minus(UPLOAD_STAGING));
			if (abandoned > 0) {
				log.warn("{} upload chunks were staged over {} h ago and never assembled; nothing deletes them", abandoned,
						UPLOAD_STAGING.toHours());
			}
		}
		catch (RuntimeException e) {
			log.warn("could not check for abandoned upload chunks after the data retention run", e);
		}
	}

	private static Level finishedLevel(int unfinishedWork) {
		return unfinishedWork > 0 ? Level.WARN : Level.INFO;
	}

	private static long millisSince(long nanoTime) {
		return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - nanoTime);
	}

	public static Instant nextRunAfter(Instant instant) {
		ZonedDateTime now = instant.atZone(ZoneOffset.UTC);
		ZonedDateTime candidate = now.toLocalDate().atTime(RUN_TIME).atZone(ZoneOffset.UTC);
		if (!candidate.toInstant().isAfter(instant)) {
			candidate = candidate.plusDays(1);
		}
		return candidate.toInstant();
	}

	void runSafely(Instant runInstant) {
		long startedAt = System.nanoTime();
		try {
			runOnce(runInstant);
		}
		catch (Throwable wouldCancelEveryLaterRun) {
			if (!running) {
				log.info("data retention run cut short by shutdown after {} ms", millisSince(startedAt));
				return;
			}
			log.error("data retention run failed after {} ms; will retry at the next daily run", millisSince(startedAt),
					wouldCancelEveryLaterRun);
			recordFailure(runInstant, millisSince(startedAt));
		}
	}

	private void recordFailure(Instant runInstant, long durationMillis) {
		try {
			runs.record(new RetentionRun(runInstant.plusMillis(durationMillis), durationMillis, true,
					settings.get().enabled(), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0));
		}
		catch (RuntimeException e) {
			log.warn("could not record that the data retention run failed", e);
		}
	}

	private void record(RetentionRun finished) {
		try {
			runs.record(finished);
		}
		catch (RuntimeException e) {
			log.warn("the data retention run finished, but its result could not be recorded", e);
		}
	}
}
