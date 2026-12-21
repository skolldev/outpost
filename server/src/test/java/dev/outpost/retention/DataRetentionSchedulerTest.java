package dev.outpost.retention;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class DataRetentionSchedulerTest {

	@Test
	void survivesLifecycleRestart() {
		DataRetentionScheduler scheduler = new DataRetentionScheduler(null, null, null);
		scheduler.start();
		scheduler.stop();
		scheduler.start();
		scheduler.stop();
		assertThat(scheduler.isRunning()).isFalse();
	}

	@Test
	void calculatesNextTwoAmUtcAroundBoundary() {
		assertThat(DataRetentionScheduler.nextRunAfter(Instant.parse("2026-07-19T01:59:59.999Z")))
			.isEqualTo(Instant.parse("2026-07-19T02:00:00Z"));
		assertThat(DataRetentionScheduler.nextRunAfter(Instant.parse("2026-07-19T02:00:00Z")))
			.isEqualTo(Instant.parse("2026-07-20T02:00:00Z"));
		assertThat(DataRetentionScheduler.nextRunAfter(Instant.parse("2026-07-19T02:00:00.001Z")))
			.isEqualTo(Instant.parse("2026-07-20T02:00:00Z"));
	}

	@Test
	void recordsAFailedRunSoTheSystemHealthPageCanShowIt() {
		DataRetentionSettings settings = mock(DataRetentionSettings.class);
		DataRetentionService cleanup = mock(DataRetentionService.class);
		RetentionRuns runs = mock(RetentionRuns.class);
		when(settings.get()).thenReturn(new DataRetentionSettings.Policy(true, 30));
		when(cleanup.cleanupNotificationHistory(any())).thenThrow(new IllegalStateException("database went away"));
		DataRetentionScheduler scheduler = new DataRetentionScheduler(settings, cleanup, runs);
		Instant runInstant = Instant.parse("2026-12-21T02:00:00Z");
		scheduler.start();
		try {
			scheduler.runSafely(runInstant);
		}
		finally {
			scheduler.stop();
		}

		ArgumentCaptor<RetentionRun> recorded = ArgumentCaptor.forClass(RetentionRun.class);
		verify(runs).record(recorded.capture());
		assertThat(recorded.getValue().failed()).isTrue();
		assertThat(recorded.getValue().telemetryExpired()).isTrue();
		assertThat(recorded.getValue().finishedAt()).isEqualTo(runInstant.plusMillis(recorded.getValue().durationMillis()));
	}
}
