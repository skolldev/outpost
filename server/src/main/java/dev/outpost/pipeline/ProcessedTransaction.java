package dev.outpost.pipeline;

import tools.jackson.databind.JsonNode;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record ProcessedTransaction(UUID id, long projectId, String environment, String release, String traceId,
		String spanId, String parentSpanId, String name, String op, Instant startTs, Instant endTs, double durationMs,
		String status, JsonNode data, List<ProcessedSpan> spans) implements ProcessedTelemetry {

	@Override
	public Instant timestamp() {
		return startTs;
	}

	long heapBytes() {
		return HeapSize.ROW + HeapSize.of(name) + HeapSize.of(data)
				+ spans.stream().mapToLong(ProcessedSpan::heapBytes).sum();
	}

	public ProcessedTransaction withSpans(List<ProcessedSpan> spans) {
		return new ProcessedTransaction(id, projectId, environment, release, traceId, spanId, parentSpanId, name, op,
				startTs, endTs, durationMs, status, data, spans);
	}
}
