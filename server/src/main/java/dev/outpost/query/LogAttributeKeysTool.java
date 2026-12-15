package dev.outpost.query;

import java.time.Instant;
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
		Instant from = ToolSupport.windowStart(arguments, FROM, Instant.now());
		List<Long> projectIds = support.projects().resolve(arguments.get(PROJECT_SLUGS));

		List<AttributeKeyPayload> keys = LogAttributeSuggestions
			.readKeys(support.jdbc(), LogAttributeSuggestions.buildAttributeKeysQuery(projectIds, from))
			.stream()
			.map(key -> new AttributeKeyPayload(key.key(), key.count()))
			.toList();
		return support.budget().page(keys, LogAttributeSuggestions.MAX_KEYS,
				shown -> new LogAttributeKeysResult(new OpenWindow(from.toString()), shown, caveats(shown.size(), keys.size())));
	}

	private static List<String> caveats(int shown, int read) {
		if (read == 0) {
			return List.of("No Log Record has carried an Attribute that can be filtered on in this window.");
		}
		return shown < read || read == LogAttributeSuggestions.MAX_KEYS
				? List.of("Only the " + shown + " keys carried by the most records are listed. Name a Project or a later "
						+ "from to see the rest.")
				: List.of();
	}

}
