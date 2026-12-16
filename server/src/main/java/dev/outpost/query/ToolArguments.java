package dev.outpost.query;

import java.util.Map;
import org.jspecify.annotations.Nullable;

record ToolArguments(Map<String, Object> supplied) {

	@Nullable
	@SuppressWarnings("unchecked")
	<T> T get(ToolInput<T> input) {
		Object value = supplied.get(input.name());
		return value == null ? input.defaultValue().apply(this) : (T) value;
	}

	boolean omits(ToolInput<?> input) {
		return !supplied.containsKey(input.name());
	}

}
