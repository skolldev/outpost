package dev.outpost.pipeline;

import tools.jackson.databind.JsonNode;
import java.time.Instant;
import java.util.UUID;

public record ProcessedLog(UUID id, long projectId, String environment, String release, Instant timestamp,
		String traceId, String spanId, String level, Integer severityNumber, String body,
		JsonNode attributes) implements ProcessedTelemetry {

	long heapBytes() {
		return HeapSize.ROW + HeapSize.of(body) + HeapSize.of(attributes);
	}
}
