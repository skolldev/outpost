package dev.outpost.support;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import org.junit.jupiter.api.Test;

class IngestDrainTest {

	@Test
	void drainWaitRejectsInFlightWorkEvenWhenTheBufferIsEmpty() {
		assertThatThrownBy(() -> IngestDrain.awaitIdle(() -> 1, Duration.ZERO))
			.isInstanceOf(AssertionError.class)
			.hasMessageContaining("1 item still queued or in flight");
	}

	@Test
	void drainWaitReturnsWhenNothingIsOutstanding() throws InterruptedException {
		IngestDrain.awaitIdle(() -> 0, Duration.ZERO);
	}

}
