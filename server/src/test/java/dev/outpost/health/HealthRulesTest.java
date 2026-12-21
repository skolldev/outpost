package dev.outpost.health;

import static dev.outpost.health.HealthStatus.ATTENTION;
import static dev.outpost.health.HealthStatus.OK;
import static dev.outpost.health.HealthStatus.PROBLEM;
import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.retention.RetentionRun;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

class HealthRulesTest {

	private static final Instant NOW = Instant.parse("2026-12-21T12:00:00Z");

	@Nested
	class Ingest {

		@Test
		void aQuietQueueIsOk() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(false, 0, 0, 800, 1000, 0))).isEqualTo(OK);
		}

		@Test
		void aQueueOverFourFifthsFullNeedsAttention() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(false, 0, 0, 801, 1000, 0)))
				.isEqualTo(ATTENTION);
		}

		@Test
		void anyRequestTurnedAwayByAFullQueueNeedsAttention() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(false, 0, 0, 0, 1000, 1))).isEqualTo(ATTENTION);
		}

		@Test
		void aStallIsAProblem() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(true, 0, 0, 0, 1000, 0))).isEqualTo(PROBLEM);
		}

		@Test
		void anyDroppedTelemetryIsAProblem() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(false, 1, 0, 0, 1000, 0))).isEqualTo(PROBLEM);
		}

		@Test
		void anySpoolWriteFailureIsAProblemEvenWhenTheQueueIsAlsoFull() {
			assertThat(HealthRules.ingest(new HealthRules.IngestFacts(false, 0, 1, 1000, 1000, 5))).isEqualTo(PROBLEM);
		}

	}

	@Nested
	class Database {

		@Test
		void reachableIsOk() {
			assertThat(HealthRules.database(true)).isEqualTo(OK);
		}

		@Test
		void unreachableIsAProblem() {
			assertThat(HealthRules.database(false)).isEqualTo(PROBLEM);
		}

	}

	@Nested
	class Retention {

		private final Instant longAgo = NOW.minus(Duration.ofDays(3));

		@Test
		void aCleanRunWithinADayIsOk() {
			assertThat(HealthRules.retention(true, run(NOW.minus(Duration.ofHours(25)), false, 0, 0), NOW, longAgo))
				.isEqualTo(OK);
		}

		@Test
		void aFailedRunIsAProblem() {
			assertThat(HealthRules.retention(true, run(NOW.minus(Duration.ofHours(1)), true, 0, 0), NOW, longAgo))
				.isEqualTo(PROBLEM);
		}

		@Test
		void aDeferredProjectNeedsAttention() {
			assertThat(HealthRules.retention(true, run(NOW.minus(Duration.ofHours(1)), false, 1, 0), NOW, longAgo))
				.isEqualTo(ATTENTION);
		}

		@Test
		void aTimedOutStepNeedsAttention() {
			assertThat(HealthRules.retention(true, run(NOW.minus(Duration.ofHours(1)), false, 0, 1), NOW, longAgo))
				.isEqualTo(ATTENTION);
		}

		@Test
		void noRunForMoreThanTwentySixHoursNeedsAttention() {
			assertThat(HealthRules.retention(true, run(NOW.minus(Duration.ofHours(26).plusSeconds(1)), false, 0, 0), NOW,
					longAgo))
				.isEqualTo(ATTENTION);
		}

		@Test
		void neverHavingRunIsOkWhileOutpostHasBeenUpLessThanTwentySixHours() {
			assertThat(HealthRules.retention(true, null, NOW, NOW.minus(Duration.ofHours(26)))).isEqualTo(OK);
		}

		@Test
		void neverHavingRunAfterTwentySixHoursUpNeedsAttention() {
			assertThat(HealthRules.retention(true, null, NOW, NOW.minus(Duration.ofHours(26).plusSeconds(1))))
				.isEqualTo(ATTENTION);
		}

		@Test
		void aFailedRunIsOkWhileThePolicyKeepsAllTelemetry() {
			assertThat(HealthRules.retention(false, run(NOW.minus(Duration.ofHours(1)), true, 0, 0), NOW, longAgo))
				.isEqualTo(OK);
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
			assertThat(HealthRules.uptime(0, 0)).isEqualTo(OK);
		}

		@Test
		void anOverdueMonitorNeedsAttention() {
			assertThat(HealthRules.uptime(1, 0)).isEqualTo(ATTENTION);
		}

		@Test
		void aFailedTickNeedsAttention() {
			assertThat(HealthRules.uptime(0, 1)).isEqualTo(ATTENTION);
		}

	}
}
