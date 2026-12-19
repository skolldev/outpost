package dev.outpost.logging;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;

class LogThrottleTest {

	private final AtomicLong now = new AtomicLong();

	private final LogThrottle throttle = new LogThrottle(Duration.ofSeconds(60), now::get);

	@Test
	void allowsOneLineAnIntervalAndCountsTheRest() {
		assertThat(throttle.suppressedSinceLastLine("a")).hasValue(0);
		assertThat(throttle.suppressedSinceLastLine("a")).isEmpty();
		now.addAndGet(Duration.ofSeconds(60).toNanos() - 1);
		assertThat(throttle.suppressedSinceLastLine("a")).isEmpty();
		now.incrementAndGet();

		assertThat(throttle.suppressedSinceLastLine("a")).hasValue(2);
	}

	@Test
	void keysDoNotSilenceEachOther() {
		throttle.suppressedSinceLastLine("a");

		assertThat(throttle.suppressedSinceLastLine("b")).hasValue(0);
	}

	@Test
	void forgetsTheOldestKeyInsteadOfGrowing() {
		throttle.suppressedSinceLastLine("oldest");
		for (int i = 0; i < 1000; i++) {
			throttle.suppressedSinceLastLine(i);
		}

		assertThat(throttle.suppressedSinceLastLine("oldest")).hasValue(0);
		assertThat(throttle.suppressedSinceLastLine(999)).isEmpty();
	}
}
