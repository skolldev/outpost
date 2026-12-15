package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.ArrayList;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

@Component
class LogAttributesTool implements Tool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record LogAttributesResult(ToolSupport.Window window, @Nullable List<LogAttributeSuggestions.AttributeKey> keys,
			@Nullable String key, @Nullable List<LogAttributeSuggestions.AttributeValue> values,
			@Nullable Long sampled_records, List<String> caveats) {
	}

	private static final ToolInput<String> KEY = ToolInput.text("key",
			"An attribute key from a previous call without key. Omit "
			+ "to list keys instead of values.");

	private static final ToolInput<List<String>> PROJECT_SLUGS = ToolInput.texts("project_slugs",
			"Project slugs from list_projects. Omit for every Project.");

	private static final ToolInput<List<String>> ENVIRONMENTS = ToolInput.texts("environments",
			"Environment Names from list_projects. Matched exactly. "
			+ "Narrows values only.");

	private static final ToolInput<List<String>> LEVELS = ToolInput.texts("levels",
			"Severity levels, matched exactly as in search_logs. "
			+ "Narrows values only.");

	private static final ToolInput<String> TRACE_ID = ToolInput.traceId("32-character hex Trace ID. Narrows values only.");

	private static final ToolInput<String> RELEASE = ToolInput.text("release",
			"Exact release version from list_projects. Narrows values only.");

	private static final ToolInput<String> QUERY = ToolInput.text("query",
			"Case-insensitive substring of the body. Narrows values only.");

	private static final ToolInput<List<String>> ATTRIBUTE_FILTERS = ToolInput.texts("attribute_filters",
			"Attribute filters as in search_logs. Narrows values "
			+ "only, and filters on key itself are left out.");

	private static final ToolInput<List<String>> EXCLUDED_ATTRIBUTE_FILTERS = ToolInput.texts("excluded_attribute_filters",
			"Excluded attribute values as in search_logs. Narrows "
			+ "values only, and exclusions on key itself are left out.");

	private static final ToolInput<String> FROM = ToolInput.text("from",
			"Start of the window: an ISO-8601 instant, or an ISO-8601 "
			+ "duration such as PT1H or P2D meaning that far back from `to`. Defaults to "
			+ ToolSupport.DEFAULT_WINDOW_DAYS + " days before `to`.")
		.withDefault(ToolSupport.DEFAULT_FROM);

	private static final ToolInput<String> TO = ToolInput.text("to",
			"End of the window as an ISO-8601 instant. Defaults to now.");

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_log_attributes", """
			The attribute keys Log Records carry, or the values one key holds, for building \
			attribute_filters and excluded_attribute_filters on search_logs. Without key, returns the keys \
			the Projects logged since `from`, the Projects' own keys by how many records carried them, then \
			the SDK's sentry.* keys. With key, returns that key's values ranked by how many of the newest \
			matching Log Records hold them, under the same filters search_logs takes. Read the `caveats` \
			array. It says what narrowed the answer and whether the values were sampled.""",
			KEY, PROJECT_SLUGS, ENVIRONMENTS, LEVELS, TRACE_ID, RELEASE, QUERY, ATTRIBUTE_FILTERS, EXCLUDED_ATTRIBUTE_FILTERS, FROM, TO);

	private final ToolSupport support;

	LogAttributesTool(ToolSupport support) {
		this.support = support;
	}

	@Override
	public ToolDeclaration declaration() {
		return DECLARATION;
	}

	@Override
	public LogAttributesResult call(ToolArguments arguments) {
		String key = arguments.get(KEY);
		String release = arguments.get(RELEASE);
		List<String> environments = arguments.get(ENVIRONMENTS);
		List<String> caveats = new ArrayList<>();
		ToolSupport.Window window = ToolSupport.window(arguments, FROM, TO, caveats);
		ToolSupport.Projects projects = support.projects();
		List<Long> projectIds = projects.resolve(arguments.get(PROJECT_SLUGS));
		support.requireKnownEnvironments(environments);
		support.requireKnownRelease(release);

		if (key == null) {
			List<LogAttributeSuggestions.AttributeKey> keys = LogAttributeSuggestions.readKeys(support.jdbc(),
					LogAttributeSuggestions.buildAttributeKeysQuery(projectIds, window.fromInstant()));
			caveats.add("Keys come from a catalog kept as Log Records arrive, which records for each Project and key "
					+ "when a record last carried it and how many have. So only project_slugs and from narrow the "
					+ "keys, and count is every record that carried the key since it was first seen, not a count "
					+ "within the window.");
			caveats.add("Keys only ever holding objects, arrays or null are not listed, because only strings, "
					+ "numbers and booleans can match an attribute filter. Neither are "
					+ String.join(", ", LogAttributeSuggestions.SDK_ALIASES_OF_RECORD_FIELDS)
					+ ", which restate the environment, the release and the trace that have filters of their own.");
			if (keys.size() == LogAttributeSuggestions.MAX_KEYS) {
				caveats.add("Only the " + LogAttributeSuggestions.MAX_KEYS + " keys carried by the most records are "
						+ "listed. Name a Project or a later from to see the rest.");
			}
			return new LogAttributesResult(window, keys, null,
					null, null, caveats);
		}

		LogRecordFilter filter = LogRecordFilter.of(projectIds, environments, arguments.get(LEVELS),
				arguments.get(TRACE_ID), release, arguments.get(QUERY), arguments.get(ATTRIBUTE_FILTERS),
				arguments.get(EXCLUDED_ATTRIBUTE_FILTERS), window.timeWindow());
		LogAttributeSuggestions.SampledValues sampled = LogAttributeSuggestions.readValues(support.jdbc(),
				LogAttributeSuggestions.buildAttributeValuesQuery(key, filter));
		if (filter.withoutAttribute(key).attributes().size() < filter.attributes().size()) {
			caveats.add("Filters on " + key + " itself were left out, so the values are those the other filters "
					+ "allow.");
		}
		caveats.add(sampled.sampledRecords() < LogAttributeSuggestions.SAMPLE_SIZE
				? "Values were counted over every one of the " + sampled.sampledRecords()
						+ " Log Records matching the filters in the window."
				: "Values were counted over the newest " + LogAttributeSuggestions.SAMPLE_SIZE + " Log Records "
						+ "matching the filters, not the whole window, so a value only older records hold is missing "
						+ "and each count is of the sample.");
		caveats.add("Values are text, as attribute_filters reads them: the number 42 and the string \"42\" are "
				+ "counted together as 42. Objects, arrays and null are not counted, because no filter can match them.");
		if (sampled.values().isEmpty()) {
			caveats.add("None of the " + sampled.sampledRecords() + " Log Records read held a string, number or "
					+ "boolean under " + key + ". Keys are case-sensitive; a call without key lists them.");
		}
		if (sampled.more()) {
			caveats.add("More than " + LogAttributeSuggestions.MAX_VALUES + " distinct values were found, and only "
					+ "the " + LogAttributeSuggestions.MAX_VALUES + " held by the most records are returned.");
		}
		return new LogAttributesResult(window, null, key,
				sampled.values(), sampled.sampledRecords(),
				caveats);
	}
}
