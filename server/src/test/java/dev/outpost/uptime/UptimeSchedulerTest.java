package dev.outpost.uptime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

class UptimeSchedulerTest {

	private UptimeScheduler scheduler() {
		return new UptimeScheduler(null, null, null, true, 3_600_000L, 0L);
	}

	@Test
	void startsWithTheApplicationByDefault() {
		assertThat(scheduler().isAutoStartup()).isTrue();
	}

	@Test
	void staysOffWhenUptimeProbingIsDisabled() {
		assertThat(new UptimeScheduler(null, null, null, false, 3_600_000L, 0L).isAutoStartup()).isFalse();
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

	@Test
	void countsEveryFailedTickSinceStart() throws InterruptedException {
		UptimeScheduler scheduler = new UptimeScheduler(null, null, null, true, 1L, 0L);
		assertThat(scheduler.failedTicksSinceStart()).isZero();
		scheduler.start();
		try {
			long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
			while (scheduler.failedTicksSinceStart() < 2 && System.nanoTime() < deadline) {
				Thread.sleep(5);
			}
			assertThat(scheduler.failedTicksSinceStart()).isGreaterThanOrEqualTo(2);
		}
		finally {
			scheduler.stop();
		}
	}

	@Test
	void reportsWhetherProbingIsEnabled() {
		assertThat(scheduler().enabled()).isTrue();
		assertThat(new UptimeScheduler(null, null, null, false, 3_600_000L, 0L).enabled()).isFalse();
	}
}
