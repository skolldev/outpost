package dev.outpost.support;

import java.lang.reflect.ParameterizedType;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.util.List;
import java.util.SortedSet;
import java.util.TreeSet;
import tools.jackson.databind.JsonNode;

public final class ResultFields {

	private ResultFields() {
	}

	public static SortedSet<String> declaredBy(Class<?> result) {
		SortedSet<String> paths = new TreeSet<>();
		collect("", result, paths);
		return paths;
	}

	public static SortedSet<String> filledIn(JsonNode result) {
		SortedSet<String> paths = new TreeSet<>();
		collect("", result, paths);
		return paths;
	}

	private static void collect(String path, Type type, SortedSet<String> paths) {
		if (type instanceof ParameterizedType list && list.getRawType() == List.class) {
			collect(path, list.getActualTypeArguments()[0], paths);
		}
		else if (type instanceof Class<?> record && record.isRecord()) {
			for (RecordComponent component : record.getRecordComponents()) {
				paths.add(path + component.getName());
				collect(path + component.getName() + ".", component.getGenericType(), paths);
			}
		}
	}

	private static void collect(String path, JsonNode node, SortedSet<String> paths) {
		if (node.isArray()) {
			node.forEach(element -> collect(path, element, paths));
		}
		else if (node.isObject()) {
			node.properties().stream().filter(field -> !isEmpty(field.getValue())).forEach(field -> {
				paths.add(path + field.getKey());
				collect(path + field.getKey() + ".", field.getValue(), paths);
			});
		}
	}

	private static boolean isEmpty(JsonNode value) {
		return value.isNull() || value.isContainer() && value.isEmpty();
	}

}
