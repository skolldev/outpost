package dev.outpost.uptime;

import dev.outpost.logging.LogThrottle;
import java.sql.SQLException;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
public class UptimeScheduler implements SmartLifecycle {

	private record DueMonitor(long id, String url, int intervalSeconds, int timeoutSeconds, long lateSeconds) {
	}

	private static final Logger log = LoggerFactory.getLogger(UptimeScheduler.class);
	private static final String FOREIGN_KEY_VIOLATION = "23503";
	private static final long BEHIND_SECONDS = 30;
	private static final Duration RECORDING_GRACE = Duration.ofSeconds(2);

	private final JdbcClient jdbc;
	private final UptimeProber prober;
	private final UptimeCheckService checkService;
	private final boolean enabled;
	private final long tickMillis;
	private final long retryDelayMillis;

	private ScheduledExecutorService coordinator;
	private ExecutorService probes;
	private final ReentrantReadWriteLock recording = new ReentrantReadWriteLock();
	private final InFlightChecks inFlight = new InFlightChecks(System::nanoTime);
	private final LogThrottle behindLines = new LogThrottle(Duration.ofMinutes(1));
	private long startedAt;
	private int failedTicks;
	private final AtomicLong failedTicksSinceStart = new AtomicLong();
	private long firstFailedTickAt;
	private volatile boolean running;

	public UptimeScheduler(JdbcClient jdbc, UptimeProber prober, UptimeCheckService checkService,
			@Value("${outpost.uptime.enabled:true}") boolean enabled,
			@Value("${outpost.uptime.tick-millis:1000}") long tickMillis,
			@Value("${outpost.uptime.retry-delay-millis:2000}") long retryDelayMillis) {
		this.jdbc = jdbc;
		this.prober = prober;
		this.checkService = checkService;
		this.enabled = enabled;
		this.tickMillis = tickMillis;
		this.retryDelayMillis = retryDelayMillis;
	}

	@Override
	public synchronized void start() {
		if (running) {
			return;
		}
		running = true;
		inFlight.clear();
		startedAt = System.nanoTime();
		coordinator = Executors.newSingleThreadScheduledExecutor(runnable -> {
			Thread thread = new Thread(runnable, "uptime-coordinator");
			thread.setDaemon(true);
			return thread;
		});
		probes = Executors.newVirtualThreadPerTaskExecutor();
		coordinator.scheduleWithFixedDelay(this::tick, tickMillis, tickMillis, TimeUnit.MILLISECONDS);
		log.info("uptime scheduler started: looks for due monitors every {} ms", tickMillis);
	}

	@Override
	public synchronized void stop() {
		running = false;
		if (coordinator != null) {
			coordinator.shutdownNow();
		}
		if (probes != null) {
			awaitRecordingChecks();
			probes.shutdownNow();
		}
	}

	private void awaitRecordingChecks() {
		try {
			if (recording.writeLock().tryLock(RECORDING_GRACE.toNanos(), TimeUnit.NANOSECONDS)) {
				recording.writeLock().unlock();
			}
			else {
				log.warn("uptime checks still being recorded after {} s are cut off by the stop",
						RECORDING_GRACE.toSeconds());
			}
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
		}
	}

	public boolean enabled() {
		return enabled;
	}

	public long failedTicksSinceStart() {
		return failedTicksSinceStart.get();
	}

	@Override
	public boolean isAutoStartup() {
		return enabled;
	}

	@Override
	public boolean isRunning() {
		return running;
	}

	private void tick() {
		long tickStartedAt = System.nanoTime();
		int started = 0;
		long oldestLateSeconds = 0;
		try {
			List<DueMonitor> due = jdbc.sql("""
					SELECT id, url, interval_seconds, timeout_seconds,
						extract(epoch FROM now() - next_check_at)::bigint AS late_seconds
					FROM uptime_monitor
					WHERE next_check_at <= now()
					""")
				.query((rs, i) -> new DueMonitor(rs.getLong("id"), rs.getString("url"), rs.getInt("interval_seconds"),
						rs.getInt("timeout_seconds"), rs.getLong("late_seconds")))
				.list();
			for (DueMonitor monitor : due) {
				if (inFlight.add(monitor.id())) {
					try {
						int claimed = jdbc.sql("""
								UPDATE uptime_monitor
								SET next_check_at = now() + make_interval(secs => ?)
								WHERE id = ? AND next_check_at <= now()
								""")
							.param(monitor.intervalSeconds())
							.param(monitor.id())
							.update();
						if (claimed == 0) {
							inFlight.remove(monitor.id());
							continue;
						}
						probes.submit(() -> check(monitor));
						started++;
						oldestLateSeconds = Math.max(oldestLateSeconds, monitor.lateSeconds());
					}
					catch (RuntimeException e) {
						inFlight.remove(monitor.id());
						throw e;
					}
				}
				else {
					inFlight.secondsWhenFirstFoundStuck(monitor.id())
						.ifPresent(seconds -> log.warn("uptime check for monitor {} still in flight after {} s; "
								+ "the monitor is not checked again until it ends", monitor.id(), seconds));
				}
			}
			logTick(due.size(), started, oldestLateSeconds, tickStartedAt);
		}
		catch (Throwable wouldCancelEveryLaterTick) {
			logFailedTick(wouldCancelEveryLaterTick);
		}
	}

	private void logTick(int due, int started, long oldestLateSeconds, long tickStartedAt) {
		if (failedTicks > 0) {
			log.info("uptime ticks recovered after {} failures over {} s", failedTicks, secondsSince(firstFailedTickAt));
			failedTicks = 0;
		}
		long tookMillis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - tickStartedAt);
		long lateSinceStart = Math.min(oldestLateSeconds, secondsSince(startedAt));
		if (lateSinceStart > BEHIND_SECONDS) {
			behindLines.suppressedSinceLastLine("behind")
				.ifPresent(suppressed -> log.warn(
						"uptime checks are behind: oldest was {} s late, {} due, tick took {} ms ({} more suppressed)",
						lateSinceStart, due, tookMillis, suppressed));
		}
		if (started > 0) {
			log.debug("uptime tick: {} due, {} started, {} in flight, {} ms", due, started, inFlight.size(),
					tookMillis);
		}
	}

	private void logFailedTick(Throwable failure) {
		if (!running) {
			return;
		}
		failedTicksSinceStart.incrementAndGet();
		if (failedTicks++ == 0) {
			firstFailedTickAt = System.nanoTime();
			log.error("uptime tick failed; staying silent until ticks recover", failure);
		}
	}

	private static long secondsSince(long nanoTime) {
		return TimeUnit.NANOSECONDS.toSeconds(System.nanoTime() - nanoTime);
	}

	private void check(DueMonitor monitor) {
		try {
			var result = probeWithRetry(monitor);
			recordUnlessStopping(monitor, result);
		}
		catch (RuntimeException e) {
			logLostCheck(monitor.id(), NestedExceptionUtils.getMostSpecificCause(e));
		}
		finally {
			inFlight.remove(monitor.id());
		}
	}

	private void recordUnlessStopping(DueMonitor monitor, UptimeProber.ProbeResult result) {
		recording.readLock().lock();
		try {
			if (running) {
				checkService.recordResult(monitor.id(), monitor.intervalSeconds(), result);
			}
		}
		finally {
			recording.readLock().unlock();
		}
	}

	private static void logLostCheck(long monitorId, Throwable cause) {
		String sqlState = cause instanceof SQLException sqlException ? sqlException.getSQLState() : null;
		if (FOREIGN_KEY_VIOLATION.equals(sqlState)) {
			log.debug("monitor {} deleted mid-probe", monitorId);
			return;
		}
		log.error("uptime check for monitor {} was not recorded: {}, SQLState {}", monitorId,
				cause.getClass().getName(), sqlState);
	}

	private UptimeProber.ProbeResult probeWithRetry(DueMonitor monitor) {
		var first = prober.probe(monitor.url(), monitor.timeoutSeconds());
		if (first.success()) {
			return first;
		}
		try {
			Thread.sleep(retryDelayMillis);
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			return first;
		}
		return prober.probe(monitor.url(), monitor.timeoutSeconds());
	}

}
