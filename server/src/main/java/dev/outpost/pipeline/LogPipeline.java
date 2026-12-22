package dev.outpost.pipeline;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;
import dev.outpost.db.StorableText;
import dev.outpost.ingest.IngestItem;
import dev.outpost.ingest.IngestMetrics;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;

@Component
public class LogPipeline {

	public List<ProcessedLog> process(IngestItem.LogBatch batch) {
		JsonNode items = StorableText.withoutNul(batch.payload().path("items"));
		List<ProcessedLog> records = new ArrayList<>();
		if (!items.isArray()) {
			return records;
		}
		SkippedRows skipped = new SkippedRows(batch.projectId(), IngestMetrics.Signal.LOG);
		for (JsonNode item : items) {
			if (!item.isObject()) {
				skipped.notAnObject();
				continue;
			}
			try {
				records.add(record(item, batch));
			}
			catch (RuntimeException e) {
				skipped.failed(e);
			}
		}
		skipped.report(records.size());
		return records;
	}

	private ProcessedLog record(JsonNode item, IngestItem.LogBatch batch) {
		ObjectNode attributes = Attributes.flatten(item.path("attributes"));
		String environment = ownOrAttribute(item, "environment", attributes, "sentry.environment");
		String release = ownOrAttribute(item, "release", attributes, "sentry.release");
		String spanId = item.hasNonNull("span_id") ? item.get("span_id").asString()
				: Attributes.text(attributes, "sentry.trace.parent_span_id");
		Instant timestamp = Timestamps.clamp(Timestamps.parse(item.get("timestamp")), batch.receivedAt());
		Integer severityNumber = item.hasNonNull("severity_number") && item.get("severity_number").isNumber()
				? item.get("severity_number").asInt() : null;
		return new ProcessedLog(UUID.randomUUID(), batch.projectId(),
				environment != null ? environment : "production", release, timestamp,
				item.hasNonNull("trace_id") ? item.get("trace_id").asString() : null, spanId,
				item.path("level").asString("info"), severityNumber, item.path("body").asString(""), attributes);
	}

	private static String ownOrAttribute(JsonNode item, String field, ObjectNode attributes, String attribute) {
		JsonNode own = item.get(field);
		if (own != null && own.isString() && !own.asString().isBlank()) {
			return own.asString();
		}
		return Attributes.text(attributes, attribute);
	}
}
