package dev.outpost.query;

import java.util.List;
import org.jspecify.annotations.Nullable;

record TransactionFilter(@Nullable List<Long> project, @Nullable List<String> environment, @Nullable String release,
		@Nullable String text, @Nullable String name, Op op, @Nullable Double minDuration,
		@Nullable Double maxDuration, TimeWindow window) {

	sealed interface Op {

		Op ANY = new Any();

		Op NONE = new None();

		static Op orNone(@Nullable String op) {
			return blank(op) ? NONE : new Exactly(op);
		}

		static Op chosen(@Nullable String op, boolean none) {
			if (none && !blank(op)) {
				throw new IllegalArgumentException("Choose an op or no op, not both.");
			}
			return none ? NONE : blank(op) ? ANY : new Exactly(op);
		}

		record Any() implements Op {
		}

		record None() implements Op {
		}

		record Exactly(String value) implements Op {
		}
	}

	static TransactionFilter of(@Nullable List<Long> project, @Nullable List<String> environment,
			@Nullable String release, TimeWindow window) {
		return new TransactionFilter(project, environment, release, null, null, Op.ANY, null, null, window);
	}

	TransactionFilter containing(@Nullable String text) {
		return new TransactionFilter(project, environment, release, text, name, op, minDuration, maxDuration, window);
	}

	TransactionFilter named(@Nullable String name, Op op) {
		return new TransactionFilter(project, environment, release, text, name, op, minDuration, maxDuration, window);
	}

	TransactionFilter inGroup(String name, @Nullable String op) {
		return named(name, Op.orNone(op));
	}

	TransactionFilter lasting(@Nullable Double minDuration, @Nullable Double maxDuration) {
		return new TransactionFilter(project, environment, release, text, name, op, minDuration, maxDuration, window);
	}

	void appendTo(StringBuilder sql, List<Object> params) {
		appendTo(sql, "", params);
	}

	void appendTo(StringBuilder sql, String alias, List<Object> params) {
		String prefix = alias.isEmpty() ? "" : alias + ".";
		QuerySupport.appendInClause(sql, prefix + "project_id", project, params);
		QuerySupport.appendInClause(sql, prefix + "environment", environment, params);
		if (!blank(release)) {
			sql.append(" AND ").append(prefix).append("release = ?");
			params.add(release);
		}
		if (!blank(text)) {
			sql.append(" AND ").append(prefix).append("name ILIKE ?");
			params.add(QuerySupport.containing(text));
		}
		if (!blank(name)) {
			sql.append(" AND ").append(prefix).append("name = ?");
			params.add(name);
		}
		switch (op) {
			case Op.Any any -> {
			}
			case Op.None none -> sql.append(" AND ").append(prefix).append("op IS NULL");
			case Op.Exactly exactly -> {
				sql.append(" AND ").append(prefix).append("op = ?");
				params.add(exactly.value());
			}
		}
		if (minDuration != null) {
			sql.append(" AND ").append(prefix).append("duration_ms >= ?");
			params.add(minDuration);
		}
		if (maxDuration != null) {
			sql.append(" AND ").append(prefix).append("duration_ms <= ?");
			params.add(maxDuration);
		}
		window.appendTo(sql, prefix + "start_ts", params);
	}

	private static boolean blank(@Nullable String value) {
		return value == null || value.isBlank();
	}
}
