package dev.outpost.health;

import static dev.outpost.health.HealthReason.DATABASE_UNREACHABLE;
import static dev.outpost.health.HealthReason.DROPPED_PROCESSING;
import static dev.outpost.health.HealthReason.DROPPED_STORING;
import static dev.outpost.health.HealthReason.INGEST_STALLED;
import static dev.outpost.health.HealthReason.MONITORS_OVERDUE;
import static dev.outpost.health.HealthReason.QUEUE_FULL;
import static dev.outpost.health.HealthReason.QUEUE_NEARLY_FULL;
import static dev.outpost.health.HealthReason.RETENTION_FAILED;
import static dev.outpost.health.HealthReason.RETENTION_OVERDUE;
import static dev.outpost.health.HealthReason.RETENTION_UNFINISHED;
import static dev.outpost.health.HealthReason.SPOOL_WRITE_FAILED;
import static dev.outpost.health.HealthReason.UPTIME_RUN_FAILED;
import static dev.outpost.health.HealthReason.WORKER_DIED;
import static dev.outpost.health.HealthStatus.ATTENTION;
import static dev.outpost.health.HealthStatus.OK;
import static dev.outpost.health.HealthStatus.PROBLEM;
import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.retention.RetentionRun;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

class HealthRulesTest {

	private static final Instant NOW = Instant.parse("2026-12-21T12:00:00Z");

	@Nested
	class Ingest {

		private static final HealthRules.IngestFacts QUIET = new HealthRules.IngestFacts(false, 2, 2, 0, 0, 0, 0, 1000,
				0);

		@Test
		void aQuietQueueIsOk() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(false, 2, 2, 0, 0, 0, 800, 1000, 0))).isEmpty();
			assertThat(HealthRules.ingest(QUIET)).isEmpty();
		}

		@Test
		void aQueueOverFourFifthsFullNeedsAttention() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(false, 2, 2, 0, 0, 0, 801, 1000, 0)))
				.containsExactly(QUEUE_NEARLY_FULL);
		}

		@Test
		void anyRequestTurnedAwayByAFullQueueNeedsAttention() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(false, 2, 2, 0, 0, 0, 0, 1000, 1)))
				.containsExactly(QUEUE_FULL);
		}

		@Test
		void aDeadWorkerNeedsAttentionWhileTheOthersKeepUp() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(false, 1, 2, 0, 0, 0, 0, 1000, 0)))
				.containsExactly(WORKER_DIED);
		}

		@Test
		void aStallIsAProblem() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(true, 2, 2, 0, 0, 0, 0, 1000, 0)))
				.containsExactly(INGEST_STALLED);
		}

		@Test
		void telemetryDroppedWhileProcessingIsAProblem() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(false, 2, 2, 1, 0, 0, 0, 1000, 0)))
				.containsExactly(DROPPED_PROCESSING);
		}

		@Test
		void telemetryDroppedWhileStoringIsAProblem() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(false, 2, 2, 0, 1, 0, 0, 1000, 0)))
				.containsExactly(DROPPED_STORING);
		}

		@Test
		void everyCauseIsNamedWithTheProblemsFirst() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(false, 1, 2, 0, 0, 1, 1000, 1000, 5)))
				.containsExactly(SPOOL_WRITE_FAILED, WORKER_DIED, QUEUE_NEARLY_FULL, QUEUE_FULL);
		}

	}

	@Nested
	class Worst {

		@Test
		void noReasonIsOk() {
			assertThat(HealthReason.worst(List.of())).isEqualTo(OK);
		}

		@Test
		void onlyReasonsThatNeedAttentionNeedAttention() {
			assertThat(HealthReason.worst(List.of(WORKER_DIED, QUEUE_FULL))).isEqualTo(ATTENTION);
		}

		@Test
		void oneProblemOutranksTheRest() {
			assertThat(HealthReason.worst(List.of(WORKER_DIED, DROPPED_STORING))).isEqualTo(PROBLEM);
		}

		@ParameterizedTest
		@EnumSource(value = HealthReason.class,
				names = { "INGEST_STALLED", "DROPPED_PROCESSING", "DROPPED_STORING", "SPOOL_WRITE_FAILED",
						"DATABASE_UNREACHABLE", "RETENTION_FAILED" })
		void lostTelemetryAndFailedPartsAreProblems(HealthReason reason) {
			assertThat(reason.status()).isEqualTo(PROBLEM);
		}

		@ParameterizedTest
		@EnumSource(value = HealthReason.class,
				names = { "WORKER_DIED", "QUEUE_NEARLY_FULL", "QUEUE_FULL", "RETENTION_UNFINISHED",
						"RETENTION_OVERDUE", "MONITORS_OVERDUE", "UPTIME_RUN_FAILED" })
		void partsFallingBehindNeedAttention(HealthReason reason) {
			assertThat(reason.status()).isEqualTo(ATTENTION);
		}

	}

	@Nested
	class Database {

		@Test
		void reachableIsOk() {
			assertThat(HealthRules.database(true)).isEmpty();
		}

		@Test
		void unreachableIsAProblem() {
			assertThat(HealthRules.database(false)).containsExactly(DATABASE_UNREACHABLE);
		}

	}

	@Nested
	class Retention {

		private final Instant longAgo = NOW.minus(Duration.ofDays(3));

		@Test
		void aCleanRunWithinADayIsOk() {
			assertThat(HealthRules.retention(true, run(NOW.minus(Duration.ofHours(25)), false, 0, 0), NOW, longAgo))
				.isEmpty();
		}

		@Test
		void aFailedRunIsAProblem() {
			assertThat(HealthRules.retention(true, run(NOW.minus(Duration.ofHours(1)), true, 0, 0), NOW, longAgo))
				.containsExactly(RETENTION_FAILED);
		}

		@Test
		void aDeferredProjectNeedsAttention() {
			assertThat(HealthRules.retention(true, run(NOW.minus(Duration.ofHours(1)), false, 1, 0), NOW, longAgo))
				.containsExactly(RETENTION_UNFINISHED);
		}

		@Test
		void aTimedOutStepNeedsAttention() {
			assertThat(HealthRules.retention(true, run(NOW.minus(Duration.ofHours(1)), false, 0, 1), NOW, longAgo))
				.containsExactly(RETENTION_UNFINISHED);
		}

		@Test
		void noRunForMoreThanTwentySixHoursNeedsAttention() {
			assertThat(HealthRules.retention(true, run(NOW.minus(Duration.ofHours(26).plusSeconds(1)), false, 0, 0), NOW,
					longAgo))
				.containsExactly(RETENTION_OVERDUE);
		}

		@Test
		void anOldUnfinishedRunIsBothUnfinishedAndOverdue() {
			assertThat(HealthRules.retention(true, run(NOW.minus(Duration.ofHours(30)), false, 1, 0), NOW, longAgo))
				.containsExactly(RETENTION_UNFINISHED, RETENTION_OVERDUE);
		}

		@Test
		void neverHavingRunIsOkWhileOutpostHasBeenUpLessThanTwentySixHours() {
			assertThat(HealthRules.retention(true, null, NOW, NOW.minus(Duration.ofHours(26)))).isEmpty();
		}

		@Test
		void neverHavingRunAfterTwentySixHoursUpNeedsAttention() {
			assertThat(HealthRules.retention(true, null, NOW, NOW.minus(Duration.ofHours(26).plusSeconds(1))))
				.containsExactly(RETENTION_OVERDUE);
		}

		@Test
		void aFailedRunIsOkWhileThePolicyKeepsAllTelemetry() {
			assertThat(HealthRules.retention(false, run(NOW.minus(Duration.ofHours(1)), true, 0, 0), NOW, longAgo))
				.isEmpty();
		}

		private RetentionRun run(Instant finishedAt, boolean failed, int deferredProjects, int timedOutSteps) {
			return new RetentionRun(finishedAt, 1200, failed, true, 0, 0, 0, 0, 0, 0, 0, 0, 0, deferredProjects,
					timedOutSteps);
		}

	}

	@Nested
	class Uptime {

		@Test
		void noOverdueMonitorAndNoFailedTickIsOk() {
			assertThat(HealthRules.uptime(0, 0)).isEmpty();
		}

		@Test
		void anOverdueMonitorNeedsAttention() {
			assertThat(HealthRules.uptime(1, 0)).containsExactly(MONITORS_OVERDUE);
		}

		@Test
		void aFailedTickNeedsAttention() {
			assertThat(HealthRules.uptime(0, 1)).containsExactly(UPTIME_RUN_FAILED);
		}

	}
}
