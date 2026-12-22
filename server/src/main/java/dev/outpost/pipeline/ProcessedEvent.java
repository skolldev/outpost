package dev.outpost.pipeline;

import java.time.Instant;
import java.util.UUID;

public record ProcessedEvent(UUID id, long projectId, String environment, String release, Instant timestamp,
		String traceId, String level, String message, String exceptionType, String title, String culprit,
		String fingerprint, String userIdent, String data, byte[] rawGzip,
		String symbolicationStatus) implements ProcessedTelemetry {

	long heapBytes() {
		return HeapSize.ROW + HeapSize.of(message) + HeapSize.of(data) + (rawGzip == null ? 0 : rawGzip.length);
	}
}
