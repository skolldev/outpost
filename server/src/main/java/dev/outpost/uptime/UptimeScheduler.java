package dev.outpost.uptime;

import java.sql.SQLException;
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
import org.springframework.core.NestedExceptionUtils;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
public class UptimeScheduler implements SmartLifecycle {

	private record DueMonitor(long id, String url, int intervalSeconds, int timeoutSeconds) {
	}

	private static final Logger log = LoggerFactory.getLogger(UptimeScheduler.class);
	private static final String FOREIGN_KEY_VIOLATION = "23503";

	private final JdbcClient jdbc;
	private final UptimeProber prober;
	private final UptimeCheckService checkService;
	private final boolean enabled;
	private final long tickMillis;
	private final long retryDelayMillis;

	private ScheduledExecutorService coordinator;
	private ExecutorService probes;
	private final Set<Long> inFlight = ConcurrentHashMap.newKeySet();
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
		if (coordinator != null) {
			coordinator.shutdownNow();
		}
		if (probes != null) {
			probes.shutdownNow();
		}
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
		try {
			List<DueMonitor> due = jdbc.sql("""
					SELECT id, url, interval_seconds, timeout_seconds FROM uptime_monitor
					WHERE next_check_at <= now()
					""")
				.query((rs, i) -> new DueMonitor(rs.getLong("id"), rs.getString("url"), rs.getInt("interval_seconds"),
						rs.getInt("timeout_seconds")))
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
					}
					catch (RuntimeException e) {
						inFlight.remove(monitor.id());
						throw e;
					}
				}
			}
		}
		catch (RuntimeException e) {
			log.warn("uptime tick failed: {}", e.toString());
		}
	}

	private void check(DueMonitor monitor) {
		try {
			var result = probeWithRetry(monitor);
			checkService.recordResult(monitor.id(), monitor.intervalSeconds(), result);
		}
		catch (RuntimeException e) {
			logLostCheck(monitor.id(), NestedExceptionUtils.getMostSpecificCause(e));
		}
		finally {
			inFlight.remove(monitor.id());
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
