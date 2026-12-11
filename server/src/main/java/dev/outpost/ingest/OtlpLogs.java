package dev.outpost.ingest;

import static dev.outpost.ingest.OtlpValues.NODES;

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import java.io.IOException;
import java.io.InputStream;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import org.springframework.stereotype.Component;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

@Component
public class OtlpLogs {

	private static final String[] SEVERITY_RANGES = { "trace", "debug", "info", "warn", "error", "fatal" };

	public IngestItem.LogBatch decode(long projectId, Instant receivedAt, OtlpEncoding encoding, InputStream body)
			throws IOException {
		ObjectNode payload = NODES.objectNode();
		ArrayNode items = payload.putArray("items");
		ExportLogsServiceRequest request = OtlpValues.parse(encoding, body, ExportLogsServiceRequest::parseFrom,
				OtlpJson::logsRequest);
		for (ResourceLogs resourceLogs : request.getResourceLogsList()) {
			List<KeyValue> resource = resourceLogs.getResource().getAttributesList();
			ObjectNode origin = origin(resource);
			ObjectNode resourceAttributes = OtlpValues.typedAttributes(NODES.objectNode(), resource);
			for (ScopeLogs scopeLogs : resourceLogs.getScopeLogsList()) {
				ObjectNode scopeAttributes = OtlpValues.typedAttributes(resourceAttributes.deepCopy(),
						scopeLogs.getScope().getAttributesList());
				for (LogRecord record : scopeLogs.getLogRecordsList()) {
					items.add(item(record, scopeAttributes, origin));
				}
			}
		}
		return new IngestItem.LogBatch(projectId, receivedAt, payload);
	}

	private ObjectNode origin(List<KeyValue> resource) {
		ObjectNode origin = NODES.objectNode();
		putText(origin, "environment", OtlpValues.environment(resource));
		putText(origin, "release", OtlpValues.release(resource));
		return origin;
	}

	private static void putText(ObjectNode node, String key, String value) {
		if (value != null) {
			node.put(key, value);
		}
	}

	private ObjectNode item(LogRecord record, ObjectNode inherited, ObjectNode origin) {
		ObjectNode item = NODES.objectNode();
		long timeUnixNano = record.getTimeUnixNano() != 0 ? record.getTimeUnixNano()
				: record.getObservedTimeUnixNano();
		if (timeUnixNano != 0) {
			item.put("timestamp", Instant.ofEpochSecond(0, timeUnixNano).toString());
		}
		int severityNumber = record.getSeverityNumberValue();
		String level = level(severityNumber);
		if (level == null && !record.getSeverityText().isBlank()) {
			level = record.getSeverityText().toLowerCase(Locale.ROOT);
		}
		if (level != null) {
			item.put("level", level);
		}
		if (severityNumber != 0) {
			item.put("severity_number", severityNumber);
		}
		AnyValue body = record.getBody();
		item.put("body", switch (body.getValueCase()) {
			case STRING_VALUE -> body.getStringValue();
			case STRING_VALUE_STRINDEX, VALUE_NOT_SET -> "";
			default -> OtlpValues.json(body).toString();
		});
		putText(item, "trace_id", OtlpValues.hex(record.getTraceId()));
		putText(item, "span_id", OtlpValues.hex(record.getSpanId()));
		item.setAll(origin);
		item.set("attributes", OtlpValues.typedAttributes(inherited.deepCopy(), record.getAttributesList()));
		return item;
	}

	private static String level(int severityNumber) {
		if (severityNumber < 1 || severityNumber > 24) {
			return null;
		}
		return SEVERITY_RANGES[(severityNumber - 1) / 4];
	}

}
