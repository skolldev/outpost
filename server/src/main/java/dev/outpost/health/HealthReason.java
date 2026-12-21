package dev.outpost.health;

import java.util.List;
import java.util.Locale;

enum HealthReason {

	INGEST_STALLED(HealthStatus.PROBLEM),
	DROPPED_PROCESSING(HealthStatus.PROBLEM),
	DROPPED_STORING(HealthStatus.PROBLEM),
	SPOOL_WRITE_FAILED(HealthStatus.PROBLEM),
	WORKER_DIED(HealthStatus.ATTENTION),
	QUEUE_NEARLY_FULL(HealthStatus.ATTENTION),
	QUEUE_FULL(HealthStatus.ATTENTION),
	DATABASE_UNREACHABLE(HealthStatus.PROBLEM),
	RETENTION_FAILED(HealthStatus.PROBLEM),
	RETENTION_UNFINISHED(HealthStatus.ATTENTION),
	RETENTION_OVERDUE(HealthStatus.ATTENTION),
	MONITORS_OVERDUE(HealthStatus.ATTENTION),
	UPTIME_RUN_FAILED(HealthStatus.ATTENTION);

	private final HealthStatus status;

	HealthReason(HealthStatus status) {
		this.status = status;
	}

	HealthStatus status() {
		return status;
	}

	String code() {
		return name().toLowerCase(Locale.ROOT);
	}

	static HealthStatus worst(List<HealthReason> reasons) {
		if (reasons.stream().anyMatch(reason -> reason.status == HealthStatus.PROBLEM)) {
			return HealthStatus.PROBLEM;
		}
		return reasons.isEmpty() ? HealthStatus.OK : HealthStatus.ATTENTION;
	}
}
