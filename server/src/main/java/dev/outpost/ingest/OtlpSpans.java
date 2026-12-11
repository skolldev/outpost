package dev.outpost.ingest;

import static dev.outpost.ingest.OtlpValues.NODES;

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import io.opentelemetry.proto.trace.v1.SpanFlags;
import java.io.IOException;
import java.io.InputStream;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

@Component
public class OtlpSpans {

	private static final String UNNAMED = "<unnamed>";

	private static final int REMOTE_PARENT = SpanFlags.SPAN_FLAGS_CONTEXT_HAS_IS_REMOTE_MASK_VALUE
			| SpanFlags.SPAN_FLAGS_CONTEXT_IS_REMOTE_MASK_VALUE;

	public IngestItem.SpanBatch decode(long projectId, Instant receivedAt, OtlpEncoding encoding, InputStream body)
			throws IOException {
		ExportTraceServiceRequest request = OtlpValues.parse(encoding, body, ExportTraceServiceRequest::parseFrom,
				OtlpJson::tracesRequest);
		List<ReceivedSpan> received = new ArrayList<>();
		for (ResourceSpans resourceSpans : request.getResourceSpansList()) {
			List<KeyValue> resource = resourceSpans.getResource().getAttributesList();
			Origin origin = new Origin(OtlpValues.environment(resource), OtlpValues.release(resource));
			ObjectNode resourceAttributes = OtlpValues.typedAttributes(NODES.objectNode(), resource);
			for (ScopeSpans scopeSpans : resourceSpans.getScopeSpansList()) {
				ObjectNode scopeAttributes = OtlpValues.typedAttributes(resourceAttributes.deepCopy(),
						scopeSpans.getScope().getAttributesList());
				for (Span span : scopeSpans.getSpansList()) {
					received.add(new ReceivedSpan(span, scopeAttributes, origin));
				}
			}
		}
		Map<String, Span> byId = new HashMap<>();
		received.forEach(entry -> byId.put(key(entry.span().getTraceId(), entry.span().getSpanId()), entry.span()));

		ObjectNode payload = NODES.objectNode();
		ArrayNode items = payload.putArray("items");
		received.forEach(entry -> items.add(item(entry, transactionOf(entry.span(), byId))));
		return new IngestItem.SpanBatch(projectId, receivedAt, payload);
	}

	private static ObjectNode item(ReceivedSpan entry, Span transaction) {
		Span span = entry.span();
		ObjectNode item = NODES.objectNode();
		item.put("trace_id", OtlpValues.hex(span.getTraceId()));
		item.put("span_id", OtlpValues.hex(span.getSpanId()));
		item.put("parent_span_id", OtlpValues.hex(span.getParentSpanId()));
		boolean isTransaction = isTransaction(span);
		item.put("name", span.getName().isEmpty() && isTransaction ? UNNAMED : emptyToNull(span.getName()));
		item.put("is_segment", isTransaction);
		item.put("segment_id", OtlpValues.hex(transaction.getSpanId()));
		item.put("op", op(span.getKind()));
		item.put("status", status(span.getStatus()));
		item.put("environment", entry.origin().environment());
		item.put("release", entry.origin().release());
		item.put("start_timestamp", timestamp(span.getStartTimeUnixNano()));
		item.put("end_timestamp", timestamp(span.getEndTimeUnixNano()));
		ObjectNode attributes = OtlpValues.typedAttributes(entry.inherited().deepCopy(), span.getAttributesList());
		if (!span.getStatus().getMessage().isEmpty()) {
			attributes.putObject("otel.status_description")
				.put("value", span.getStatus().getMessage())
				.put("type", "string");
		}
		item.set("attributes", attributes);
		if (span.getEventsCount() > 0) {
			item.set("events", events(span.getEventsList()));
		}
		if (span.getLinksCount() > 0) {
			item.set("links", links(span.getLinksList()));
		}
		return item;
	}

	private static ArrayNode events(List<Span.Event> events) {
		ArrayNode array = NODES.arrayNode();
		for (Span.Event event : events) {
			ObjectNode node = array.addObject();
			node.put("name", event.getName());
			node.put("timestamp", timestamp(event.getTimeUnixNano()));
			node.set("attributes", OtlpValues.plainAttributes(event.getAttributesList()));
		}
		return array;
	}

	private static ArrayNode links(List<Span.Link> links) {
		ArrayNode array = NODES.arrayNode();
		for (Span.Link link : links) {
			ObjectNode node = array.addObject();
			node.put("trace_id", OtlpValues.hex(link.getTraceId()));
			node.put("span_id", OtlpValues.hex(link.getSpanId()));
			node.set("attributes", OtlpValues.plainAttributes(link.getAttributesList()));
		}
		return array;
	}

	private static String emptyToNull(String text) {
		return text.isEmpty() ? null : text;
	}

	private static Span transactionOf(Span span, Map<String, Span> byId) {
		Set<ByteString> visited = new HashSet<>();
		Span current = span;
		while (visited.add(current.getSpanId())) {
			if (isTransaction(current)) {
				return current;
			}
			Span parent = byId.get(key(current.getTraceId(), current.getParentSpanId()));
			if (parent == null) {
				break;
			}
			current = parent;
		}
		return span;
	}

	private static String key(ByteString traceId, ByteString spanId) {
		return OtlpValues.hex(traceId) + "/" + OtlpValues.hex(spanId);
	}

	private static boolean isTransaction(Span span) {
		return span.getParentSpanId().isEmpty() || (span.getFlags() & REMOTE_PARENT) == REMOTE_PARENT
				|| span.getKind() == Span.SpanKind.SPAN_KIND_SERVER || span.getKind() == Span.SpanKind.SPAN_KIND_CONSUMER;
	}

	private static String op(Span.SpanKind kind) {
		return switch (kind) {
			case SPAN_KIND_UNSPECIFIED, UNRECOGNIZED -> null;
			default -> kind.name().substring("SPAN_KIND_".length()).toLowerCase(Locale.ROOT);
		};
	}

	private static String status(io.opentelemetry.proto.trace.v1.Status status) {
		return switch (status.getCode()) {
			case STATUS_CODE_OK -> "ok";
			case STATUS_CODE_ERROR -> "error";
			case STATUS_CODE_UNSET, UNRECOGNIZED -> "unset";
		};
	}

	private static String timestamp(long unixNano) {
		return unixNano == 0 ? null : Instant.ofEpochSecond(0, unixNano).toString();
	}

	private record Origin(String environment, String release) {
	}

	private record ReceivedSpan(Span span, ObjectNode inherited, Origin origin) {
	}

}
