package dev.outpost.db;

import java.util.Map;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

public final class StorableText {

	private static final char NUL = '\0';

	private static final char REPLACEMENT = '\uFFFD';

	private StorableText() {
	}

	public static String withoutNul(String text) {
		return text.replace(NUL, REPLACEMENT);
	}

	public static JsonNode withoutNul(JsonNode node) {
		return containsNul(node) ? replaced(node) : node;
	}

	private static boolean containsNul(JsonNode node) {
		if (node.isString()) {
			return containsNul(node.stringValue());
		}
		if (node.isObject()) {
			for (Map.Entry<String, JsonNode> property : node.properties()) {
				if (containsNul(property.getKey()) || containsNul(property.getValue())) {
					return true;
				}
			}
			return false;
		}
		for (JsonNode element : node) {
			if (containsNul(element)) {
				return true;
			}
		}
		return false;
	}

	private static boolean containsNul(String text) {
		return text.indexOf(NUL) >= 0;
	}

	private static JsonNode replaced(JsonNode node) {
		if (node.isString()) {
			return JsonNodeFactory.instance.stringNode(withoutNul(node.stringValue()));
		}
		if (node.isObject()) {
			ObjectNode object = JsonNodeFactory.instance.objectNode();
			node.properties().forEach(property -> object.set(withoutNul(property.getKey()), replaced(property.getValue())));
			return object;
		}
		if (node.isArray()) {
			ArrayNode array = JsonNodeFactory.instance.arrayNode();
			node.forEach(element -> array.add(replaced(element)));
			return array;
		}
		return node;
	}

}
