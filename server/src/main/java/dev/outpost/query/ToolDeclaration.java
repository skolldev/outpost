package dev.outpost.query;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;

record ToolDeclaration(String name, String description, List<ToolInput<?>> inputs) {

	static ToolDeclaration of(String name, String description, ToolInput<?>... inputs) {
		return new ToolDeclaration(name, description, List.of(inputs));
	}

	Map<String, Object> inputSchema() {
		Map<String, Object> properties = new LinkedHashMap<>();
		inputs.forEach(input -> properties.put(input.name(), input.schema()));
		List<String> required = inputs.stream().filter(ToolInput::isRequired).map(ToolInput::name).toList();
		Map<String, Object> schema = new LinkedHashMap<>();
		schema.put("type", "object");
		schema.put("properties", properties);
		if (!required.isEmpty()) {
			schema.put("required", required);
		}
		schema.put("additionalProperties", false);
		return schema;
	}

	ToolArguments read(Map<String, Object> arguments) {
		arguments.keySet().forEach(this::requireKnown);
		Map<String, Object> supplied = new HashMap<>();
		for (ToolInput<?> input : inputs) {
			Object value = input.read(arguments.get(input.name()));
			if (value != null) {
				supplied.put(input.name(), value);
			}
		}
		return new ToolArguments(supplied);
	}

	private void requireKnown(@Nullable String supplied) {
		if (inputs.stream().noneMatch(input -> input.name().equals(supplied))) {
			String accepted = inputs.isEmpty() ? " takes no inputs."
					: inputs.stream().map(ToolInput::name).collect(Collectors.joining(", ", " takes: ", "."));
			throw new RefusedInputException("Unknown input '" + supplied + "'. " + name + accepted);
		}
	}

}
