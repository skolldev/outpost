package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import org.jspecify.annotations.Nullable;
import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.ai.mcp.annotation.McpToolParam;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
public class LogSearchTool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record LogSearchResult(ToolSupport.Window window, @Nullable Common common,
			List<LogRecordPayload> log_records, @Nullable String next_cursor, List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record Common(@Nullable String project_slug, @Nullable String environment, @Nullable String release) {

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

	static final int DEFAULT_LIMIT = 25;

	static final int MAX_LIMIT = LogController.PAGE_SIZE;

	private static final String WITHHELD_ATTRIBUTE_PREFIX = "sentry";

	private final JdbcTemplate jdbc;

	private final ToolSupport support;

	private final ObjectMapper mapper;

	public LogSearchTool(ToolSupport support, ObjectMapper mapper) {
		this.jdbc = support.jdbc();
		this.support = support;
		this.mapper = mapper;
	}

	@McpTool(name = "search_logs", title = "Search Log Records", generateOutputSchema = true,
			annotations = @McpTool.McpAnnotations(title = "Search Log Records", readOnlyHint = true,
					destructiveHint = false, idempotentHint = true, openWorldHint = false),
			description = """
					Log Records matching a filter, newest first. Filters are combined with AND. Pass trace_id to \
					read everything logged during one Trace, and excluded_attribute_filters to drop the records whose \
					attribute equals a value, such as a noisy logger. Results are paged: pass the returned next_cursor back \
					as cursor for the next page. Any of project_slug, environment and release that every returned \
					record shared is reported once in `common` and omitted from the records themselves. Read the \
					`caveats` array. It names the window that was applied, any body or attribute truncation, and \
					any attributes withheld.""")
	public LogSearchResult searchLogs(
			@McpToolParam(required = false,
					description = "Project slugs from list_projects. Omit for every Project.") List<String> project_slugs,
			@McpToolParam(required = false, description = "Environment Names from list_projects. Matched exactly. "
					+ "Omit for every Environment.") List<String> environments,
			@McpToolParam(required = false, description = "Severity levels, e.g. error, warn, info. Matched exactly "
					+ "against the level text the SDK sent, so an SDK that logs 'warning' does not match 'warn'. Omit "
					+ "for every level.") List<String> levels,
			@McpToolParam(required = false,
					description = "32-character hex Trace ID; returns only Log Records correlated with that Trace.") String trace_id,
			@McpToolParam(required = false, description = "Exact release version, e.g. shop@1.4.2; list_projects "
					+ "shows each Project's recent versions.") String release,
			@McpToolParam(required = false,
					description = "Case-insensitive substring of the Log Record body.") String query,
			@McpToolParam(required = false, description = "Attribute filters as key=value, or a bare key to match "
					+ "records that carry it at all. Attribute names are visible on returned records, and a key "
					+ "named here is returned even when it would otherwise be withheld.") List<String> attribute_filters,
			@McpToolParam(required = false, description = "Attribute values to exclude, as key=value. A record is "
					+ "excluded when the attribute equals the value under the same matching as attribute_filters, so "
					+ "42 excludes both the number and the string. A record without the attribute is kept. Several "
					+ "exclusions are combined with AND, including several on one key. A key named here is returned "
					+ "even when it would otherwise be withheld.") List<String> excluded_attribute_filters,
			@McpToolParam(required = false, description = "Start of the window: an ISO-8601 instant, or an ISO-8601 "
					+ "duration such as PT1H or P2D meaning that far back from `to`. Defaults to "
					+ ToolSupport.DEFAULT_WINDOW_DAYS + " days before `to`.") String from,
			@McpToolParam(required = false,
					description = "End of the window as an ISO-8601 instant. Defaults to now.") String to,
			@McpToolParam(required = false, description = "Log Records to return. Defaults to " + DEFAULT_LIMIT
					+ ", at most " + MAX_LIMIT + ".") Integer limit,
			@McpToolParam(required = false, description = "next_cursor from a previous call.") String cursor) {

		List<String> caveats = new ArrayList<>();
		ToolSupport.Projects projects = support.projects();
		List<Long> projectIds = projects.resolve(project_slugs);
		support.requireKnownEnvironments(environments);
		support.requireKnownRelease(release);
		ToolSupport.Window window = ToolSupport.window(from, to, caveats);
		int size = ToolSupport.limit(limit, DEFAULT_LIMIT, MAX_LIMIT, "Log Records", caveats);

		SearchQuery search = buildLogSearchQuery(LogRecordFilter.of(projectIds, environments, levels, trace_id, release,
				query, attribute_filters, excluded_attribute_filters, window.timeWindow()), cursor);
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

		KeysetPage.Page page = LogController.logPage().paginate(rows, size);
		if (page.nextCursor() != null) {
			caveats.add("More Log Records matched than the " + size + " returned, and the ones returned are the "
					+ "newest of them. Pass next_cursor back as cursor to read further back in time, or raise "
					+ "limit to at most " + MAX_LIMIT + ".");
		}

		Common common = page.rows().size() < 2 ? null
				: new Common(constant(page.rows(), row -> projects.slug((Long) row.get("project_id"))),
						constant(page.rows(), row -> (String) row.get("environment")),
						constant(page.rows(), row -> (String) row.get("release")));
		if (common != null && common.isEmpty()) {
			common = null;
		}

		Set<String> requestedAttributes = requestedAttributes(attribute_filters);
		requestedAttributes.addAll(requestedAttributes(excluded_attribute_filters));
		boolean bodyTruncated = false;
		boolean attributesTruncated = false;
		boolean attributesWithheld = false;
		List<LogRecordPayload> records = new ArrayList<>();
		for (Map<String, Object> row : page.rows()) {
			String body = (String) row.get("body");
			bodyTruncated |= body != null && body.length() > MAX_BODY_CHARS;
			Attributes attributes = attributes((JsonNode) row.get("attributes"), requestedAttributes);
			attributesTruncated |= attributes.truncated();
			attributesWithheld |= attributes.withheld();
			String slug = projects.slug((Long) row.get("project_id"));
			String environment = (String) row.get("environment");
			String recordRelease = (String) row.get("release");
			records.add(new LogRecordPayload(row.get("timestamp").toString(),
					common != null && common.project_slug() != null ? null : slug,
					common != null && common.environment() != null ? null : environment, (String) row.get("level"),
					ToolSupport.truncate(body, MAX_BODY_CHARS), (String) row.get("trace_id"),
					(String) row.get("span_id"), common != null && common.release() != null ? null : recordRelease,
					attributes.kept()));
		}
		if (bodyTruncated) {
			caveats.add("At least one body was longer than " + MAX_BODY_CHARS
					+ " characters and was cut off at that length. The kept text is the start of what was "
					+ "received, verbatim.");
		}
		if (attributesTruncated) {
			caveats.add("At least one Log Record carried more than " + MAX_ATTRIBUTES
					+ " attributes and only the first " + MAX_ATTRIBUTES + " are returned.");
		}
		if (attributesWithheld) {
			caveats.add("Sentry-prefixed attributes were withheld. Name one in attribute_filters to return it.");
		}
		if (records.isEmpty()) {
			caveats.add("No Log Record matched between " + window.from() + " and " + window.to() + "."
					+ (levels == null || levels.isEmpty() ? ""
							: " Levels are matched exactly against the text the SDK sent, and 'warn' and 'warning' are "
									+ "different levels, so a level filter that misses may be spelled differently "
									+ "than the records are; the level field is visible on any unfiltered result."));
		}
		return new LogSearchResult(window, common, records, page.nextCursor(), caveats);
	}

	static SearchQuery buildLogSearchQuery(LogRecordFilter filter, String cursor) {
		return LogController.buildLogQuery(filter, cursor);
	}

	@Nullable
	private static String constant(List<Map<String, Object>> rows, Function<Map<String, Object>, String> field) {
		String first = field.apply(rows.get(0));
		if (first == null) {
			return null;
		}
		for (Map<String, Object> row : rows) {
			if (!first.equals(field.apply(row))) {
				return null;
			}
		}
		return first;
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
