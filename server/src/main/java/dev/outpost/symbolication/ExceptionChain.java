package dev.outpost.symbolication;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;

public final class ExceptionChain {

	private ExceptionChain() {
	}

	public static ArrayNode of(JsonNode event) {
		JsonNode exception = event.path("exception");
		JsonNode chain = exception.isArray() ? exception : exception.path("values");
		return chain instanceof ArrayNode exceptions ? exceptions : JsonNodeFactory.instance.arrayNode();
	}
}
