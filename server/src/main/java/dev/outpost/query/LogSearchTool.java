package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.outpost.db.PartitionManager;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
class LogSearchTool implements Tool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record LogSearchResult(ToolSupport.Window window, @Nullable Long matched, @Nullable Long matched_at_least,
			@Nullable SameForAll same_for_all, List<LogRecordPayload> log_records, @Nullable String next_cursor, List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record SameForAll(@Nullable String project_slug, @Nullable String environment, @Nullable String release) {

		static SameForAll of(List<Map<String, Object>> rows, ToolSupport.Projects projects) {
			return new SameForAll(ToolSupport.sameForAll(rows, row -> projects.slug((Long) row.get("project_id"))),
					ToolSupport.sameForAll(rows, row -> (String) row.get("environment")),
					ToolSupport.sameForAll(rows, row -> (String) row.get("release")));
		}

		boolean isEmpty() {
			return project_slug == null && environment == null && release == null;
		}
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record LogRecordPayload(String timestamp, @Nullable String project_slug, @Nullable String environment,
			String level, String body, @Nullable String trace_id, @Nullable String span_id, @Nullable String release,
			Map<String, String> attributes) {
	}

	static final int MAX_BODY_CHARS = 2_000;

	static final int MAX_ATTRIBUTES = 25;

	private static final int MOST_LEVELS_NAMED = 20;

	static final int DEFAULT_LIMIT = 25;

	static final int MAX_LIMIT = LogController.PAGE_SIZE;

	private static final String WITHHELD_ATTRIBUTE_PREFIX = "sentry";

	private static final ToolInput<Integer> LIMIT = ToolInput.between("limit", 1, MAX_LIMIT,
			"Log Records to return. Defaults to " + DEFAULT_LIMIT
			+ ", at most " + MAX_LIMIT + ".")
		.withDefault(DEFAULT_LIMIT);

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_log_records", """
			Log Records matching a filter, newest first. Filters are combined with AND. Pass trace_id to \
			read everything logged during one Trace, and excluded_attribute_values to drop the records whose \
			attribute equals a value, such as a noisy logger. With trace_id and no from, Log Records of any age \
			are read. Read the `caveats` array.""",
			LogRecordInputs.PROJECT_SLUGS, LogRecordInputs.ENVIRONMENTS, LogRecordInputs.LEVELS,
			LogRecordInputs.TRACE_ID, LogRecordInputs.RELEASE, LogRecordInputs.BODY_CONTAINS,
			LogRecordInputs.ATTRIBUTE_FILTERS, LogRecordInputs.EXCLUDED_ATTRIBUTE_VALUES, LogRecordInputs.FROM,
			LogRecordInputs.TO, LIMIT, PageCursor.INPUT);

	private final JdbcTemplate jdbc;

	private final ToolSupport support;

	private final ObjectMapper mapper;

	private final PartitionManager partitions;

	LogSearchTool(ToolSupport support, ObjectMapper mapper, PartitionManager partitions) {
		this.jdbc = support.jdbc();
		this.support = support;
		this.mapper = mapper;
		this.partitions = partitions;
	}

	@Override
	public ToolDeclaration declaration() {
		return DECLARATION;
	}

	@Override
	public LogSearchResult call(ToolArguments arguments) {
		PageCursor cursor = PageCursor.open(DECLARATION, arguments);
		ToolSupport.Window window = LogRecordInputs.window(arguments, cursor.firstReadAt(), partitions);
		ToolSupport.Projects projects = support.projects();
		LogRecordFilter filter = LogRecordInputs.filter(arguments, support, projects, window);

		SearchQuery search = cursor.reading(() -> buildLogSearchQuery(filter, cursor.position()));
		List<Map<String, Object>> rows = jdbc.query(search.sql(), (rs, row) -> {
			Map<String, Object> mapped = new LinkedHashMap<>();
			mapped.put("id", rs.getObject("id", UUID.class));
			mapped.put("project_id", rs.getLong("project_id"));
			mapped.put("environment", rs.getString("environment"));
			mapped.put("timestamp", rs.getTimestamp("timestamp").toInstant());
			mapped.put("trace_id", rs.getString("trace_id"));
			mapped.put("span_id", rs.getString("span_id"));
			mapped.put("level", rs.getString("level"));
			mapped.put("body", rs.getString("body"));
			mapped.put("attributes", QuerySupport.parseJson(mapper, rs.getString("attributes")));
			mapped.put("release", rs.getString("release"));
			return mapped;
		}, search.params().toArray());

		BoundedCount matched = support.matched(LogController.buildLogCountQuery(filter));
		Set<String> requestedAttributes = requestedAttributes(arguments.get(LogRecordInputs.ATTRIBUTE_FILTERS));
		requestedAttributes.addAll(requestedAttributes(arguments.get(LogRecordInputs.EXCLUDED_ATTRIBUTE_VALUES)));
		List<String> whyEmpty = rows.isEmpty() ? whyEmpty(filter, window) : List.of();
		return support.budget().page(rows, arguments.get(LIMIT), shown -> {
			SameForAll sameForAll = SameForAll.of(shown, projects);
			List<String> caveats = new ArrayList<>(whyEmpty);
			List<LogRecordPayload> records = records(shown, sameForAll, projects, requestedAttributes, caveats);
			return new LogSearchResult(window, matched.matched(), matched.matchedAtLeast(),
					sameForAll.isEmpty() ? null : sameForAll, records,
					shown.size() < rows.size() ? cursor.after(LogController.logPage().cursorAfter(shown.getLast())) : null,
					caveats);
		});
	}

	private static List<LogRecordPayload> records(List<Map<String, Object>> rows, SameForAll sameForAll,
			ToolSupport.Projects projects, Set<String> requestedAttributes, List<String> caveats) {
		boolean attributesTruncated = false;
		boolean attributesWithheld = false;
		List<LogRecordPayload> records = new ArrayList<>();
		for (Map<String, Object> row : rows) {
			Attributes attributes = attributes((JsonNode) row.get("attributes"), requestedAttributes);
			attributesTruncated |= attributes.truncated();
			attributesWithheld |= attributes.withheld();
			records.add(new LogRecordPayload(row.get("timestamp").toString(),
					sameForAll.project_slug() != null ? null : projects.slug((Long) row.get("project_id")),
					sameForAll.environment() != null ? null : (String) row.get("environment"), (String) row.get("level"),
					ResponseBudget.cut((String) row.get("body"), MAX_BODY_CHARS), (String) row.get("trace_id"),
					(String) row.get("span_id"), sameForAll.release() != null ? null : (String) row.get("release"),
					attributes.kept()));
		}
		if (attributesTruncated) {
			caveats.add("At least one Log Record carried more than " + MAX_ATTRIBUTES
					+ " attributes and only the first " + MAX_ATTRIBUTES + " are returned.");
		}
		if (attributesWithheld) {
			caveats.add("Sentry-prefixed attributes were withheld. Name one in attribute_filters to return it.");
		}
		return records;
	}

	private List<String> whyEmpty(LogRecordFilter filter, ToolSupport.Window window) {
		String nothing = "No Log Record matched between " + window.from() + " and " + window.to() + ".";
		if (filter.level() == null) {
			return List.of(nothing);
		}
		SearchQuery levels = LogController.buildNewestLevelsQuery(filter.atAnyLevel());
		Map<String, Long> recordsByLevel = new LinkedHashMap<>();
		jdbc.query(levels.sql(), rs -> {
			recordsByLevel.put(rs.getString("level"), rs.getLong("records"));
		}, levels.params().toArray());
		if (recordsByLevel.isEmpty()) {
			return List.of(nothing);
		}
		String seen = String.join(", ", recordsByLevel.keySet().stream().limit(MOST_LEVELS_NAMED).toList()) + ".";
		long sampled = recordsByLevel.values().stream().mapToLong(Long::longValue).sum();
		return List.of(nothing + (sampled < LogController.NEWEST_LEVELS_SAMPLE
				? " The other filters match Log Records at these levels, most common first: " + seen
				: " The newest " + LogController.NEWEST_LEVELS_SAMPLE + " Log Records the other filters match are at these levels, most common first: "
						+ seen + " An older one may be at another level."));
	}

	static SearchQuery buildLogSearchQuery(LogRecordFilter filter, String cursor) {
		return LogController.buildLogQuery(filter, cursor);
	}

	private static Set<String> requestedAttributes(@Nullable List<String> filters) {
		Set<String> keys = new LinkedHashSet<>();
		if (filters == null) {
			return keys;
		}
		for (String filter : filters) {
			if (filter == null || filter.isBlank()) {
				continue;
			}
			int equals = filter.indexOf('=');
			keys.add((equals < 0 ? filter : filter.substring(0, equals)).trim());
		}
		return keys;
	}

	private record Attributes(Map<String, String> kept, boolean truncated, boolean withheld) {
	}

	private static Attributes attributes(@Nullable JsonNode node, Set<String> requested) {
		if (node == null || !node.isObject() || node.isEmpty()) {
			return new Attributes(Map.of(), false, false);
		}
		Map<String, String> attributes = new LinkedHashMap<>();
		boolean truncated = false;
		boolean withheld = false;
		for (Map.Entry<String, JsonNode> entry : node.properties()) {
			if (entry.getKey().startsWith(WITHHELD_ATTRIBUTE_PREFIX) && !requested.contains(entry.getKey())) {
				withheld = true;
				continue;
			}
			if (attributes.size() == MAX_ATTRIBUTES) {
				truncated = true;
				break;
			}
			JsonNode value = entry.getValue();
			attributes.put(entry.getKey(), value.isValueNode() ? value.asString() : value.toString());
		}
		return new Attributes(attributes, truncated, withheld);
	}

}
