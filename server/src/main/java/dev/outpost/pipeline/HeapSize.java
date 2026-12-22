package dev.outpost.pipeline;

import java.util.Map;
import tools.jackson.databind.JsonNode;

final class HeapSize {

	static final int ROW = 400;

	private static final int STRING = 56;

	private static final int NUMBER = 24;

	private static final int CONTAINER = 160;

	private static final int PROPERTY = 48;

	private static final int ELEMENT = 8;

	private HeapSize() {
	}

	static long of(String text) {
		return text == null ? 0 : STRING + text.length();
	}

	static long of(JsonNode node) {
		if (node == null) {
			return 0;
		}
		if (node.isString()) {
			return of(node.stringValue());
		}
		if (!node.isContainer()) {
			return NUMBER;
		}
		long bytes = CONTAINER;
		if (node.isObject()) {
			for (Map.Entry<String, JsonNode> property : node.properties()) {
				bytes += PROPERTY + of(property.getValue());
			}
			return bytes;
		}
		for (JsonNode element : node) {
			bytes += ELEMENT + of(element);
		}
		return bytes;
	}

}
