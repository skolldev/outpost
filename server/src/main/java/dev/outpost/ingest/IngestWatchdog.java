package dev.outpost.ingest;

import java.time.Duration;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

@Component
public class IngestWatchdog implements SmartLifecycle {

	public record Status(boolean stalled, Long stalledSeconds, int aliveWorkers, int workerCount) {
	}

	private static final Logger log = LoggerFactory.getLogger(IngestWatchdog.class);
	private static final long CHECK_SECONDS = 15;
	private static final Duration STALLED_AFTER = Duration.ofSeconds(60);

	private final IngestWorkers workers;
	private final IngestQueue queue;
	private final LongSupplier nanoTime;
	private ScheduledExecutorService checker;
	private volatile boolean running;
	private long progressSeen;
	private long progressAt;
	private boolean stalled;

	@Autowired
	public IngestWatchdog(IngestWorkers workers, IngestQueue queue) {
		this(workers, queue, System::nanoTime);
	}

	IngestWatchdog(IngestWorkers workers, IngestQueue queue, LongSupplier nanoTime) {
		this.workers = workers;
		this.queue = queue;
		this.nanoTime = nanoTime;
		this.progressAt = nanoTime.getAsLong();
	}

	@Override
	public synchronized void start() {
		if (running) {
			return;
		}
		running = true;
		checker = Executors.newSingleThreadScheduledExecutor(runnable -> {
			Thread thread = new Thread(runnable, "ingest-watchdog");
			thread.setDaemon(true);
			return thread;
		});
		checker.scheduleWithFixedDelay(this::check, CHECK_SECONDS, CHECK_SECONDS, TimeUnit.SECONDS);
	}

	synchronized void check() {
		long now = nanoTime.getAsLong();
		long progress = workers.progress();
		int outstanding = queue.outstanding();
		if (outstanding == 0 || progress != progressSeen) {
			if (stalled) {
				log.info("ingest is making progress again after {}s, {} envelopes outstanding", secondsSince(now),
						outstanding);
			}
			progressSeen = progress;
			progressAt = now;
			stalled = false;
			return;
		}
		if (!stalled && now - progressAt >= STALLED_AFTER.toNanos()) {
			stalled = true;
			log.error("ingest stalled: {} of {} workers alive, {} envelopes outstanding, nothing stored for {}s",
					workers.aliveWorkers(), workers.workerCount(), outstanding, secondsSince(now));
		}
	}

	public synchronized Status status() {
		return new Status(stalled, stalled ? secondsSince(nanoTime.getAsLong()) : null, workers.aliveWorkers(),
				workers.workerCount());
	}

	private long secondsSince(long now) {
		return TimeUnit.NANOSECONDS.toSeconds(now - progressAt);
	}

	@Override
	public synchronized void stop() {
		running = false;
		if (checker != null) {
			checker.shutdownNow();
		}
	}

	@Override
	public boolean isRunning() {
		return running;
	}
}
