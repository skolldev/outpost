package dev.outpost.query;

import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Component;

@Component
class LogAttributeValuesTool implements Tool {

	public record LogAttributeValuesResult(ToolSupport.Window window, String key, List<AttributeValuePayload> values,
			long sampled_records, List<String> caveats) {
	}

	public record AttributeValuePayload(String value, long records_in_sample) {
	}

	private static final ToolInput<String> KEY = ToolInput.text("key", "From list_log_attribute_keys.").asRequired();

	private static final ToolInput<List<String>> PROJECT_SLUGS = ToolInput.texts("project_slugs",
			"Slugs from list_projects.");

	private static final ToolInput<List<String>> ENVIRONMENTS = ToolInput.texts("environments",
			"Environment Names from list_projects.");

	private static final ToolInput<List<String>> LEVELS = ToolInput.texts("levels",
			"Exact text as sent, such as error, warn.");

	private static final ToolInput<String> TRACE_ID = ToolInput.traceId("32 hex characters.");

	private static final ToolInput<String> RELEASE = ToolInput.text("release",
			"Exact version from list_projects, such as shop@1.4.2.");

	private static final ToolInput<String> BODY_CONTAINS = ToolInput.text("body_contains",
			"Case-insensitive substring.");

	private static final ToolInput<List<String>> ATTRIBUTE_FILTERS = ToolInput.texts("attribute_filters",
			"key=value, or key to require it.");

	private static final ToolInput<List<String>> EXCLUDED_ATTRIBUTE_VALUES = ToolInput
		.texts("excluded_attribute_values", "key=value; records lacking the key stay.");

	private static final ToolInput<String> FROM = ToolInput
		.text("from", "ISO-8601 instant, or a duration back from `to` such as PT1H.")
		.withDefault(ToolSupport.DEFAULT_FROM);

	private static final ToolInput<String> TO = ToolInput.text("to", "Defaults to now.");

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_log_attribute_values", """
			List the values of one Attribute key, ranked by how many of the newest matching Log Records hold them. \
			Takes the filters list_log_records takes.""",
			KEY, PROJECT_SLUGS, ENVIRONMENTS, LEVELS, TRACE_ID, RELEASE, BODY_CONTAINS, ATTRIBUTE_FILTERS,
			EXCLUDED_ATTRIBUTE_VALUES, FROM, TO);

	private final ToolSupport support;

	LogAttributeValuesTool(ToolSupport support) {
		this.support = support;
	}

	@Override
	public ToolDeclaration declaration() {
		return DECLARATION;
	}

	@Override
	public LogAttributeValuesResult call(ToolArguments arguments) {
		String key = arguments.get(KEY);
		String release = arguments.get(RELEASE);
		List<String> environments = arguments.get(ENVIRONMENTS);
		List<String> caveats = new ArrayList<>();
		ToolSupport.Window window = ToolSupport.window(arguments, FROM, TO, caveats);
		ToolSupport.Projects projects = support.projects();
		List<Long> projectIds = projects.resolve(arguments.get(PROJECT_SLUGS));
		support.requireKnownEnvironments(environments);
		support.requireKnownRelease(release);

		LogRecordFilter filter = LogRecordFilter.of(projectIds, environments, arguments.get(LEVELS),
				arguments.get(TRACE_ID), release, arguments.get(BODY_CONTAINS), arguments.get(ATTRIBUTE_FILTERS),
				arguments.get(EXCLUDED_ATTRIBUTE_VALUES), window.timeWindow());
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
					+ "boolean under " + key + ". Keys are case-sensitive; list_log_attribute_keys lists them.");
		}
		if (sampled.more()) {
			caveats.add("More than " + LogAttributeSuggestions.MAX_VALUES + " distinct values were found, and only "
					+ "the " + LogAttributeSuggestions.MAX_VALUES + " held by the most records are returned.");
		}
		List<AttributeValuePayload> values = sampled.values()
			.stream()
			.map(value -> new AttributeValuePayload(value.value(), value.count()))
			.toList();
		return new LogAttributeValuesResult(window, key, values, sampled.sampledRecords(), caveats);
	}
}
