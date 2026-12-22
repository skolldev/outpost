package dev.outpost.pipeline;

public record BatchLimits(int maxRows, long maxHeldBytes) {

	private static final int HEAP_SHARE_FOR_HELD_TELEMETRY = 16;

	public BatchLimits {
		if (maxRows < 1) {
			throw new IllegalArgumentException("outpost.ingest.max-batch-rows must be at least 1");
		}
	}

	static BatchLimits forHeap(int maxRows, long maxHeapBytes, int workers) {
		return new BatchLimits(maxRows, maxHeapBytes / HEAP_SHARE_FOR_HELD_TELEMETRY / Math.max(1, workers));
	}

}
