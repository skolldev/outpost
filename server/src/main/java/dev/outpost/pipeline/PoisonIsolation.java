package dev.outpost.pipeline;

import java.util.List;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import org.slf4j.Logger;

final class PoisonIsolation {

	private PoisonIsolation() {
	}

	static <T> void run(Logger log, List<T> batch, Consumer<List<T>> attempt,
			BiConsumer<T, RuntimeException> onPoison) {
		try {
			attempt.accept(batch);
		}
		catch (RuntimeException e) {
			if (batch.size() == 1) {
				onPoison.accept(batch.getFirst(), e);
				return;
			}
			log.warn("batch of {} failed ({}), retrying individually", batch.size(), e.toString());
			for (T item : batch) {
				run(log, List.of(item), attempt, onPoison);
			}
		}
	}
}
