package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

class BatchLimitsTest {

	private static final long MIB = 1024 * 1024;

	@Test
	void allWorkersTogetherHoldASixteenthOfTheHeap() {
		assertThat(BatchLimits.forHeap(5000, 128 * MIB, 2)).isEqualTo(new BatchLimits(5000, 4 * MIB));
		assertThat(BatchLimits.forHeap(5000, 128 * MIB, 4)).isEqualTo(new BatchLimits(5000, 2 * MIB));
		assertThat(BatchLimits.forHeap(5000, 1024 * MIB, 2)).isEqualTo(new BatchLimits(5000, 32 * MIB));
	}

	@Test
	void anIngestWithoutWorkersStillHasALimit() {
		assertThat(BatchLimits.forHeap(5000, 128 * MIB, 0).maxHeldBytes()).isEqualTo(8 * MIB);
	}

	@Test
	void theConfiguredLimitFollowsTheHeapOfTheRunningJvm() {
		assertThat(new BatchLimitsConfiguration().batchLimits(700, 2))
			.isEqualTo(BatchLimits.forHeap(700, Runtime.getRuntime().maxMemory(), 2));
	}

	@Test
	void rejectsABatchBelowOneRow() {
		assertThatThrownBy(() -> new BatchLimits(0, 1)).isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("outpost.ingest.max-batch-rows");
	}

}
