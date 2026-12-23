package dev.outpost.retention;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.time.Instant;
import java.time.InstantSource;
import java.time.ZoneOffset;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import org.awaitility.Awaitility;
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
	void runsAtTwoAmUtcByTheWallClock() {
		try (RunningScheduler scheduler = new RunningScheduler("2026-12-21T01:59:00Z")) {
			scheduler.setClock("2026-12-21T01:59:59.999Z");
			scheduler.expectNoRun();
			scheduler.setClock("2026-12-21T02:00:00Z");
			scheduler.expectRunAt("2026-12-21T02:00:00Z");
			scheduler.setClock("2026-12-22T01:59:59Z");
			scheduler.expectNoRun();
			scheduler.setClock("2026-12-22T02:00:00Z");
			scheduler.expectRunAt("2026-12-22T02:00:00Z");
		}
	}

	@Test
	void aMachineThatSleptThroughTwoAmRunsOnceOnWakingAndIsBackAtTwoAmTheNextDay() {
		try (RunningScheduler scheduler = new RunningScheduler("2026-12-21T01:59:00Z")) {
			scheduler.setClock("2026-12-23T07:30:00Z");
			scheduler.expectRunAt("2026-12-23T07:30:00Z");
			scheduler.setClock("2026-12-24T01:59:59Z");
			scheduler.expectNoRun();
			scheduler.setClock("2026-12-24T02:00:00Z");
			scheduler.expectRunAt("2026-12-24T02:00:00Z");
		}
	}

	@Test
	void aRunThatPassesTheNextTwoAmIsFollowedByThatDaysRunAtOnce() {
		try (RunningScheduler scheduler = new RunningScheduler("2026-12-21T01:59:00Z")) {
			scheduler.duringTheNextRun(() -> scheduler.setClock("2026-12-22T05:00:00Z"));
			scheduler.setClock("2026-12-21T02:00:00Z");
			scheduler.expectRunAt("2026-12-21T02:00:00Z");
			scheduler.expectRunAt("2026-12-22T05:00:00Z");
			scheduler.setClock("2026-12-23T01:59:59Z");
			scheduler.expectNoRun();
			scheduler.setClock("2026-12-23T02:00:00Z");
			scheduler.expectRunAt("2026-12-23T02:00:00Z");
		}
	}

	@Test
	void aFailedRunIsTriedAgainAtTheNextTwoAm() {
		try (RunningScheduler scheduler = new RunningScheduler("2026-12-21T01:59:00Z")) {
			scheduler.duringTheNextRun(() -> {
				throw new IllegalStateException("database went away");
			});
			scheduler.setClock("2026-12-21T02:00:00Z");
			scheduler.expectRunAt("2026-12-21T02:00:00Z");
			scheduler.setClock("2026-12-22T01:59:59Z");
			scheduler.expectNoRun();
			scheduler.setClock("2026-12-22T02:00:00Z");
			scheduler.expectRunAt("2026-12-22T02:00:00Z");
		}
	}

	@Test
	void aClockSetBackOverTwoAmDoesNotRepeatTheDay() {
		try (RunningScheduler scheduler = new RunningScheduler("2026-12-21T01:59:00Z")) {
			scheduler.setClock("2026-12-21T02:00:00Z");
			scheduler.expectRunAt("2026-12-21T02:00:00Z");
			scheduler.setClock("2026-12-21T01:50:00Z");
			scheduler.expectNoRun();
			scheduler.setClock("2026-12-21T02:00:00Z");
			scheduler.expectNoRun();
			scheduler.setClock("2026-12-22T02:00:00Z");
			scheduler.expectRunAt("2026-12-22T02:00:00Z");
		}
	}

	@Test
	void aClockSetBackByWeeksDoesNotWaitForTheOldDateToReturn() {
		try (RunningScheduler scheduler = new RunningScheduler("2027-02-01T01:59:00Z")) {
			scheduler.setClock("2027-02-01T02:00:00Z");
			scheduler.expectRunAt("2027-02-01T02:00:00Z");
			scheduler.setClock("2026-12-21T10:00:00Z");
			scheduler.expectNoRun();
			scheduler.setClock("2026-12-22T02:00:00Z");
			scheduler.expectRunAt("2026-12-22T02:00:00Z");
		}
	}

	@Test
	void aFastClockCorrectedAfterTheStartDoesNotLeaveTheDayOut() {
		try (RunningScheduler scheduler = new RunningScheduler("2026-12-21T02:05:00Z")) {
			scheduler.setClock("2026-12-21T01:55:00Z");
			scheduler.expectNoRun();
			scheduler.setClock("2026-12-21T02:00:00Z");
			scheduler.expectRunAt("2026-12-21T02:00:00Z");
		}
	}

	@Test
	void aRestartOverTwoAmDoesNotLeaveTheDayOut() {
		try (RunningScheduler scheduler = new RunningScheduler("2026-12-21T01:59:00Z")) {
			scheduler.stop();
			scheduler.setClock("2026-12-21T02:05:00Z");
			scheduler.start();
			scheduler.expectRunAt("2026-12-21T02:05:00Z");
		}
	}

	@Test
	void aRestartAfterTheClockWasSetBackDoesNotRepeatTheDay() {
		try (RunningScheduler scheduler = new RunningScheduler("2026-12-21T01:59:00Z")) {
			scheduler.setClock("2026-12-21T02:00:00Z");
			scheduler.expectRunAt("2026-12-21T02:00:00Z");
			scheduler.stop();
			scheduler.setClock("2026-12-21T01:55:00Z");
			scheduler.start();
			scheduler.setClock("2026-12-21T02:00:00Z");
			scheduler.expectNoRun();
			scheduler.setClock("2026-12-22T02:00:00Z");
			scheduler.expectRunAt("2026-12-22T02:00:00Z");
		}
	}

	private static final class RunningScheduler implements AutoCloseable {

		private static final Duration NOTIFICATION_HISTORY = Duration.ofDays(30);

		private final AtomicReference<Instant> now;
		private final AtomicLong clockReads = new AtomicLong();
		private final AtomicReference<Runnable> duringTheNextRun = new AtomicReference<>();
		private final BlockingQueue<Instant> startedRuns = new LinkedBlockingQueue<>();
		private final DataRetentionScheduler scheduler;

		RunningScheduler(String startedAt) {
			now = new AtomicReference<>(Instant.parse(startedAt));
			DataRetentionSettings settings = mock(DataRetentionSettings.class);
			when(settings.get()).thenReturn(new DataRetentionSettings.Policy(false, 90));
			DataRetentionService cleanup = mock(DataRetentionService.class);
			when(cleanup.cleanupUptime(any())).thenReturn(new DataRetentionService.UptimeCleanup(0, 0));
			when(cleanup.cleanupNotificationHistory(any())).thenAnswer(call -> {
				startedRuns.add(call.<Instant>getArgument(0).plus(NOTIFICATION_HISTORY));
				Runnable action = duringTheNextRun.getAndSet(null);
				if (action != null) {
					action.run();
				}
				return 0;
			});
			InstantSource source = () -> {
				Instant read = now.get();
				clockReads.incrementAndGet();
				return read;
			};
			scheduler = new DataRetentionScheduler(settings, cleanup, mock(RetentionRuns.class),
					source.withZone(ZoneOffset.UTC), Duration.ofMillis(1));
			start();
		}

		void start() {
			scheduler.start();
		}

		void stop() {
			scheduler.stop();
		}

		void setClock(String instant) {
			now.set(Instant.parse(instant));
		}

		void duringTheNextRun(Runnable action) {
			duringTheNextRun.set(action);
		}

		void expectRunAt(String instant) {
			try {
				assertThat(startedRuns.poll(5, TimeUnit.SECONDS)).isEqualTo(Instant.parse(instant));
			}
			catch (InterruptedException e) {
				Thread.currentThread().interrupt();
				throw new AssertionError("interrupted while waiting for a data retention run", e);
			}
		}

		void expectNoRun() {
			long readsBefore = clockReads.get();
			Awaitility.await().until(() -> clockReads.get() >= readsBefore + 3);
			assertThat(startedRuns).isEmpty();
		}

		@Override
		public void close() {
			stop();
		}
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
