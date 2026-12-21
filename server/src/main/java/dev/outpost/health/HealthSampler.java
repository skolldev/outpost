package dev.outpost.health;

import dev.outpost.ingest.ClientReportCounters;
import dev.outpost.ingest.IngestMetrics;
import dev.outpost.logging.LogThrottle;
import dev.outpost.uptime.UptimeScheduler;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

@Component
public class HealthSampler implements SmartLifecycle {

	private static final Logger log = LoggerFactory.getLogger(HealthSampler.class);
	static final Duration WINDOW = Duration.ofMinutes(60);
	private static final Duration INTERVAL = Duration.ofMinutes(1);

	private final IngestMetrics metrics;
	private final UptimeScheduler uptime;
	private final ClientReportCounters clientReports;
	private final CounterWindow<HealthTotals> window = new CounterWindow<>(WINDOW, HealthTotals::minus);
	private final Instant startedAt;
	private final LogThrottle failures = new LogThrottle(Duration.ofMinutes(10));
	private ScheduledExecutorService sampler;
	private volatile boolean running;

	public HealthSampler(IngestMetrics metrics, UptimeScheduler uptime, ClientReportCounters clientReports) {
		this.metrics = metrics;
		this.uptime = uptime;
		this.clientReports = clientReports;
		this.startedAt = Instant.now();
		window.sample(startedAt, totals());
	}

	Instant startedAt() {
		return startedAt;
	}

	CounterWindow.Windowed<HealthTotals> recent(Instant now) {
		return window.since(now, totals());
	}

	private HealthTotals totals() {
		return new HealthTotals(metrics.totals(), uptime.failedTicksSinceStart(), clientReports.snapshot());
	}

	private void sample() {
		try {
			window.sample(Instant.now(), totals());
		}
		catch (RuntimeException e) {
			failures.suppressedSinceLastLine("sample")
				.ifPresent(suppressed -> log.warn("system health sample failed ({} similar lines suppressed)",
						suppressed, e));
		}
	}

	@Override
	public synchronized void start() {
		if (running) {
			return;
		}
		running = true;
		sampler = Executors.newSingleThreadScheduledExecutor(runnable -> {
			Thread thread = new Thread(runnable, "system-health-sampler");
			thread.setDaemon(true);
			return thread;
		});
		sampler.scheduleAtFixedRate(this::sample, INTERVAL.toMillis(), INTERVAL.toMillis(), TimeUnit.MILLISECONDS);
	}

	@Override
	public synchronized void stop() {
		running = false;
		if (sampler != null) {
			sampler.shutdownNow();
		}
	}

	@Override
	public boolean isRunning() {
		return running;
	}
}
