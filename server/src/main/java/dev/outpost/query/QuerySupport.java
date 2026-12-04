package dev.outpost.query;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import java.util.Collection;
import java.util.Collections;
import java.util.List;

final class QuerySupport {

	private QuerySupport() {
	}

	static String placeholders(int n) {
		return String.join(",", Collections.nCopies(n, "?"));
	}

	static void appendInClause(StringBuilder sql, String column, Collection<?> values, List<Object> params) {
		if (values == null || values.isEmpty()) {
			return;
		}
		sql.append(" AND ").append(column).append(" IN (").append(placeholders(values.size())).append(")");
		params.addAll(values);
	}

	static String containing(String text) {
		return "%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
	}

	static JsonNode parseJson(ObjectMapper mapper, String json) {
		try {
			return mapper.readTree(json);
		}
		catch (Exception e) {
			return mapper.createObjectNode();
		}
	}
}
