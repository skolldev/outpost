package dev.outpost.ingest;

import com.google.protobuf.ByteString;
import com.google.protobuf.InvalidProtocolBufferException;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import java.io.IOException;
import java.io.InputStream;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

final class OtlpValues {

	static final JsonNodeFactory NODES = JsonNodeFactory.instance;

	private OtlpValues() {
	}

	interface Parser<T> {

		T parse(InputStream body) throws IOException;

	}

	static <T> T parse(OtlpEncoding encoding, InputStream body, Parser<T> protobuf, Parser<T> json)
			throws IOException {
		try {
			return switch (encoding) {
				case PROTOBUF -> protobuf.parse(body);
				case JSON -> json.parse(body);
			};
		}
		catch (InvalidProtocolBufferException e) {
			throw new MalformedOtlpException("undecodable protobuf body: " + e.getMessage());
		}
		catch (JacksonException e) {
			throw new MalformedOtlpException("undecodable JSON body: " + e.getOriginalMessage());
		}
	}

	static String environment(List<KeyValue> resource) {
		String environment = text(resource, "deployment.environment.name");
		return environment != null ? environment : text(resource, "deployment.environment");
	}

	static String release(List<KeyValue> resource) {
		return text(resource, "service.version");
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

	static String hex(ByteString id) {
		return id.isEmpty() ? null : HexFormat.of().formatHex(id.toByteArray());
	}

	static ObjectNode typedAttributes(ObjectNode attributes, List<KeyValue> keyValues) {
		for (KeyValue keyValue : keyValues) {
			AnyValue value = keyValue.getValue();
			ObjectNode typed = attributes.putObject(keyValue.getKey());
			typed.set("value", json(value));
			typed.put("type", type(value));
		}
		return attributes;
	}

	static ObjectNode plainAttributes(List<KeyValue> keyValues) {
		ObjectNode attributes = NODES.objectNode();
		keyValues.forEach(keyValue -> attributes.set(keyValue.getKey(), json(keyValue.getValue())));
		return attributes;
	}

	static JsonNode json(AnyValue value) {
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

	private static String type(AnyValue value) {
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

}
