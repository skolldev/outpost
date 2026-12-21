package dev.outpost.retention;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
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

	@Test
	void recordsWhatARunThatExpiresTelemetryRemoved() {
		DataRetentionSettings settings = mock(DataRetentionSettings.class);
		DataRetentionService cleanup = mock(DataRetentionService.class);
		RetentionRuns runs = mock(RetentionRuns.class);
		when(settings.get()).thenReturn(new DataRetentionSettings.Policy(true, 30));
		when(cleanup.timedOutStepsSinceStart()).thenReturn(2, 3);
		when(cleanup.cleanupNotificationHistory(any())).thenReturn(9);
		when(cleanup.cleanup(any())).thenReturn(new DataRetentionService.CleanupResult(10, 2, 3, 4, 5, 6, 7, 8, 1));
		Instant runInstant = Instant.parse("2026-12-21T02:00:00Z");

		new DataRetentionScheduler(settings, cleanup, runs).runOnce(runInstant);

		ArgumentCaptor<RetentionRun> recorded = ArgumentCaptor.forClass(RetentionRun.class);
		verify(runs).record(recorded.capture());
		RetentionRun run = recorded.getValue();
		assertThat(run.failed()).isFalse();
		assertThat(run.telemetryExpired()).isTrue();
		assertThat(run.finishedAt()).isEqualTo(runInstant.plusMillis(run.durationMillis()));
		assertThat(run).extracting(RetentionRun::events, RetentionRun::issues, RetentionRun::logs,
				RetentionRun::transactions, RetentionRun::spans, RetentionRun::droppedPartitions,
				RetentionRun::uptimeChecks, RetentionRun::uptimeIncidents, RetentionRun::notifications)
			.containsExactly(10L, 2L, 3L, 4L, 5L, 6L, 7L, 8L, 9L);
		assertThat(run.deferredProjects()).isEqualTo(1);
		assertThat(run.timedOutSteps()).isEqualTo(1);
	}

	@Test
	void aFailedUploadCheckLeavesTheRecordedResultAlone() {
		RetentionRuns runs = mock(RetentionRuns.class);

		runWithPolicyOff(runs, new IllegalStateException("database went away"));

		ArgumentCaptor<RetentionRun> recorded = ArgumentCaptor.forClass(RetentionRun.class);
		verify(runs).record(recorded.capture());
		assertThat(recorded.getValue().failed()).isFalse();
	}

	@Test
	void aResultThatCannotBeStoredIsNotReplacedByAFailure() {
		RetentionRuns runs = mock(RetentionRuns.class);
		doThrow(new IllegalStateException("database went away")).when(runs).record(any());

		runWithPolicyOff(runs, null);

		verify(runs).record(any());
	}

	private static void runWithPolicyOff(RetentionRuns runs, RuntimeException uploadCheckFailure) {
		DataRetentionSettings settings = mock(DataRetentionSettings.class);
		DataRetentionService cleanup = mock(DataRetentionService.class);
		when(settings.get()).thenReturn(new DataRetentionSettings.Policy(false, 90));
		when(cleanup.cleanupUptime(any())).thenReturn(new DataRetentionService.UptimeCleanup(1, 2));
		if (uploadCheckFailure != null) {
			when(cleanup.uploadChunksStagedBefore(any())).thenThrow(uploadCheckFailure);
		}
		DataRetentionScheduler scheduler = new DataRetentionScheduler(settings, cleanup, runs);
		scheduler.start();
		try {
			scheduler.runSafely(Instant.parse("2026-12-21T02:00:00Z"));
		}
		finally {
			scheduler.stop();
		}
	}

	@Test
	void recordsWhatARunThatKeepsAllTelemetryRemoved() {
		DataRetentionSettings settings = mock(DataRetentionSettings.class);
		DataRetentionService cleanup = mock(DataRetentionService.class);
		RetentionRuns runs = mock(RetentionRuns.class);
		when(settings.get()).thenReturn(new DataRetentionSettings.Policy(false, 90));
		when(cleanup.timedOutStepsSinceStart()).thenReturn(4, 6);
		when(cleanup.cleanupNotificationHistory(any())).thenReturn(3);
		when(cleanup.cleanupUptime(any())).thenReturn(new DataRetentionService.UptimeCleanup(11, 12));

		new DataRetentionScheduler(settings, cleanup, runs).runOnce(Instant.parse("2026-12-21T02:00:00Z"));

		ArgumentCaptor<RetentionRun> recorded = ArgumentCaptor.forClass(RetentionRun.class);
		verify(runs).record(recorded.capture());
		RetentionRun run = recorded.getValue();
		assertThat(run.telemetryExpired()).isFalse();
		assertThat(run).extracting(RetentionRun::events, RetentionRun::uptimeChecks, RetentionRun::uptimeIncidents,
				RetentionRun::notifications)
			.containsExactly(0L, 11L, 12L, 3L);
		assertThat(run.timedOutSteps()).isEqualTo(2);
	}
}
