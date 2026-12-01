package dev.outpost.uptime;

import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Drives uptime monitors: a single-thread coordinator polls for due monitors
 * and fans probes out to virtual threads, one in-flight probe per monitor,
 * with a provisional re-arm before each probe so a failed result-recording
 * doesn't cause an immediate re-probe. A failed probe is retried once after a
 * short delay and only the retry's outcome is recorded, so a single dropped
 * connection or slow response doesn't count as downtime. Assumes a single
 * Outpost instance; a multi-replica deployment would need
 * {@code FOR UPDATE SKIP LOCKED} on the due query.
 */
@Component
public class UptimeScheduler implements SmartLifecycle {

	private record DueMonitor(long id, String url, int intervalSeconds, int timeoutSeconds) {
	}

	private static final Logger log = LoggerFactory.getLogger(UptimeScheduler.class);
	private final JdbcClient jdbc;
	private final UptimeProber prober;
	private final UptimeCheckService checkService;
	private final long tickMillis;
	private final long retryDelayMillis;

	// Recreated on each start(): stop() shuts these down for good.
	private ScheduledExecutorService coordinator;
	private ExecutorService probes;
	private final Set<Long> inFlight = ConcurrentHashMap.newKeySet();
	private volatile boolean running;

	public UptimeScheduler(JdbcClient jdbc, UptimeProber prober, UptimeCheckService checkService,
			@Value("${outpost.uptime.tick-millis:1000}") long tickMillis,
			@Value("${outpost.uptime.retry-delay-millis:2000}") long retryDelayMillis) {
		this.jdbc = jdbc;
		this.prober = prober;
		this.checkService = checkService;
		this.tickMillis = tickMillis;
		this.retryDelayMillis = retryDelayMillis;
	}

	@Override
	public synchronized void start() {
		if (running) {
			return;
		}
		running = true;
		// stop() can drop a queued probe before its id is cleared; a fresh start must not inherit stale ids.
		inFlight.clear();
		coordinator = Executors.newSingleThreadScheduledExecutor(runnable -> {
			Thread thread = new Thread(runnable, "uptime-coordinator");
			thread.setDaemon(true);
			return thread;
		});
		probes = Executors.newVirtualThreadPerTaskExecutor();
		coordinator.scheduleWithFixedDelay(this::tick, tickMillis, tickMillis, TimeUnit.MILLISECONDS);
	}

	@Override
	public synchronized void stop() {
		running = false;
		// Null-checked: Spring won't call stop() before start(), but a manual invocation could.
		if (coordinator != null) {
			coordinator.shutdownNow();
		}
		// Don't await in-flight probes; virtual threads linger at most one timeout (≤30s) past shutdown.
		if (probes != null) {
			probes.shutdownNow();
		}
	}

	@Override
	public boolean isRunning() {
		return running;
	}

	private void tick() {
		try {
			List<DueMonitor> due = jdbc.sql("""
					SELECT id, url, interval_seconds, timeout_seconds FROM uptime_monitor
					WHERE next_check_at <= now()
					""")
				.query((rs, i) -> new DueMonitor(rs.getLong("id"), rs.getString("url"), rs.getInt("interval_seconds"),
						rs.getInt("timeout_seconds")))
				.list();
			for (DueMonitor monitor : due) {
				// One in-flight probe per monitor; parallel across monitors.
				if (inFlight.add(monitor.id())) {
					try {
						// Claim before the outbound request — this provisional schedule survives if recordResult rolls back.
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
					}
					catch (RuntimeException e) {
						inFlight.remove(monitor.id());
						throw e;
					}
				}
			}
		}
		catch (RuntimeException e) {
			// A DB hiccup must not kill the coordinator.
			log.warn("uptime tick failed: {}", e.toString());
		}
	}

	private void check(DueMonitor monitor) {
		try {
			var result = probeWithRetry(monitor);
			checkService.recordResult(monitor.id(), monitor.intervalSeconds(), result);
		}
		catch (DataIntegrityViolationException e) {
			log.debug("monitor {} deleted mid-probe", monitor.id());
		}
		catch (RuntimeException e) {
			log.warn("uptime check for monitor {} failed: {}", monitor.id(), e.toString());
		}
		finally {
			inFlight.remove(monitor.id());
		}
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
			// Shutting down: keep the interrupt and record what we have.
			Thread.currentThread().interrupt();
			return first;
		}
		return prober.probe(monitor.url(), monitor.timeoutSeconds());
	}

}
