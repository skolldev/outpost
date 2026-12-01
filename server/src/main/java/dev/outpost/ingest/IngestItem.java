package dev.outpost.ingest;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.List;

public sealed interface IngestItem {

	long projectId();

	Instant receivedAt();

	record ErrorEvent(long projectId, Instant receivedAt, JsonNode event,
			List<Attachment> attachments) implements IngestItem {
	}

	sealed interface ItemArray<S extends ItemArray<S>> extends IngestItem {

		JsonNode payload();

		S slice(int from, int to);

		default int itemCount() {
			JsonNode items = payload().path("items");
			return items.isArray() ? items.size() : 0;
		}
	}

	record LogBatch(long projectId, Instant receivedAt, JsonNode payload) implements ItemArray<LogBatch> {

		@Override
		public LogBatch slice(int from, int to) {
			return new LogBatch(projectId, receivedAt, sliceItems(payload, from, to));
		}
	}

	record TransactionEvent(long projectId, Instant receivedAt, JsonNode payload) implements IngestItem {
	}

	record SpanBatch(long projectId, Instant receivedAt, JsonNode payload) implements ItemArray<SpanBatch> {

		@Override
		public SpanBatch slice(int from, int to) {
			return new SpanBatch(projectId, receivedAt, sliceItems(payload, from, to));
		}
	}

	record Attachment(String filename, String contentType, byte[] content) {
	}

	private static JsonNode sliceItems(JsonNode payload, int from, int to) {
		ObjectNode slice = JsonNodeFactory.instance.objectNode();
		for (var property : payload.properties()) {
			if (!property.getKey().equals("items")) {
				slice.set(property.getKey(), property.getValue());
			}
		}
		ArrayNode items = slice.putArray("items");
		JsonNode source = payload.path("items");
		for (int i = from; i < to; i++) {
			items.add(source.get(i));
		}
		return slice;
	}
}
