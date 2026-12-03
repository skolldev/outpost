package dev.outpost.pipeline;

import java.util.function.IntConsumer;

public final class RowBudget {

	private final int maxRows;

	private final IntConsumer flush;

	private int rows;

	public RowBudget(int maxRows, IntConsumer flush) {
		this.maxRows = requireValid(maxRows);
		this.flush = flush;
	}

	public static int requireValid(int maxRows) {
		if (maxRows < 1) {
			throw new IllegalArgumentException("outpost.ingest.max-batch-rows must be at least 1");
		}
		return maxRows;
	}

	public void flush() {
		if (rows == 0) {
			return;
		}
		int flushed = rows;
		rows = 0;
		flush.accept(flushed);
	}

	int maxRows() {
		return maxRows;
	}

	int rows() {
		return rows;
	}

	int capacity() {
		return maxRows - rows;
	}

	void take(int count) {
		rows += count;
		if (rows >= maxRows) {
			flush();
		}
	}

}
