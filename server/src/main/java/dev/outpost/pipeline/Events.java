package dev.outpost.pipeline;

import dev.outpost.ingest.IngestItem;
import dev.outpost.ingest.IngestMetrics;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Component;

@Component
public class Events {

	private final ErrorPipeline pipeline;

	private final EventStore store;

	private final IngestMetrics metrics;

	public Events(ErrorPipeline pipeline, EventStore store, IngestMetrics metrics) {
		this.pipeline = pipeline;
		this.store = store;
		this.metrics = metrics;
	}

	public Pending pending(BatchBudget budget) {
		return new Pending(budget);
	}

	public final class Pending {

		private final BatchBudget budget;

		private List<ProcessedEvent> events = new ArrayList<>();

		private Pending(BatchBudget budget) {
			this.budget = budget;
		}

		public void add(IngestItem.ErrorEvent item) {
			Processing processing = new Processing(metrics, IngestMetrics.Signal.ERROR, item);
			processing.run(() -> pipeline.process(item), this::hold);
			processing.finish();
		}

		public void store() {
			List<ProcessedEvent> held = events;
			events = new ArrayList<>();
			TimedStore.store(metrics, IngestMetrics.Signal.ERROR, held, store::store);
		}

		private void hold(ProcessedEvent event) {
			events.add(event);
			budget.take(1, event.heapBytes());
		}

	}

}
