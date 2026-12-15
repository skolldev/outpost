package dev.outpost.query;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Component;

@Component
class LogAttributeKeysTool implements Tool {

	public record LogAttributeKeysResult(OpenWindow window, List<AttributeKeyPayload> keys, List<String> caveats) {
	}

	public record OpenWindow(String from) {
	}

	public record AttributeKeyPayload(String key, long records_since_first_seen) {
	}

	private static final ToolInput<List<String>> PROJECT_SLUGS = ToolInput.texts("project_slugs",
			"Slugs from list_projects.");

	private static final ToolInput<String> FROM = ToolInput
		.text("from", "ISO-8601 instant, or a duration back from now such as P2D.")
		.withDefault(ToolSupport.DEFAULT_FROM);

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_log_attribute_keys", """
			List the Attribute keys Log Records have carried since `from`, most common first and sentry.* last, to \
			filter list_log_records on or to pass to list_log_attribute_values.""",
			PROJECT_SLUGS, FROM);

	private final ToolSupport support;

	LogAttributeKeysTool(ToolSupport support) {
		this.support = support;
	}

	@Override
	public ToolDeclaration declaration() {
		return DECLARATION;
	}

	@Override
	public LogAttributeKeysResult call(ToolArguments arguments) {
		List<String> caveats = new ArrayList<>();
		Instant from = ToolSupport.windowStart(arguments, FROM, Instant.now(), caveats);
		List<Long> projectIds = support.projects().resolve(arguments.get(PROJECT_SLUGS));

		List<AttributeKeyPayload> keys = LogAttributeSuggestions
			.readKeys(support.jdbc(), LogAttributeSuggestions.buildAttributeKeysQuery(projectIds, from))
			.stream()
			.map(key -> new AttributeKeyPayload(key.key(), key.count()))
			.toList();
		caveats.add("Keys come from a catalog kept as Log Records arrive, which records for each Project and key "
				+ "when a record last carried it and how many have. So records_since_first_seen is every record that "
				+ "carried the key since it was first seen, not a count within the window.");
		caveats.add("Keys only ever holding objects, arrays or null are not listed, because only strings, "
				+ "numbers and booleans can match an attribute filter. Neither are "
				+ String.join(", ", LogAttributeSuggestions.SDK_ALIASES_OF_RECORD_FIELDS)
				+ ", which restate the environment, the release and the trace that have filters of their own.");
		if (keys.size() == LogAttributeSuggestions.MAX_KEYS) {
			caveats.add("Only the " + LogAttributeSuggestions.MAX_KEYS + " keys carried by the most records are "
					+ "listed. Name a Project or a later from to see the rest.");
		}
		return new LogAttributeKeysResult(new OpenWindow(from.toString()), keys, caveats);
	}

}
