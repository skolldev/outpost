package dev.outpost.pipeline;

import dev.outpost.ingest.IngestItem;
import dev.outpost.ingest.IngestMetrics;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Component;

@Component
public class Logs {

	private final LogPipeline pipeline;

	private final LogStore store;

	private final IngestMetrics metrics;

	public Logs(LogPipeline pipeline, LogStore store, IngestMetrics metrics) {
		this.pipeline = pipeline;
		this.store = store;
		this.metrics = metrics;
	}

	public Pending pending(BatchBudget budget) {
		return new Pending(budget);
	}

	public final class Pending {

		private final BatchBudget budget;

		private List<ProcessedLog> logs = new ArrayList<>();

		private Pending(BatchBudget budget) {
			this.budget = budget;
		}

		public void add(IngestItem.LogBatch item) {
			Processing processing = new Processing(metrics, IngestMetrics.Signal.LOG, item);
			processing.inSlices(item, budget, pipeline::process, records -> records.forEach(this::hold));
			processing.finish();
		}

		public void store() {
			List<ProcessedLog> held = logs;
			logs = new ArrayList<>();
			TimedStore.store(metrics, IngestMetrics.Signal.LOG, held, store::store);
		}

		private void hold(ProcessedLog record) {
			logs.add(record);
			budget.take(1, record.heapBytes());
		}

	}

}
