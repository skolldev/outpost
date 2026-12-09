package dev.outpost.query;

import dev.outpost.pipeline.ProcessedLog;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;

record LogAttributeFilter(String key, @Nullable String value, List<JsonNode> candidates, boolean excluded) {

	private static final Pattern JSON_NUMBER = Pattern.compile("-?(0|[1-9]\\d*)(\\.\\d+)?([eE][+-]?\\d+)?");

	private static final int NUMERIC_MAX_INTEGER_DIGITS = 131_072;

	private static final int NUMERIC_MAX_FRACTION_DIGITS = 16_383;

	static List<LogAttributeFilter> parse(@Nullable List<String> attr) {
		return parse(attr, false);
	}

	static List<LogAttributeFilter> parseExcluded(@Nullable List<String> attrNot) {
		return parse(attrNot, true);
	}

	private static List<LogAttributeFilter> parse(@Nullable List<String> raw, boolean excluded) {
		if (raw == null) {
			return List.of();
		}
		return raw.stream().filter(a -> a != null && !a.isBlank()).<LogAttributeFilter>mapMulti((a, filters) -> {
			int eq = a.indexOf('=');
			if (eq >= 0) {
				filters.accept(of(a.substring(0, eq), a.substring(eq + 1), excluded));
			}
			else if (!excluded) {
				filters.accept(of(a, null, false));
			}
		}).toList();
	}

	private static LogAttributeFilter of(String key, @Nullable String value, boolean excluded) {
		return new LogAttributeFilter(key, value, value == null ? List.of() : candidates(value), excluded);
	}

	void appendSql(StringBuilder sql, List<Object> params) {
		if (value == null) {
			sql.append(" AND jsonb_exists(attributes, ?)");
			params.add(key);
			return;
		}
		sql.append(excluded ? " AND NOT (" : " AND (");
		for (int i = 0; i < candidates.size(); i++) {
			sql.append(i == 0 ? "" : " OR ").append("attributes @> ?::jsonb");
			params.add(JsonNodeFactory.instance.objectNode().set(key, candidates.get(i)).toString());
		}
		sql.append(")");
	}

	boolean matches(ProcessedLog record) {
		JsonNode attribute = record.attributes().get(key);
		if (value == null) {
			return attribute != null && !attribute.isNull();
		}
		return excluded != (attribute != null
				&& candidates.stream().anyMatch(candidate -> sameScalar(attribute, candidate)));
	}

	private static List<JsonNode> candidates(String value) {
		List<JsonNode> candidates = new ArrayList<>();
		BigDecimal number = storableNumber(value);
		if (number != null) {
			candidates.add(JsonNodeFactory.instance.numberNode(number));
		}
		else if (value.equals("true") || value.equals("false")) {
			candidates.add(JsonNodeFactory.instance.booleanNode(Boolean.parseBoolean(value)));
		}
		candidates.add(JsonNodeFactory.instance.stringNode(value));
		return List.copyOf(candidates);
	}

	private static @Nullable BigDecimal storableNumber(String value) {
		if (!JSON_NUMBER.matcher(value).matches()) {
			return null;
		}
		BigDecimal number;
		try {
			number = new BigDecimal(value);
		}
		catch (NumberFormatException e) {
			return null;
		}
		long integerDigits = (long) number.precision() - number.scale();
		return integerDigits <= NUMERIC_MAX_INTEGER_DIGITS && number.scale() <= NUMERIC_MAX_FRACTION_DIGITS ? number
				: null;
	}

	private static boolean sameScalar(JsonNode attribute, JsonNode candidate) {
		if (attribute.isNumber() && candidate.isNumber()) {
			return attribute.decimalValue().compareTo(candidate.decimalValue()) == 0;
		}
		return attribute.getNodeType() == candidate.getNodeType() && attribute.equals(candidate);
	}
}
