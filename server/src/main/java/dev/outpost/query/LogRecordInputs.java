package dev.outpost.query;

import dev.outpost.db.PartitionManager;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;

final class LogRecordInputs {

	static final ToolInput<List<String>> LEVELS = ToolInput.texts("levels")
		.describedAs("Exact text as sent, such as error, warn.");

	static final ToolInput<String> TRACE_ID = ToolInput.traceId();

	static final ToolInput<String> FROM = CommonInputs.FROM.withoutDefaultWhenSupplied(TRACE_ID);

	static final ToolInput<String> BODY_CONTAINS = ToolInput.text("body_contains");

	static final ToolInput<List<String>> ATTRIBUTE_FILTERS = ToolInput.texts("attribute_filters")
		.describedAs("key=value, or key to require it.");

	static final ToolInput<List<String>> EXCLUDED_ATTRIBUTE_VALUES = ToolInput.texts("excluded_attribute_values")
		.describedAs("key=value; records lacking the key stay.");

	private LogRecordInputs() {
	}

	static ToolSupport.Window window(ToolArguments arguments, Instant now, PartitionManager partitions) {
		if (arguments.get(FROM) != null) {
			return ToolSupport.window(arguments, FROM, CommonInputs.TO, now);
		}
		Instant upper = ToolSupport.windowEnd(arguments, CommonInputs.TO, now);
		Instant oldestKept = partitions.earliestPartitionStart(PartitionManager.LOG_RECORD).orElse(upper);
		return new ToolSupport.Window((oldestKept.isBefore(upper) ? oldestKept : upper).toString(), upper.toString());
	}

	static LogRecordFilter filter(ToolArguments arguments, ToolSupport support, ToolSupport.Projects projects,
			ToolSupport.Window window) {
		requireUsableAttributeFilters(arguments);
		List<Long> projectIds = projects.resolve(arguments.get(CommonInputs.PROJECT_SLUGS));
		support.requireKnownEnvironments(arguments.get(CommonInputs.ENVIRONMENTS));
		support.requireKnownRelease(arguments.get(CommonInputs.RELEASE));
		return LogRecordFilter.of(projectIds, arguments.get(CommonInputs.ENVIRONMENTS), arguments.get(LEVELS),
				arguments.get(TRACE_ID), arguments.get(CommonInputs.RELEASE), arguments.get(BODY_CONTAINS),
				arguments.get(ATTRIBUTE_FILTERS), arguments.get(EXCLUDED_ATTRIBUTE_VALUES), window.timeWindow());
	}

	private static void requireUsableAttributeFilters(ToolArguments arguments) {
		Set<String> matched = new HashSet<>();
		for (String entry : entries(arguments, ATTRIBUTE_FILTERS)) {
			String key = key(entry);
			if (key.isBlank()) {
				throw malformed(ATTRIBUTE_FILTERS, entry, "key=value or key");
			}
			if (!matched.add(key)) {
				throw new RefusedInputException(
						"attribute_filters names '" + key + "' twice. A key takes one value to match.");
			}
		}
		for (String entry : entries(arguments, EXCLUDED_ATTRIBUTE_VALUES)) {
			String key = key(entry);
			if (key.isBlank() || key.equals(entry)) {
				throw malformed(EXCLUDED_ATTRIBUTE_VALUES, entry, "key=value");
			}
			if (matched.contains(key)) {
				throw new RefusedInputException("'" + key + "' is in both attribute_filters and excluded_attribute_values. "
						+ "A key takes one value to match or any number to leave out, not both.");
			}
		}
	}

	private static List<String> entries(ToolArguments arguments, ToolInput<List<String>> input) {
		return Objects.requireNonNullElse(arguments.get(input), List.of());
	}

	private static String key(String entry) {
		return entry.split("=", 2)[0];
	}

	private static RefusedInputException malformed(ToolInput<?> input, String entry, String form) {
		return new RefusedInputException(input.name() + " entry '" + entry + "' must be " + form + ".");
	}

}
