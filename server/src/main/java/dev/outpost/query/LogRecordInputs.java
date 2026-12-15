package dev.outpost.query;

import dev.outpost.db.PartitionManager;
import java.time.Instant;
import java.util.List;

final class LogRecordInputs {

	static final ToolInput<List<String>> PROJECT_SLUGS = ToolInput.texts("project_slugs", "Slugs from list_projects.");

	static final ToolInput<List<String>> ENVIRONMENTS = ToolInput.texts("environments",
			"Environment Names from list_projects.");

	static final ToolInput<List<String>> LEVELS = ToolInput.texts("levels", "Exact text as sent, such as error, warn.");

	static final ToolInput<String> TRACE_ID = ToolInput.traceId("32 hex characters.");

	static final ToolInput<String> RELEASE = ToolInput.text("release",
			"Exact version from list_projects, such as shop@1.4.2.");

	static final ToolInput<String> BODY_CONTAINS = ToolInput.text("body_contains", "Case-insensitive substring.");

	static final ToolInput<List<String>> ATTRIBUTE_FILTERS = ToolInput.texts("attribute_filters",
			"key=value, or key to require it.");

	static final ToolInput<List<String>> EXCLUDED_ATTRIBUTE_VALUES = ToolInput.texts("excluded_attribute_values",
			"key=value; records lacking the key stay.");

	static final ToolInput<String> FROM = ToolInput
		.text("from", "ISO-8601 instant, or a duration back from `to` such as PT1H.")
		.withDefault(ToolSupport.DEFAULT_FROM);

	static final ToolInput<String> TO = ToolInput.text("to", "Defaults to now.");

	private LogRecordInputs() {
	}

	static ToolSupport.Window window(ToolArguments arguments, Instant now, PartitionManager partitions) {
		if (arguments.get(TRACE_ID) == null || !arguments.omits(FROM)) {
			return ToolSupport.window(arguments, FROM, TO, now);
		}
		Instant upper = ToolSupport.windowEnd(arguments, TO, now);
		Instant oldestKept = partitions.earliestPartitionStart(PartitionManager.LOG_RECORD).orElse(upper);
		return new ToolSupport.Window((oldestKept.isBefore(upper) ? oldestKept : upper).toString(), upper.toString());
	}

	static LogRecordFilter filter(ToolArguments arguments, ToolSupport support, ToolSupport.Projects projects,
			ToolSupport.Window window) {
		List<Long> projectIds = projects.resolve(arguments.get(PROJECT_SLUGS));
		support.requireKnownEnvironments(arguments.get(ENVIRONMENTS));
		support.requireKnownRelease(arguments.get(RELEASE));
		return LogRecordFilter.of(projectIds, arguments.get(ENVIRONMENTS), arguments.get(LEVELS),
				arguments.get(TRACE_ID), arguments.get(RELEASE), arguments.get(BODY_CONTAINS),
				arguments.get(ATTRIBUTE_FILTERS), arguments.get(EXCLUDED_ATTRIBUTE_VALUES), window.timeWindow());
	}

}
