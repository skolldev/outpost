package dev.outpost.ingest;

import tools.jackson.databind.JsonNode;
public final class Envelope {

	private Envelope() {
	}

	public enum ItemKind {
		EVENT, LOG, TRANSACTION, SPAN, ATTACHMENT, CLIENT_REPORT, OTHER
	}

	public record Item(JsonNode header, byte[] payload) {

		public ItemKind kind() {
			JsonNode type = header.get("type");
			return switch (type == null ? "" : type.asString()) {
				case "event" -> ItemKind.EVENT;
				case "log" -> ItemKind.LOG;
				case "transaction" -> ItemKind.TRANSACTION;
				case "span" -> ItemKind.SPAN;
				case "attachment" -> ItemKind.ATTACHMENT;
				case "client_report" -> ItemKind.CLIENT_REPORT;
				default -> ItemKind.OTHER;
			};
		}

		IngestMetrics.Signal signal() {
			return switch (kind()) {
				case EVENT -> IngestMetrics.Signal.ERROR;
				case LOG -> IngestMetrics.Signal.LOG;
				case TRANSACTION -> IngestMetrics.Signal.TRANSACTION;
				case SPAN -> IngestMetrics.Signal.SPAN;
				case ATTACHMENT, CLIENT_REPORT, OTHER -> null;
			};
		}
	}

	public record SignalItem(IngestMetrics.Signal signal, JsonNode payload) {
	}
}
