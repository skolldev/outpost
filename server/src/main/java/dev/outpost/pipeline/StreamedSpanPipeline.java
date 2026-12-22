package dev.outpost.pipeline;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;
import dev.outpost.db.StorableText;
import dev.outpost.ingest.IngestItem;
import dev.outpost.ingest.IngestMetrics;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;

@Component
public class StreamedSpanPipeline {

	private static final List<String> MEASUREMENT_OP_PREFIXES = List.of("ui.interaction.", "ui.webvital.");

	private static final Set<String> PROMOTED = Set.of("trace_id", "span_id", "parent_span_id", "name",
			"start_timestamp", "end_timestamp", "status", "is_segment", "attributes", "op", "environment", "release", "segment_id");

	public StreamedSpans process(IngestItem.SpanBatch batch) {
		List<ProcessedTransaction> segments = new ArrayList<>();
		List<ProcessedSpan> spans = new ArrayList<>();
		SkippedRows skipped = new SkippedRows(batch.projectId(), IngestMetrics.Signal.SPAN);
		for (JsonNode item : StorableText.withoutNul(batch.payload().path("items"))) {
			if (!item.isObject()) {
				skipped.notAnObject();
				continue;
			}
			try {
				process(item, batch, segments, spans);
			}
			catch (RuntimeException e) {
				skipped.failed(e);
			}
		}
		skipped.report(segments.size() + spans.size());
		return new StreamedSpans(segments, spans);
	}

	private void process(JsonNode item, IngestItem.SpanBatch batch, List<ProcessedTransaction> segments,
			List<ProcessedSpan> spans) {
		String traceId = text(item, "trace_id");
		String spanId = text(item, "span_id");
		if (traceId == null || spanId == null) {
			throw new IllegalArgumentException("span missing span_id/trace_id");
		}
		ObjectNode attributes = Attributes.flatten(item.get("attributes"));
		String op = itemFieldElseSentryAttribute(item, "op", attributes, "sentry.op");
		Instant start = Timestamps.clamp(Timestamps.parse(item.get("start_timestamp")), batch.receivedAt());
		Instant end = Timestamps.clamp(Timestamps.parse(item.get("end_timestamp")), batch.receivedAt());
		if (end.isBefore(start)) {
			end = start;
		}
		double durationMs = Duration.between(start, end).toNanos() / 1_000_000.0;
		long projectId = batch.projectId();
		boolean segment = item.path("is_segment").asBoolean(false);

		if (segment && !isMeasurement(op)) {
			String environment = itemFieldElseSentryAttribute(item, "environment", attributes,
					"sentry.environment");
			String release = itemFieldElseSentryAttribute(item, "release", attributes, "sentry.release");
			String name = text(item, "name");
			if (name == null) {
				name = Attributes.text(attributes, "sentry.segment.name");
			}
			segments.add(new ProcessedTransaction(stableId(projectId, traceId, spanId), projectId,
					environment != null ? environment : "production", release,
					traceId, spanId, text(item, "parent_span_id"), name != null ? name : "<unnamed>", op, start, end,
					durationMs, text(item, "status"), data(item, attributes), List.of()));
			return;
		}
		String segmentId = segment ? spanId : itemFieldElseSentryAttribute(item, "segment_id", attributes, "sentry.segment.id");
		UUID txnId = stableId(projectId, traceId, segmentId != null ? segmentId : spanId);
		spans.add(new ProcessedSpan(stableId(projectId, traceId, spanId), txnId, projectId, traceId, spanId,
				text(item, "parent_span_id"), op, text(item, "name"), start, end, durationMs, text(item, "status"),
				data(item, attributes)));
	}

	private static String itemFieldElseSentryAttribute(JsonNode item, String field, ObjectNode attributes, String sentryAttribute) {
		return item.has(field) ? text(item, field) : Attributes.text(attributes, sentryAttribute);
	}

	private static JsonNode data(JsonNode item, ObjectNode attributes) {
		ObjectNode copy = ((ObjectNode) item).deepCopy();
		PROMOTED.forEach(copy::remove);
		copy.set("data", attributes);
		return copy;
	}

	private static boolean isMeasurement(String op) {
		return op != null && MEASUREMENT_OP_PREFIXES.stream().anyMatch(op::startsWith);
	}

	static UUID stableId(long projectId, String traceId, String spanId) {
		return UUID.nameUUIDFromBytes((projectId + ":" + traceId + ":" + spanId).getBytes(StandardCharsets.UTF_8));
	}

	private static String text(JsonNode node, String field) {
		JsonNode value = node.get(field);
		return value != null && !value.isNull() && !value.asString().isBlank() ? value.asString() : null;
	}
}
