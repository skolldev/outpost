package dev.outpost.ingest;

import dev.outpost.pipeline.ProcessedEvent;
import dev.outpost.pipeline.ProcessedLog;
import dev.outpost.pipeline.ProcessedSpan;
import dev.outpost.pipeline.ProcessedTransaction;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

final class StoreBatch {

	record Flush(List<ProcessedEvent> events, List<ProcessedLog> logs, List<ProcessedTransaction> transactions,
			List<ProcessedSpan> spans) {

		int rows() {
			int rows = events.size() + logs.size() + spans.size();
			for (ProcessedTransaction transaction : transactions) {
				rows += rowsOf(transaction);
			}
			return rows;
		}
	}

	private final int maxRows;

	private final Consumer<Flush> sink;

	private Flush pending;

	private int rows;

	StoreBatch(int maxRows, Consumer<Flush> sink) {
		this.maxRows = requireValidBudget(maxRows);
		this.sink = sink;
		this.pending = empty();
	}

	static int requireValidBudget(int maxRows) {
		if (maxRows < 1) {
			throw new IllegalArgumentException("outpost.ingest.max-batch-rows must be at least 1");
		}
		return maxRows;
	}

	void add(ProcessedEvent event) {
		pending.events().add(event);
		added(1);
	}

	void add(ProcessedLog log) {
		pending.logs().add(log);
		added(1);
	}

	void add(ProcessedSpan span) {
		pending.spans().add(span);
		added(1);
	}

	void add(ProcessedTransaction transaction) {
		int cost = rowsOf(transaction);
		if (cost > maxRows - rows) {
			flush();
		}
		if (cost <= maxRows) {
			pending.transactions().add(transaction);
			added(cost);
			return;
		}
		List<ProcessedSpan> spans = transaction.spans();
		int headSpans = maxRows - 1;
		pending.transactions().add(transaction.withSpans(List.copyOf(spans.subList(0, headSpans))));
		added(maxRows);
		for (ProcessedSpan span : spans.subList(headSpans, spans.size())) {
			add(span);
		}
	}

	void flush() {
		if (rows == 0) {
			return;
		}
		Flush full = pending;
		pending = empty();
		rows = 0;
		sink.accept(full);
	}

	int rows() {
		return rows;
	}

	int capacity() {
		return maxRows - rows;
	}

	private void added(int count) {
		rows += count;
		if (rows >= maxRows) {
			flush();
		}
	}

	private static int rowsOf(ProcessedTransaction transaction) {
		return 1 + transaction.spans().size();
	}

	private static Flush empty() {
		return new Flush(new ArrayList<>(), new ArrayList<>(), new ArrayList<>(), new ArrayList<>());
	}

}
