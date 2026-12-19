package dev.outpost.pipeline;

import dev.outpost.ingest.IngestMetrics;
import dev.outpost.logging.LogThrottle;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

final class TimedStore {

	private static final Logger log = LoggerFactory.getLogger(TimedStore.class);

	private static final long SLOW_MILLIS = 5_000;

	private static final LogThrottle SLOW = new LogThrottle(Duration.ofMinutes(1));

	private static final LogThrottle FAILED = new LogThrottle(Duration.ofMinutes(1));

	private TimedStore() {
	}

	static <T> void store(IngestMetrics metrics, IngestMetrics.Signal signal, List<T> batch, Consumer<List<T>> store) {
		if (batch.isEmpty()) {
			return;
		}
		long startedAt = System.nanoTime();
		try {
			store.accept(batch);
			long nanos = System.nanoTime() - startedAt;
			metrics.stored(signal, nanos);
			reportDuration(signal, batch.size(), TimeUnit.NANOSECONDS.toMillis(nanos));
		}
		catch (RuntimeException e) {
			metrics.dropped(IngestMetrics.DropStage.STORE, batch.size());
			FAILED.suppressedSinceLastLine(signal)
				.ifPresent(suppressed -> log.error(
						"dropped a flush of {} {} rows that could not be stored: {} ({} similar lines suppressed)",
						batch.size(), signal.tag(), PayloadSafeFailure.describe(e), suppressed));
		}
	}

	private static void reportDuration(IngestMetrics.Signal signal, int rows, long millis) {
		if (millis < SLOW_MILLIS) {
			log.debug("a flush of {} {} rows took {} ms", rows, signal.tag(), millis);
			return;
		}
		SLOW.suppressedSinceLastLine(signal)
			.ifPresent(suppressed -> log.warn("slow store: {} {} rows took {} ms ({} similar lines suppressed)", rows,
					signal.tag(), millis, suppressed));
	}

}
