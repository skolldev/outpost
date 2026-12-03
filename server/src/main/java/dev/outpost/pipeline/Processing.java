package dev.outpost.pipeline;

import dev.outpost.ingest.IngestItem;
import dev.outpost.ingest.IngestMetrics;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

final class Processing {

	private static final Logger log = LoggerFactory.getLogger(Processing.class);

	private final IngestMetrics metrics;

	private final IngestMetrics.Signal signal;

	private final IngestItem item;

	private long nanos;

	private RuntimeException failure;

	Processing(IngestMetrics metrics, IngestMetrics.Signal signal, IngestItem item) {
		this.metrics = metrics;
		this.signal = signal;
		this.item = item;
	}

	<T> void run(Supplier<T> pipeline, Consumer<T> sink) {
		T processed;
		long startedAt = System.nanoTime();
		try {
			processed = pipeline.get();
		}
		catch (RuntimeException e) {
			failure = e;
			return;
		}
		finally {
			nanos += System.nanoTime() - startedAt;
		}
		sink.accept(processed);
	}

	<S extends IngestItem.ItemArray<S>, T> void inSlices(S array, RowBudget budget, Function<S, T> pipeline,
			Consumer<T> sink) {
		int count = array.itemCount();
		if (count <= budget.capacity()) {
			run(() -> pipeline.apply(array), sink);
			return;
		}
		for (int from = 0; from < count && failure == null;) {
			int to = Math.min(count, from + budget.capacity());
			S slice = array.slice(from, to);
			run(() -> pipeline.apply(slice), sink);
			from = to;
		}
	}

	void finish() {
		if (failure != null) {
			metrics.dropped(IngestMetrics.DropStage.PIPELINE);
			log.warn("dropping unprocessable item for project {}: {}", item.projectId(), failure.toString());
		}
		else {
			metrics.processed(signal, nanos);
		}
	}

}
