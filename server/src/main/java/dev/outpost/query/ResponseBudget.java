package dev.outpost.query;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.function.IntFunction;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

record ResponseBudget(ObjectMapper mapper) {

	static final int MAX_BYTES = 20_000;

	static final int READABLE_CHARS = 500;

	private static final int LONGER_THAN_ANY_ID_OR_TIME = 64;

	private static final String NOT_RETRIEVABLE = ", not retrievable";

	private static final String NEXT_CURSOR = "next_cursor";

	private static final Pattern CUT = Pattern.compile("…\\[\\+(\\d{1,9}) chars(, not retrievable)?]$");

	<R, A> A page(List<R> rows, int limit, Function<List<R>, A> answer) {
		int available = Math.min(rows.size(), limit);
		return answer.apply(rows.subList(0, most(Math.min(1, available), available,
				returned -> answer.apply(rows.subList(0, returned)))));
	}

	int most(int fewest, int available, IntFunction<?> answer) {
		if (holds(answer.apply(available))) {
			return available;
		}
		int fitting = fewest;
		int tooMany = available;
		while (tooMany - fitting > 1) {
			int middle = (fitting + tooMany) / 2;
			if (holds(answer.apply(middle))) {
				fitting = middle;
			}
			else {
				tooMany = middle;
			}
		}
		return fitting;
	}

	static <R> List<R> share(List<R> rows, int percent) {
		return rows.subList(0, Math.ceilDiv(rows.size() * percent, 100));
	}

	boolean holds(Object answer) {
		return bytes(answer) <= MAX_BYTES;
	}

	int bytes(Object value) {
		return mapper.writeValueAsBytes(value).length;
	}

	JsonNode withReadableText(Object answer) {
		return cut(mapper.valueToTree(answer), READABLE_CHARS, "", Set.of());
	}

	String write(Object answer, Set<String> fieldsAnotherToolReturnsWhole) {
		String whole = mapper.writeValueAsString(answer);
		if (whole.getBytes(StandardCharsets.UTF_8).length <= MAX_BYTES) {
			return whole;
		}
		JsonNode tree = mapper.readTree(whole);
		int longest = most(LONGER_THAN_ANY_ID_OR_TIME, whole.length(),
				chars -> cut(tree, chars, "", fieldsAnotherToolReturnsWhole));
		return mapper.writeValueAsString(cut(tree, longest, "", fieldsAnotherToolReturnsWhole));
	}

	@Nullable
	static String cut(@Nullable String text, int max) {
		return cut(text, max, NOT_RETRIEVABLE);
	}

	@Nullable
	static String cutOfWhatAnotherToolReturns(@Nullable String text, int max) {
		return cut(text, max, "");
	}

	static JsonNode cutStrings(JsonNode value, int max) {
		return cut(value, max, "", Set.of());
	}

	private static JsonNode cut(JsonNode node, int max, String field, Set<String> returnedElsewhere) {
		if (node.isString() && !field.equals(NEXT_CURSOR)) {
			return JsonNodeFactory.instance.stringNode(cut(node.asString(), max, whereTheRestIs(field, returnedElsewhere)));
		}
		if (node.isArray()) {
			ArrayNode items = JsonNodeFactory.instance.arrayNode();
			node.forEach(item -> items.add(cut(item, max, field, returnedElsewhere)));
			return items;
		}
		if (node.isObject()) {
			ObjectNode fields = JsonNodeFactory.instance.objectNode();
			for (Map.Entry<String, JsonNode> entry : node.properties()) {
				fields.set(cut(entry.getKey(), max), cut(entry.getValue(), max, entry.getKey(), returnedElsewhere));
			}
			return fields;
		}
		return node;
	}

	private static String whereTheRestIs(String field, Set<String> returnedElsewhere) {
		return returnedElsewhere.contains(field) ? "" : NOT_RETRIEVABLE;
	}

	@Nullable
	private static String cut(@Nullable String text, int max, String whereTheRestIs) {
		if (text == null || text.length() <= max) {
			return text;
		}
		Matcher earlierCut = CUT.matcher(text);
		boolean cutBefore = earlierCut.find();
		int length = cutBefore ? earlierCut.start() + Integer.parseInt(earlierCut.group(1)) : text.length();
		int kept = Math.min(max, cutBefore ? earlierCut.start() : text.length());
		if (kept > 0 && Character.isHighSurrogate(text.charAt(kept - 1))) {
			kept--;
		}
		boolean lostBefore = cutBefore && earlierCut.group(2) != null;
		return text.substring(0, kept) + "…[+" + (length - kept) + " chars"
				+ (lostBefore ? NOT_RETRIEVABLE : whereTheRestIs) + "]";
	}

}
