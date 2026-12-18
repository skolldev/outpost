package dev.outpost.pipeline;

import dev.outpost.symbolication.ExceptionChain;
import tools.jackson.databind.JsonNode;

final class EventFields {

	private EventFields() {
	}

	static String message(JsonNode event) {
		JsonNode logentry = event.path("logentry");
		if (logentry.hasNonNull("formatted")) {
			return logentry.get("formatted").asString();
		}
		if (logentry.hasNonNull("message")) {
			return logentry.get("message").asString();
		}
		JsonNode message = event.get("message");
		if (message == null) {
			return null;
		}
		if (message.isObject()) {
			return message.hasNonNull("formatted") ? message.get("formatted").asString()
					: message.path("message").asString(null);
		}
		return message.asString(null);
	}

	static JsonNode primaryException(JsonNode event) {
		JsonNode exceptions = ExceptionChain.of(event);
		return exceptions.isEmpty() ? null : exceptions.get(exceptions.size() - 1);
	}
}
