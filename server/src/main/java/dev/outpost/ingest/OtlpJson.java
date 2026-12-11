package dev.outpost.ingest;

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.ArrayValue;
import io.opentelemetry.proto.common.v1.InstrumentationScope;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.common.v1.KeyValueList;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import io.opentelemetry.proto.resource.v1.Resource;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import io.opentelemetry.proto.trace.v1.Status;
import java.io.InputStream;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

final class OtlpJson {

	private static final ObjectMapper MAPPER = new ObjectMapper();

	private OtlpJson() {
	}

	static ExportLogsServiceRequest logsRequest(InputStream body) {
		JsonNode root = MAPPER.readTree(body);
		requireObject(root, "request");
		ExportLogsServiceRequest.Builder request = ExportLogsServiceRequest.newBuilder();
		for (JsonNode resourceLogs : array(root, "resourceLogs")) {
			request.addResourceLogs(resourceLogs(resourceLogs));
		}
		return request.build();
	}

	private static ResourceLogs resourceLogs(JsonNode node) {
		requireObject(node, "resourceLogs");
		ResourceLogs.Builder resourceLogs = ResourceLogs.newBuilder();
		JsonNode resource = node.path("resource");
		if (resource.isObject()) {
			resourceLogs.setResource(Resource.newBuilder().addAllAttributes(attributes(resource)));
		}
		for (JsonNode scopeLogs : array(node, "scopeLogs")) {
			resourceLogs.addScopeLogs(scopeLogs(scopeLogs));
		}
		return resourceLogs.build();
	}

	private static ScopeLogs scopeLogs(JsonNode node) {
		requireObject(node, "scopeLogs");
		ScopeLogs.Builder scopeLogs = ScopeLogs.newBuilder();
		JsonNode scope = node.path("scope");
		if (scope.isObject()) {
			scopeLogs.setScope(scope(scope));
		}
		for (JsonNode logRecord : array(node, "logRecords")) {
			scopeLogs.addLogRecords(logRecord(logRecord));
		}
		return scopeLogs.build();
	}

	private static LogRecord logRecord(JsonNode node) {
		requireObject(node, "logRecord");
		return LogRecord.newBuilder()
			.setTimeUnixNano(unsignedLong(node.path("timeUnixNano")))
			.setObservedTimeUnixNano(unsignedLong(node.path("observedTimeUnixNano")))
			.setSeverityNumberValue(node.path("severityNumber").asInt(0))
			.setSeverityText(node.path("severityText").asString(""))
			.setBody(anyValue(node.path("body")))
			.addAllAttributes(attributes(node))
			.setTraceId(hex(node.path("traceId")))
			.setSpanId(hex(node.path("spanId")))
			.build();
	}

	static ExportTraceServiceRequest tracesRequest(InputStream body) {
		JsonNode root = MAPPER.readTree(body);
		requireObject(root, "request");
		ExportTraceServiceRequest.Builder request = ExportTraceServiceRequest.newBuilder();
		for (JsonNode resourceSpans : array(root, "resourceSpans")) {
			request.addResourceSpans(resourceSpans(resourceSpans));
		}
		return request.build();
	}

	private static ResourceSpans resourceSpans(JsonNode node) {
		requireObject(node, "resourceSpans");
		ResourceSpans.Builder resourceSpans = ResourceSpans.newBuilder();
		JsonNode resource = node.path("resource");
		if (resource.isObject()) {
			resourceSpans.setResource(Resource.newBuilder().addAllAttributes(attributes(resource)));
		}
		for (JsonNode scopeSpans : array(node, "scopeSpans")) {
			resourceSpans.addScopeSpans(scopeSpans(scopeSpans));
		}
		return resourceSpans.build();
	}

	private static ScopeSpans scopeSpans(JsonNode node) {
		requireObject(node, "scopeSpans");
		ScopeSpans.Builder scopeSpans = ScopeSpans.newBuilder();
		JsonNode scope = node.path("scope");
		if (scope.isObject()) {
			scopeSpans.setScope(scope(scope));
		}
		for (JsonNode span : array(node, "spans")) {
			scopeSpans.addSpans(span(span));
		}
		return scopeSpans.build();
	}

	private static Span span(JsonNode node) {
		requireObject(node, "span");
		Span.Builder span = Span.newBuilder()
			.setTraceId(hex(node.path("traceId")))
			.setSpanId(hex(node.path("spanId")))
			.setParentSpanId(hex(node.path("parentSpanId")))
			.setFlags((int) unsignedLong(node.path("flags")))
			.setName(node.path("name").asString(""))
			.setKindValue(spanKind(node.path("kind")))
			.setStartTimeUnixNano(unsignedLong(node.path("startTimeUnixNano")))
			.setEndTimeUnixNano(unsignedLong(node.path("endTimeUnixNano")))
			.addAllAttributes(attributes(node));
		for (JsonNode event : array(node, "events")) {
			requireObject(event, "event");
			span.addEvents(Span.Event.newBuilder()
				.setTimeUnixNano(unsignedLong(event.path("timeUnixNano")))
				.setName(event.path("name").asString(""))
				.addAllAttributes(attributes(event)));
		}
		for (JsonNode link : array(node, "links")) {
			requireObject(link, "link");
			span.addLinks(Span.Link.newBuilder()
				.setTraceId(hex(link.path("traceId")))
				.setSpanId(hex(link.path("spanId")))
				.setFlags((int) unsignedLong(link.path("flags")))
				.addAllAttributes(attributes(link)));
		}
		JsonNode status = node.path("status");
		if (status.isObject()) {
			span.setStatus(Status.newBuilder()
				.setCodeValue(status.path("code").asInt(0))
				.setMessage(status.path("message").asString("")));
		}
		return span.build();
	}

	private static int spanKind(JsonNode node) {
		if (node.isString()) {
			try {
				return Span.SpanKind.valueOf(node.asString()).getNumber();
			}
			catch (IllegalArgumentException e) {
				throw new MalformedOtlpException("invalid span kind " + node);
			}
		}
		return node.asInt(0);
	}

	private static InstrumentationScope scope(JsonNode scope) {
		return InstrumentationScope.newBuilder()
			.setName(scope.path("name").asString(""))
			.setVersion(scope.path("version").asString(""))
			.addAllAttributes(attributes(scope))
			.build();
	}

	private static List<KeyValue> attributes(JsonNode node) {
		return array(node, "attributes").stream().map(OtlpJson::keyValue).toList();
	}

	private static KeyValue keyValue(JsonNode node) {
		requireObject(node, "attribute");
		return KeyValue.newBuilder().setKey(node.path("key").asString("")).setValue(anyValue(node.path("value"))).build();
	}

	private static AnyValue anyValue(JsonNode node) {
		AnyValue.Builder value = AnyValue.newBuilder();
		if (!node.isObject()) {
			return value.build();
		}
		if (node.has("stringValue")) {
			value.setStringValue(node.get("stringValue").asString());
		}
		else if (node.has("boolValue")) {
			value.setBoolValue(node.get("boolValue").asBoolean());
		}
		else if (node.has("intValue")) {
			value.setIntValue(signedLong(node.get("intValue")));
		}
		else if (node.has("doubleValue")) {
			value.setDoubleValue(doubleValue(node.get("doubleValue")));
		}
		else if (node.has("arrayValue")) {
			ArrayValue.Builder array = ArrayValue.newBuilder();
			for (JsonNode element : array(node.get("arrayValue"), "values")) {
				array.addValues(anyValue(element));
			}
			value.setArrayValue(array);
		}
		else if (node.has("kvlistValue")) {
			KeyValueList.Builder list = KeyValueList.newBuilder();
			for (JsonNode entry : array(node.get("kvlistValue"), "values")) {
				list.addValues(keyValue(entry));
			}
			value.setKvlistValue(list);
		}
		else if (node.has("bytesValue")) {
			value.setBytesValue(ByteString.copyFrom(base64(node.get("bytesValue"))));
		}
		return value.build();
	}

	private static List<JsonNode> array(JsonNode parent, String field) {
		JsonNode node = parent.path(field);
		if (node.isMissingNode() || node.isNull()) {
			return List.of();
		}
		if (!node.isArray()) {
			throw new MalformedOtlpException(field + " is not an array");
		}
		return node.valueStream().toList();
	}

	private static void requireObject(JsonNode node, String name) {
		if (!node.isObject()) {
			throw new MalformedOtlpException(name + " is not an object");
		}
	}

	private static long unsignedLong(JsonNode node) {
		if (node.isMissingNode() || node.isNull()) {
			return 0;
		}
		try {
			return node.isNumber() ? node.asLong() : Long.parseUnsignedLong(node.asString());
		}
		catch (NumberFormatException e) {
			throw new MalformedOtlpException("invalid unsigned integer " + node);
		}
	}

	private static long signedLong(JsonNode node) {
		try {
			return node.isNumber() ? node.asLong() : Long.parseLong(node.asString());
		}
		catch (NumberFormatException e) {
			throw new MalformedOtlpException("invalid integer " + node);
		}
	}

	private static double doubleValue(JsonNode node) {
		if (node.isNumber()) {
			return node.asDouble();
		}
		try {
			return Double.parseDouble(node.asString());
		}
		catch (NumberFormatException e) {
			throw new MalformedOtlpException("invalid double " + node);
		}
	}

	private static ByteString hex(JsonNode node) {
		String text = node.asString("");
		try {
			return ByteString.copyFrom(HexFormat.of().parseHex(text));
		}
		catch (IllegalArgumentException e) {
			throw new MalformedOtlpException("invalid hex id " + text);
		}
	}

	private static byte[] base64(JsonNode node) {
		try {
			return Base64.getDecoder().decode(node.asString());
		}
		catch (IllegalArgumentException e) {
			throw new MalformedOtlpException("invalid base64 bytes");
		}
	}
}
