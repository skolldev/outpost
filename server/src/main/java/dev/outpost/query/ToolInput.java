package dev.outpost.query;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.json.JsonMapper;

record ToolInput<T>(String name, @Nullable String whatToPass, Function<ToolArguments, @Nullable T> defaultValue,
		Map<String, Object> schema, Function<Object, T> reader) {

	private static final Pattern WHOLE_NUMBER = Pattern.compile("-?\\d{1,19}");

	private static final Pattern TRACE_ID = Pattern.compile("[0-9a-f]{32}");

	private static final Pattern EVENT_ID = Pattern
		.compile("(\\p{XDigit}{8})-?(\\p{XDigit}{4})-?(\\p{XDigit}{4})-?(\\p{XDigit}{4})-?(\\p{XDigit}{12})");

	static ToolInput<String> text(String name) {
		return declare(name, "string", value -> string(name, value));
	}

	static ToolInput<List<String>> texts(String name) {
		return declare(name, "array", value -> strings(name, value)).with("items", Map.of("type", "string"));
	}

	static ToolInput<String> oneOf(String name, Collection<String> values) {
		return declare(name, "string", value -> {
			String chosen = string(name, value);
			if (!values.contains(chosen)) {
				throw new RefusedInputException(
						name + " must be one of " + String.join(", ", values) + "; got '" + chosen + "'.");
			}
			return chosen;
		}).with("enum", List.copyOf(values));
	}

	static ToolInput<Integer> between(String name, int minimum, int maximum) {
		return declare(name, "integer", value -> {
			String expected = "an integer from " + minimum + " to " + maximum;
			long number = wholeNumber(name, expected, value);
			if (number < minimum || number > maximum) {
				throw wrongType(name, expected, value);
			}
			return (int) number;
		}).with("minimum", minimum).with("maximum", maximum);
	}

	static ToolInput<Long> id(String name) {
		return declare(name, "integer", value -> wholeNumber(name, "an integer", value));
	}

	static ToolInput<String> traceId() {
		return declare("trace_id", "string", value -> {
			String supplied = string("trace_id", value);
			String traceId = supplied.toLowerCase(Locale.ROOT);
			if (!TRACE_ID.matcher(traceId).matches()) {
				throw new RefusedInputException("trace_id must be 32 hex characters; got '" + supplied + "'.");
			}
			return traceId;
		});
	}

	static ToolInput<UUID> eventId() {
		return declare("event_id", "string", value -> {
			String supplied = string("event_id", value);
			Matcher eventId = EVENT_ID.matcher(supplied);
			if (!eventId.matches()) {
				throw new RefusedInputException("event_id must be a UUID: 32 hex characters, with or without dashes; "
						+ "got '" + supplied + "'.");
			}
			return UUID.fromString(eventId.replaceFirst("$1-$2-$3-$4-$5"));
		});
	}

	ToolInput<T> describedAs(String description) {
		return with("description", description);
	}

	ToolInput<T> required(String whatToPass) {
		return new ToolInput<>(name, whatToPass, defaultValue, schema, reader);
	}

	boolean isRequired() {
		return whatToPass != null;
	}

	ToolInput<T> withDefault(T value) {
		return new ToolInput<>(name, whatToPass, arguments -> value, with("default", value).schema(), reader);
	}

	ToolInput<T> withoutDefaultWhenSupplied(ToolInput<?> other) {
		return new ToolInput<>(name, whatToPass, arguments -> arguments.omits(other) ? defaultValue.apply(arguments) : null,
				schema, reader);
	}

	private ToolInput<T> with(String keyword, Object value) {
		Map<String, Object> extended = new LinkedHashMap<>(schema);
		extended.put(keyword, value);
		return new ToolInput<>(name, whatToPass, defaultValue, extended, reader);
	}

	@Nullable
	T read(@Nullable Object value) {
		if (!omitted(value)) {
			return reader.apply(value);
		}
		if (isRequired()) {
			throw new RefusedInputException(name + " is required: " + whatToPass + ".");
		}
		return null;
	}

	private static <T> ToolInput<T> declare(String name, String type, Function<Object, T> reader) {
		return new ToolInput<>(name, null, arguments -> null, Map.of("type", type), reader);
	}

	private static boolean omitted(@Nullable Object value) {
		return value == null || value instanceof String text && text.isBlank()
				|| value instanceof Collection<?> items && items.isEmpty();
	}

	private static String string(String name, Object value) {
		if (!(value instanceof String text)) {
			throw wrongType(name, "a string", value);
		}
		return withoutNul(name, text).strip();
	}

	private static List<String> strings(String name, Object value) {
		String expected = "a list of strings, such as [\"shop\"]";
		if (value instanceof String text) {
			String item = withoutNul(name, text).strip();
			if (item.startsWith("[") || item.startsWith("{")) {
				throw wrongType(name, expected, value);
			}
			return List.of(item);
		}
		if (!(value instanceof Collection<?> items)) {
			throw wrongType(name, expected, value);
		}
		List<String> strings = new ArrayList<>();
		for (Object item : items) {
			if (!(item instanceof String text) || text.isBlank()) {
				throw wrongType(name, expected, value);
			}
			strings.add(withoutNul(name, text).strip());
		}
		return strings;
	}

	private static String withoutNul(String name, String text) {
		if (text.indexOf('\0') >= 0) {
			throw new RefusedInputException(
					name + " contains a NUL character, which no stored value can hold; remove it.");
		}
		return text;
	}

	private static long wholeNumber(String name, String expected, Object value) {
		String digits = value.toString().strip();
		if (!(value instanceof Number) && !WHOLE_NUMBER.matcher(digits).matches()) {
			throw wrongType(name, expected, value);
		}
		try {
			return new BigDecimal(digits).longValueExact();
		}
		catch (ArithmeticException | NumberFormatException e) {
			throw wrongType(name, expected, value);
		}
	}

	private static RefusedInputException wrongType(String name, String expected, Object value) {
		return new RefusedInputException(
				name + " must be " + expected + "; got " + JsonMapper.shared().writeValueAsString(value) + ".");
	}

}
