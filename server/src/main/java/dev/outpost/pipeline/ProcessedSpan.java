package dev.outpost.pipeline;

import tools.jackson.databind.JsonNode;
import java.time.Instant;
import java.util.UUID;

public record ProcessedSpan(UUID id, UUID txnId, long projectId, String traceId, String spanId, String parentSpanId,
		String op, String description, Instant startTs, Instant endTs, double durationMs, String status, JsonNode data) {

	long heapBytes() {
		return HeapSize.ROW + HeapSize.of(description) + HeapSize.of(data);
	}
}
