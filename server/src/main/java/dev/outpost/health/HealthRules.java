package dev.outpost.health;

import dev.outpost.retention.RetentionRun;
import java.time.Duration;
import java.time.Instant;

final class HealthRules {

	record IngestFacts(boolean stalled, long dropped, long spoolWriteFailures, long queueDepth, long queueCapacity,
			long turnedAwayByFullQueue) {
	}

	static final Duration RETENTION_OVERDUE_AFTER = Duration.ofHours(26);

	private HealthRules() {
	}

	static HealthStatus ingest(IngestFacts facts) {
		if (facts.stalled() || facts.dropped() > 0 || facts.spoolWriteFailures() > 0) {
			return HealthStatus.PROBLEM;
		}
		if (facts.queueDepth() * 5 > facts.queueCapacity() * 4 || facts.turnedAwayByFullQueue() > 0) {
			return HealthStatus.ATTENTION;
		}
		return HealthStatus.OK;
	}

	static HealthStatus database(boolean reachable) {
		return reachable ? HealthStatus.OK : HealthStatus.PROBLEM;
	}

	static HealthStatus retention(boolean enabled, RetentionRun lastRun, Instant now, Instant startedAt) {
		if (!enabled) {
			return HealthStatus.OK;
		}
		Instant overdueBefore = now.minus(RETENTION_OVERDUE_AFTER);
		if (lastRun == null) {
			return startedAt.isBefore(overdueBefore) ? HealthStatus.ATTENTION : HealthStatus.OK;
		}
		if (lastRun.failed()) {
			return HealthStatus.PROBLEM;
		}
		if (lastRun.deferredProjects() > 0 || lastRun.timedOutSteps() > 0 || lastRun.finishedAt().isBefore(overdueBefore)) {
			return HealthStatus.ATTENTION;
		}
		return HealthStatus.OK;
	}

	static HealthStatus uptime(long overdueMonitors, long failedTicks) {
		return overdueMonitors > 0 || failedTicks > 0 ? HealthStatus.ATTENTION : HealthStatus.OK;
	}
}
