package dev.outpost.query;

import dev.outpost.db.PartitionManager;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

@Component
@Order(7)
class LogAttributeValuesTool implements Tool {

	public record LogAttributeValuesResult(ToolSupport.Window window, String key, List<AttributeValuePayload> values,
			long sampled_records, List<String> caveats) {
	}

	public record AttributeValuePayload(String value, long records_in_sample) {
	}

	private static final ToolInput<String> KEY = ToolInput.text("key")
		.describedAs("From list_log_attribute_keys.")
		.required("a key from list_log_attribute_keys");

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_log_attribute_values", """
			List the values of one Attribute key, ranked by how many of the newest matching Log Records hold \
			them. Takes the filters list_log_records takes. With trace_id it reads Log Records from any time \
			unless `from` is set.""",
			KEY, CommonInputs.PROJECT_SLUGS, CommonInputs.ENVIRONMENTS, LogRecordInputs.LEVELS, LogRecordInputs.TRACE_ID,
			CommonInputs.RELEASE, LogRecordInputs.BODY_CONTAINS, LogRecordInputs.ATTRIBUTE_FILTERS,
			LogRecordInputs.EXCLUDED_ATTRIBUTE_VALUES, LogRecordInputs.FROM, CommonInputs.TO);

	private final ToolSupport support;

	private final PartitionManager partitions;

	LogAttributeValuesTool(ToolSupport support, PartitionManager partitions) {
		this.support = support;
		this.partitions = partitions;
	}

	@Override
	public ToolDeclaration declaration() {
		return DECLARATION;
	}

	@Override
	public LogAttributeValuesResult call(ToolArguments arguments) {
		String key = arguments.get(KEY);
		ToolSupport.Window window = LogRecordInputs.window(arguments, Instant.now(), partitions);
		LogRecordFilter filter = LogRecordInputs.filter(arguments, support, support.projects(), window);
		LogAttributeSuggestions.SampledValues sampled = LogAttributeSuggestions.readValues(support.jdbc(),
				LogAttributeSuggestions.buildAttributeValuesQuery(key, filter));
		boolean ownFiltersLeftOut = filter.withoutAttribute(key).attributes().size() < filter.attributes().size();
		List<AttributeValuePayload> values = sampled.values()
			.stream()
			.map(value -> new AttributeValuePayload(value.value(), value.count()))
			.toList();
		return support.budget().page(values, LogAttributeSuggestions.MAX_VALUES,
				shown -> new LogAttributeValuesResult(window, key, shown, sampled.sampledRecords(),
						caveats(key, sampled, ownFiltersLeftOut, shown.size())));
	}

	private static List<String> caveats(String key, LogAttributeSuggestions.SampledValues sampled,
			boolean ownFiltersLeftOut, int shown) {
		List<String> caveats = new ArrayList<>();
		if (ownFiltersLeftOut) {
			caveats.add("Filters on " + key + " itself were left out, so the values are those the other filters "
					+ "allow.");
		}
		if (sampled.sampledRecords() >= LogAttributeSuggestions.SAMPLE_SIZE) {
			caveats.add("Only the newest " + LogAttributeSuggestions.SAMPLE_SIZE + " Log Records matching the filters were "
					+ "read, so a value only older records hold is missing.");
		}
		if (sampled.values().isEmpty()) {
			caveats.add("None of the " + sampled.sampledRecords() + " Log Records read held a string, number or "
					+ "boolean under " + key + ". Keys are case-sensitive; list_log_attribute_keys lists them.");
		}
		if (sampled.more() || shown < sampled.values().size()) {
			caveats.add("More distinct values were found than the " + shown + " returned, which are the ones held by the "
					+ "most records.");
		}
		return caveats;
	}

}
