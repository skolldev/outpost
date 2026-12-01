package dev.outpost.uptime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

import org.junit.jupiter.api.Test;

class UptimeSchedulerTest {

	private UptimeScheduler scheduler() {
		return new UptimeScheduler(null, null, null, 3_600_000L, 0L);
	}

	@Test
	void stopBeforeStartDoesNotThrow() {
		UptimeScheduler scheduler = scheduler();
		assertThatCode(scheduler::stop).doesNotThrowAnyException();
		assertThat(scheduler.isRunning()).isFalse();
	}

	@Test
	void survivesLifecycleRestart() {
		UptimeScheduler scheduler = scheduler();
		scheduler.start();
		scheduler.stop();
		scheduler.start();
		scheduler.stop();
		assertThat(scheduler.isRunning()).isFalse();
	}

	@Test
	void repeatedStartIsIdempotent() {
		UptimeScheduler scheduler = scheduler();
		scheduler.start();
		scheduler.start();
		assertThat(scheduler.isRunning()).isTrue();
		scheduler.stop();
		assertThat(scheduler.isRunning()).isFalse();
	}
}
