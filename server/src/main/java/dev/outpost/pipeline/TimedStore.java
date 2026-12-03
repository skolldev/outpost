package dev.outpost.pipeline;

import dev.outpost.ingest.IngestMetrics;
import java.util.List;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

final class TimedStore {

	private static final Logger log = LoggerFactory.getLogger(TimedStore.class);

	private TimedStore() {
	}

	static <T> void store(IngestMetrics metrics, IngestMetrics.Signal signal, List<T> batch, Consumer<List<T>> store) {
		if (batch.isEmpty()) {
			return;
		}
		long startedAt = System.nanoTime();
		try {
			store.accept(batch);
			metrics.stored(signal, System.nanoTime() - startedAt);
		}
		catch (RuntimeException e) {
			metrics.dropped(IngestMetrics.DropStage.STORE, batch.size());
			log.warn("dropping {} {} item(s) after store failure: {}", batch.size(), signal, e.toString());
		}
	}

}
