package dev.outpost.pipeline;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import java.util.Map;

final class Attributes {

	private Attributes() {
	}

	static ObjectNode flatten(JsonNode attributes) {
		ObjectNode flat = JsonNodeFactory.instance.objectNode();
		if (attributes != null && attributes.isObject()) {
			for (Map.Entry<String, JsonNode> attribute : attributes.properties()) {
				JsonNode value = attribute.getValue();
				flat.set(attribute.getKey(), value.isObject() && value.has("value") ? value.get("value") : value);
			}
		}
		return flat;
	}

	static String text(ObjectNode attributes, String key) {
		JsonNode value = attributes.get(key);
		return value != null && !value.isNull() && !value.asString().isBlank() ? value.asString() : null;
	}
}
