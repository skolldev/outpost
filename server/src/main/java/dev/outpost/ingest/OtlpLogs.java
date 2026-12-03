package dev.outpost.ingest;

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import java.io.IOException;
import java.io.InputStream;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

@Component
public class OtlpLogs {

	public enum Encoding {
		PROTOBUF, JSON
	}

	private static final JsonNodeFactory NODES = JsonNodeFactory.instance;

	private static final String[] SEVERITY_RANGES = { "trace", "debug", "info", "warn", "error", "fatal" };

	public IngestItem.LogBatch decode(long projectId, Instant receivedAt, Encoding encoding, InputStream body)
			throws IOException {
		ObjectNode payload = NODES.objectNode();
		ArrayNode items = payload.putArray("items");
		for (ResourceLogs resourceLogs : parse(encoding, body).getResourceLogsList()) {
			List<KeyValue> resource = resourceLogs.getResource().getAttributesList();
			ObjectNode origin = origin(resource);
			ObjectNode resourceAttributes = attributes(NODES.objectNode(), resource);
			for (ScopeLogs scopeLogs : resourceLogs.getScopeLogsList()) {
				ObjectNode scopeAttributes = attributes(resourceAttributes.deepCopy(),
						scopeLogs.getScope().getAttributesList());
				for (LogRecord record : scopeLogs.getLogRecordsList()) {
					items.add(item(record, scopeAttributes, origin));
				}
			}
		}
		return new IngestItem.LogBatch(projectId, receivedAt, payload);
	}

	private ExportLogsServiceRequest parse(Encoding encoding, InputStream body) throws IOException {
		try {
			return switch (encoding) {
				case PROTOBUF -> ExportLogsServiceRequest.parseFrom(body);
				case JSON -> OtlpJson.logsRequest(body);
			};
		}
		catch (com.google.protobuf.InvalidProtocolBufferException e) {
			throw new MalformedOtlpException("undecodable protobuf body: " + e.getMessage());
		}
		catch (JacksonException e) {
			throw new MalformedOtlpException("undecodable JSON body: " + e.getOriginalMessage());
		}
	}

	private ObjectNode origin(List<KeyValue> resource) {
		ObjectNode origin = NODES.objectNode();
		String environment = text(resource, "deployment.environment.name");
		if (environment == null) {
			environment = text(resource, "deployment.environment");
		}
		putText(origin, "environment", environment);
		putText(origin, "release", text(resource, "service.version"));
		return origin;
	}

	private static String text(List<KeyValue> attributes, String key) {
		for (KeyValue attribute : attributes) {
			if (attribute.getKey().equals(key) && attribute.getValue().hasStringValue()
					&& !attribute.getValue().getStringValue().isBlank()) {
				return attribute.getValue().getStringValue();
			}
		}
		return null;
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
			default -> json(body).toString();
		});
		putId(item, "trace_id", record.getTraceId());
		putId(item, "span_id", record.getSpanId());
		item.setAll(origin);
		item.set("attributes", attributes(inherited.deepCopy(), record.getAttributesList()));
		return item;
	}

	private static String level(int severityNumber) {
		if (severityNumber < 1 || severityNumber > 24) {
			return null;
		}
		return SEVERITY_RANGES[(severityNumber - 1) / 4];
	}

	private void putId(ObjectNode item, String field, ByteString id) {
		if (!id.isEmpty()) {
			item.put(field, HexFormat.of().formatHex(id.toByteArray()));
		}
	}

	private ObjectNode attributes(ObjectNode attributes, List<KeyValue> keyValues) {
		for (KeyValue keyValue : keyValues) {
			AnyValue value = keyValue.getValue();
			ObjectNode typed = attributes.putObject(keyValue.getKey());
			typed.set("value", json(value));
			typed.put("type", type(value));
		}
		return attributes;
	}

	private JsonNode json(AnyValue value) {
		return switch (value.getValueCase()) {
			case STRING_VALUE -> NODES.stringNode(value.getStringValue());
			case BOOL_VALUE -> NODES.booleanNode(value.getBoolValue());
			case INT_VALUE -> NODES.numberNode(value.getIntValue());
			case DOUBLE_VALUE -> Double.isFinite(value.getDoubleValue()) ? NODES.numberNode(value.getDoubleValue())
					: NODES.stringNode(Double.toString(value.getDoubleValue()));
			case ARRAY_VALUE -> {
				ArrayNode array = NODES.arrayNode();
				value.getArrayValue().getValuesList().forEach(element -> array.add(json(element)));
				yield array;
			}
			case KVLIST_VALUE -> {
				ObjectNode object = NODES.objectNode();
				value.getKvlistValue().getValuesList().forEach(entry -> object.set(entry.getKey(), json(entry.getValue())));
				yield object;
			}
			case BYTES_VALUE -> NODES.stringNode(Base64.getEncoder().encodeToString(value.getBytesValue().toByteArray()));
			case STRING_VALUE_STRINDEX, VALUE_NOT_SET -> NODES.nullNode();
		};
	}

	private String type(AnyValue value) {
		return switch (value.getValueCase()) {
			case STRING_VALUE, BYTES_VALUE -> "string";
			case BOOL_VALUE -> "boolean";
			case INT_VALUE -> "integer";
			case DOUBLE_VALUE -> Double.isFinite(value.getDoubleValue()) ? "double" : "string";
			case ARRAY_VALUE -> "array";
			case KVLIST_VALUE -> "object";
			case STRING_VALUE_STRINDEX, VALUE_NOT_SET -> "null";
		};
	}

	public static class MalformedOtlpException extends RuntimeException {

		MalformedOtlpException(String message) {
			super(message);
		}

	}

}
