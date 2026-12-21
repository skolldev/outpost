package dev.outpost.health;

import dev.outpost.retention.RetentionRun;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

final class HealthRules {

	record IngestFacts(boolean stalled, int aliveWorkers, int workerCount, long droppedProcessing, long droppedStoring,
			long spoolWriteFailures, long queueDepth, long queueCapacity, long turnedAwayByFullQueue) {
	}

	static final Duration RETENTION_OVERDUE_AFTER = Duration.ofHours(26);

	private HealthRules() {
	}

	static List<HealthReason> ingest(IngestFacts facts) {
		List<HealthReason> reasons = new ArrayList<>();
		if (facts.stalled()) {
			reasons.add(HealthReason.INGEST_STALLED);
		}
		if (facts.droppedProcessing() > 0) {
			reasons.add(HealthReason.DROPPED_PROCESSING);
		}
		if (facts.droppedStoring() > 0) {
			reasons.add(HealthReason.DROPPED_STORING);
		}
		if (facts.spoolWriteFailures() > 0) {
			reasons.add(HealthReason.SPOOL_WRITE_FAILED);
		}
		if (facts.aliveWorkers() < facts.workerCount()) {
			reasons.add(HealthReason.WORKER_DIED);
		}
		if (facts.queueDepth() * 5 > facts.queueCapacity() * 4) {
			reasons.add(HealthReason.QUEUE_NEARLY_FULL);
		}
		if (facts.turnedAwayByFullQueue() > 0) {
			reasons.add(HealthReason.QUEUE_FULL);
		}
		return List.copyOf(reasons);
	}

	static List<HealthReason> database(boolean reachable) {
		return reachable ? List.of() : List.of(HealthReason.DATABASE_UNREACHABLE);
	}

	static List<HealthReason> retention(boolean enabled, RetentionRun lastRun, Instant now, Instant startedAt) {
		if (!enabled) {
			return List.of();
		}
		if (lastRun != null && lastRun.failed()) {
			return List.of(HealthReason.RETENTION_FAILED);
		}
		List<HealthReason> reasons = new ArrayList<>();
		if (lastRun != null && (lastRun.deferredProjects() > 0 || lastRun.timedOutSteps() > 0)) {
			reasons.add(HealthReason.RETENTION_UNFINISHED);
		}
		Instant lastSign = lastRun == null ? startedAt : lastRun.finishedAt();
		if (lastSign.isBefore(now.minus(RETENTION_OVERDUE_AFTER))) {
			reasons.add(HealthReason.RETENTION_OVERDUE);
		}
		return List.copyOf(reasons);
	}

	static List<HealthReason> uptime(long overdueMonitors, long failedTicks) {
		List<HealthReason> reasons = new ArrayList<>();
		if (overdueMonitors > 0) {
			reasons.add(HealthReason.MONITORS_OVERDUE);
		}
		if (failedTicks > 0) {
			reasons.add(HealthReason.UPTIME_RUN_FAILED);
		}
		return List.copyOf(reasons);
	}
}
