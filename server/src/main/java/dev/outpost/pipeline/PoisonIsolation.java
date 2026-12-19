package dev.outpost.pipeline;

import dev.outpost.ingest.IngestMetrics;
import dev.outpost.logging.LogThrottle;
import java.time.Duration;
import java.util.List;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.ToLongFunction;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.event.Level;

final class PoisonIsolation {

	private static final Logger log = LoggerFactory.getLogger(PoisonIsolation.class);

	private static final LogThrottle THROTTLE = new LogThrottle(Duration.ofMinutes(1));

	private record Line(IngestMetrics.Signal signal, Level level) {
	}

	private PoisonIsolation() {
	}

	static <T> void run(IngestMetrics.Signal signal, List<T> batch, ToLongFunction<T> projectId,
			Consumer<List<T>> attempt, BiConsumer<T, RuntimeException> onPoison) {
		run(THROTTLE, signal, batch, projectId, attempt, onPoison);
	}

	static <T> void run(LogThrottle throttle, IngestMetrics.Signal signal, List<T> batch, ToLongFunction<T> projectId,
			Consumer<List<T>> attempt, BiConsumer<T, RuntimeException> onPoison) {
		RuntimeException batchFailure;
		try {
			attempt.accept(batch);
			return;
		}
		catch (RuntimeException e) {
			batchFailure = e;
		}
		if (batch.size() == 1) {
			onPoison.accept(batch.getFirst(), batchFailure);
			report(throttle, signal, 1, 1, projectId.applyAsLong(batch.getFirst()), batchFailure);
			return;
		}
		int dropped = 0;
		T firstDropped = batch.getFirst();
		RuntimeException firstFailure = batchFailure;
		for (T item : batch) {
			try {
				attempt.accept(List.of(item));
			}
			catch (RuntimeException e) {
				onPoison.accept(item, e);
				if (dropped == 0) {
					firstDropped = item;
					firstFailure = e;
				}
				dropped++;
			}
		}
		report(throttle, signal, dropped, batch.size(), projectId.applyAsLong(firstDropped), firstFailure);
	}

	private static void report(LogThrottle throttle, IngestMetrics.Signal signal, int dropped, int size,
			long projectId, RuntimeException failure) {
		Level level = size > 1 && dropped == size ? Level.ERROR : Level.WARN;
		throttle.suppressedSinceLastLine(new Line(signal, level))
			.ifPresent(suppressed -> log.atLevel(level)
				.log("a batch of {} {} rows failed and was retried row by row: {} dropped, first failure in project {}: {} ({} similar lines suppressed)",
						size, signal.tag(), dropped, projectId, PayloadSafeFailure.describe(failure), suppressed));
	}
}
