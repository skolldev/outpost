package dev.outpost.query;

import dev.outpost.pipeline.ProcessedLog;
import java.util.List;
import java.util.Locale;
import java.util.stream.Stream;
import org.jspecify.annotations.Nullable;

record LogRecordFilter(@Nullable List<Long> project, @Nullable List<String> environment, @Nullable List<String> level,
		@Nullable String traceId, @Nullable String release, @Nullable String text, List<LogAttributeFilter> attributes,
		TimeWindow window) {

	static LogRecordFilter of(@Nullable List<Long> project, @Nullable List<String> environment,
			@Nullable List<String> level, @Nullable String traceId, @Nullable String release, @Nullable String text,
			@Nullable List<String> attr, @Nullable List<String> attrNot, TimeWindow window) {
		return new LogRecordFilter(project, environment, level, traceId, release, text,
				Stream.concat(LogAttributeFilter.parse(attr).stream(), LogAttributeFilter.parseExcluded(attrNot).stream())
					.toList(),
				window);
	}

	static LogRecordFilter inEnvironment(long project, String environment, TimeWindow window) {
		return new LogRecordFilter(List.of(project), List.of(environment), null, null, null, null, List.of(), window);
	}

	LogRecordFilter withoutAttribute(String key) {
		return new LogRecordFilter(project, environment, level, traceId, release, text,
				attributes.stream().filter(attribute -> !attribute.key().equals(key)).toList(), window);
	}

	LogRecordFilter atAnyLevel() {
		return new LogRecordFilter(project, environment, null, traceId, release, text, attributes, window);
	}

	void appendTo(StringBuilder sql, List<Object> params) {
		QuerySupport.appendInClause(sql, "project_id", project, params);
		QuerySupport.appendInClause(sql, "environment", environment, params);
		QuerySupport.appendInClause(sql, "level", level, params);
		if (!blank(traceId)) {
			sql.append(" AND trace_id = ?");
			params.add(traceId);
		}
		if (!blank(release)) {
			sql.append(" AND release = ?");
			params.add(release);
		}
		if (!blank(text)) {
			sql.append(" AND body ILIKE ?");
			params.add(QuerySupport.containing(text));
		}
		for (LogAttributeFilter attribute : attributes) {
			attribute.appendSql(sql, params);
		}
		window.appendTo(sql, "\"timestamp\"", params);
	}

	boolean matches(ProcessedLog record) {
		return (project == null || project.isEmpty() || project.contains(record.projectId()))
				&& (environment == null || environment.isEmpty() || environment.contains(record.environment()))
				&& (level == null || level.isEmpty() || level.contains(record.level()))
				&& (blank(traceId) || traceId.equals(record.traceId()))
				&& (blank(release) || release.equals(record.release()))
				&& (blank(text) || record.body().toLowerCase(Locale.ROOT).contains(text.toLowerCase(Locale.ROOT)))
				&& attributes.stream().allMatch(attribute -> attribute.matches(record))
				&& window.contains(record.timestamp());
	}

	private static boolean blank(@Nullable String value) {
		return value == null || value.isBlank();
	}
}
