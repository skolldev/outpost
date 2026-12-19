package dev.outpost.uptime;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;

class InFlightChecksTest {

	private static final long MONITOR = 7;

	private final AtomicLong now = new AtomicLong();

	private final InFlightChecks checks = new InFlightChecks(now::get);

	@Test
	void aMonitorIsCheckedOnceAtATime() {
		assertThat(checks.add(MONITOR)).isTrue();
		assertThat(checks.add(MONITOR)).isFalse();
		assertThat(checks.size()).isEqualTo(1);

		checks.remove(MONITOR);

		assertThat(checks.add(MONITOR)).isTrue();
	}

	@Test
	void aCheckIsReportedStuckOnceAfterNinetySeconds() {
		checks.add(MONITOR);
		now.set(TimeUnit.SECONDS.toNanos(90) - 1);
		assertThat(checks.secondsWhenFirstFoundStuck(MONITOR)).isEmpty();

		now.incrementAndGet();

		assertThat(checks.secondsWhenFirstFoundStuck(MONITOR)).hasValue(90);
		assertThat(checks.secondsWhenFirstFoundStuck(MONITOR)).isEmpty();
	}

	@Test
	void theNextCheckOfAMonitorCanBeReportedAgain() {
		checks.add(MONITOR);
		now.addAndGet(TimeUnit.SECONDS.toNanos(100));
		checks.secondsWhenFirstFoundStuck(MONITOR);
		checks.remove(MONITOR);
		checks.add(MONITOR);
		assertThat(checks.secondsWhenFirstFoundStuck(MONITOR)).isEmpty();

		now.addAndGet(TimeUnit.SECONDS.toNanos(100));

		assertThat(checks.secondsWhenFirstFoundStuck(MONITOR)).hasValue(100);
	}

	@Test
	void aFinishedCheckIsNotStuck() {
		assertThat(checks.secondsWhenFirstFoundStuck(MONITOR)).isEmpty();
	}
}
