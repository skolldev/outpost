package dev.outpost.pipeline;

import java.util.function.IntConsumer;

public final class BatchBudget {

	private final BatchLimits limits;

	private final IntConsumer flush;

	private int rows;

	private long heldBytes;

	public BatchBudget(BatchLimits limits, IntConsumer flush) {
		this.limits = limits;
		this.flush = flush;
	}

	public void flush() {
		if (rows == 0) {
			return;
		}
		int flushed = rows;
		rows = 0;
		heldBytes = 0;
		flush.accept(flushed);
	}

	int maxRows() {
		return limits.maxRows();
	}

	int rows() {
		return rows;
	}

	int capacity() {
		return limits.maxRows() - rows;
	}

	void take(int count, long bytes) {
		rows += count;
		heldBytes += bytes;
		if (rows >= limits.maxRows() || heldBytes >= limits.maxHeldBytes()) {
			flush();
		}
	}

}
