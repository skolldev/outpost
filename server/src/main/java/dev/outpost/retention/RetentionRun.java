package dev.outpost.retention;

import java.time.Instant;

public record RetentionRun(Instant finishedAt, long durationMillis, boolean failed, boolean telemetryExpired,
		long events, long issues, long droppedPartitions, long logs, long transactions, long spans, long uptimeChecks,
		long uptimeIncidents, long notifications, int deferredProjects, int timedOutSteps) {
}
