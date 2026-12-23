package dev.outpost.query;

import java.util.Optional;
import java.util.OptionalLong;
import java.util.Set;
import java.util.TreeSet;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;

final class EventFieldReader {

	private final Set<String> unreadable = new TreeSet<>();

	Set<String> unreadable() {
		return unreadable;
	}

	ArrayNode list(JsonNode parent, String field) {
		return list(field, parent.path(field));
	}

	ArrayNode values(JsonNode event, String field) {
		JsonNode sent = event.path(field);
		JsonNode wrapped = sent.path("values");
		return list(field, wrapped.isMissingNode() ? sent : wrapped);
	}

	private ArrayNode list(String field, JsonNode value) {
		boolean holdsNothing = isAbsent(value) || (value.isContainer() && value.isEmpty());
		if (!value.isArray() && !holdsNothing) {
			unreadable.add(field);
		}
		return listOrEmpty(value);
	}

	static ArrayNode listOrEmpty(JsonNode value) {
		return value instanceof ArrayNode list ? list : JsonNodeFactory.instance.arrayNode();
	}

	@Nullable
	Boolean flag(JsonNode parent, String field) {
		JsonNode value = parent.path(field);
		if (isAbsent(value)) {
			return null;
		}
		Optional<Boolean> flag = value.asBooleanOpt();
		if (flag.isEmpty()) {
			unreadable.add(field);
		}
		return flag.orElse(null);
	}

	@Nullable
	Long number(JsonNode parent, String field) {
		JsonNode value = parent.path(field);
		if (isAbsent(value)) {
			return null;
		}
		OptionalLong number = value.isNumber() ? value.asLongOpt() : OptionalLong.empty();
		if (number.isEmpty()) {
			unreadable.add(field);
			return null;
		}
		return number.getAsLong();
	}

	private static boolean isAbsent(JsonNode value) {
		return value.isNull() || value.isMissingNode();
	}

}
