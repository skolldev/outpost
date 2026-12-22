package dev.outpost.pipeline;

import dev.outpost.ingest.IngestItem;
import dev.outpost.ingest.IngestMetrics;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Component;

@Component
public class Transactions {

	private final TransactionPipeline pipeline;

	private final StreamedSpanPipeline spanPipeline;

	private final TransactionStore store;

	private final IngestMetrics metrics;

	public Transactions(TransactionPipeline pipeline, StreamedSpanPipeline spanPipeline, TransactionStore store,
			IngestMetrics metrics) {
		this.pipeline = pipeline;
		this.spanPipeline = spanPipeline;
		this.store = store;
		this.metrics = metrics;
	}

	public Pending pending(BatchBudget budget) {
		return new Pending(budget);
	}

	public final class Pending {

		private final BatchBudget budget;

		private List<ProcessedTransaction> transactions = new ArrayList<>();

		private List<ProcessedSpan> spans = new ArrayList<>();

		private Pending(BatchBudget budget) {
			this.budget = budget;
		}

		public void add(IngestItem.TransactionEvent item) {
			Processing processing = new Processing(metrics, IngestMetrics.Signal.TRANSACTION, item);
			processing.run(() -> pipeline.process(item), this::holdTransaction);
			processing.finish();
		}

		public void add(IngestItem.SpanBatch item) {
			Processing processing = new Processing(metrics, IngestMetrics.Signal.SPAN, item);
			processing.inSlices(item, budget, spanPipeline::process, streamed -> {
				streamed.segments().forEach(this::holdTransaction);
				streamed.spans().forEach(this::holdSpan);
			});
			processing.finish();
		}

		public void store() {
			List<ProcessedTransaction> heldTransactions = transactions;
			List<ProcessedSpan> heldSpans = spans;
			transactions = new ArrayList<>();
			spans = new ArrayList<>();
			TimedStore.store(metrics, IngestMetrics.Signal.TRANSACTION, heldTransactions, store::store);
			TimedStore.store(metrics, IngestMetrics.Signal.SPAN, heldSpans, store::storeSpans);
		}

		private void holdTransaction(ProcessedTransaction transaction) {
			int cost = 1 + transaction.spans().size();
			if (cost > budget.capacity()) {
				budget.flush();
			}
			if (cost <= budget.maxRows()) {
				transactions.add(transaction);
				budget.take(cost, transaction.heapBytes());
				return;
			}
			List<ProcessedSpan> children = transaction.spans();
			int headSpans = budget.maxRows() - 1;
			ProcessedTransaction head = transaction.withSpans(List.copyOf(children.subList(0, headSpans)));
			transactions.add(head);
			budget.take(budget.maxRows(), head.heapBytes());
			for (ProcessedSpan span : children.subList(headSpans, children.size())) {
				holdSpan(span);
			}
		}

		private void holdSpan(ProcessedSpan span) {
			spans.add(span);
			budget.take(1, span.heapBytes());
		}

	}

}
