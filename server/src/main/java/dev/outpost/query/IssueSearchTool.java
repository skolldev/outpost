package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.ai.mcp.annotation.McpToolParam;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
public class IssueSearchTool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record IssueSearchResult(ToolSupport.Window window, String applied_status, String applied_sort,
			List<IssuePayload> issues, @Nullable String next_cursor, List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record IssuePayload(long id, @Nullable String project_slug, String title, @Nullable String culprit,
			String level, String first_seen, String last_seen, long events_received) {
	}

	static final String DEFAULT_STATUS = "unresolved";

	static final int DEFAULT_LIMIT = 25;

	static final int MAX_LIMIT = IssueController.PAGE_SIZE;

	static final List<String> STATUSES = IssueController.STATUSES;

	public enum Status {

		unresolved, resolved, ignored

	}

	private static final Map<String, String> SORTS = Map.of("last_seen", "last_seen", "events_received", "count",
			"first_seen", "first_seen");

	private static final String DEFAULT_SORT = "last_seen";

	public enum Sort {

		last_seen, events_received, first_seen

	}

	private final JdbcTemplate jdbc;

	private final ToolSupport support;

	public IssueSearchTool(ToolSupport support) {
		this.jdbc = support.jdbc();
		this.support = support;
	}

	@McpTool(name = "find_issues", title = "Find Issues", generateOutputSchema = true,
			annotations = @McpTool.McpAnnotations(title = "Find Issues", readOnlyHint = true, destructiveHint = false,
					idempotentHint = true, openWorldHint = false),
			description = """
					Issues matching a filter, newest activity first unless sort says otherwise. An Issue is a \
					group of Events sharing a fingerprint. Use this to find an issue_id, then call \
					get_issue_context for its Event, stack, Log Records and Trace. Filters are combined with \
					AND. Results are paged: pass the returned next_cursor back as cursor for the next page. \
					Every Issue returned has the status reported as applied_status, so the Issues themselves \
					do not repeat it. Read the `caveats` array. It names \
					the defaults that were applied when you omitted a parameter.""")
	public IssueSearchResult findIssues(
			@McpToolParam(required = false,
					description = "Project slugs from list_projects. Omit for every Project.") List<String> project_slugs,
			@McpToolParam(required = false, description = "Environment Names from list_projects, e.g. production. "
					+ "Matched exactly. Omit for every Environment.") List<String> environments,
			@McpToolParam(required = false, description = "unresolved (the default), resolved, or ignored "
					+ "(Events of an ignored Issue are dropped at ingest). There is no value "
					+ "for both: call twice.") Status status,
			@McpToolParam(required = false, description = "Exact release version, e.g. shop@1.4.2; list_projects "
					+ "shows each Project's recent versions.") String release,
			@McpToolParam(required = false,
					description = "Case-insensitive substring of the Issue title or culprit.") String query,
			@McpToolParam(required = false, description = "Start of the window: an ISO-8601 instant, or an ISO-8601 "
					+ "duration such as PT1H or P2D meaning that far back from `to`. Defaults to "
					+ ToolSupport.DEFAULT_WINDOW_DAYS + " days before `to`.") String from,
			@McpToolParam(required = false,
					description = "End of the window as an ISO-8601 instant. Defaults to now.") String to,
			@McpToolParam(required = false,
					description = "last_seen (the default), events_received, or first_seen "
					+ "(newest Issues first).") Sort sort,
			@McpToolParam(required = false, description = "Issues to return. Defaults to " + DEFAULT_LIMIT
					+ ", at most " + MAX_LIMIT + ".") Integer limit,
			@McpToolParam(required = false, description = "next_cursor from a previous call.") String cursor) {

		List<String> caveats = new ArrayList<>();
		ToolSupport.Projects projects = support.projects();
		List<Long> projectIds = projects.resolve(project_slugs);
		support.requireKnownEnvironments(environments);
		support.requireKnownRelease(release);
		ToolSupport.Window window = ToolSupport.window(from, to, caveats);
		String appliedStatus = status(status, caveats);
		String appliedSort = sort(sort);
		int size = ToolSupport.limit(limit, DEFAULT_LIMIT, MAX_LIMIT, "Issues", caveats);

		SearchQuery search = buildIssueSearchQuery(projectIds, environments, appliedStatus, release,
				window.fromInstant(), window.toInstant(), query, SORTS.get(appliedSort), cursor);
		List<Map<String, Object>> rows = jdbc.query(search.sql(), (rs, row) -> {
			Map<String, Object> mapped = new LinkedHashMap<>();
			mapped.put("id", rs.getLong("id"));
			mapped.put("project_id", rs.getLong("project_id"));
			mapped.put("title", rs.getString("title"));
			mapped.put("culprit", rs.getString("culprit"));
			mapped.put("level", rs.getString("level"));
			mapped.put("first_seen", rs.getTimestamp("first_seen").toInstant());
			mapped.put("last_seen", rs.getTimestamp("last_seen").toInstant());
			mapped.put("event_count", rs.getLong("event_count"));
			return mapped;
		}, search.params().toArray());

		KeysetPage.Page page = IssueController.issuePage(SORTS.get(appliedSort)).paginate(rows, size);
		if (page.nextCursor() != null) {
			caveats.add("More Issues matched than the " + size + " returned. Pass next_cursor back as cursor to read "
					+ "the rest, raise limit to at most " + MAX_LIMIT + ", or narrow the filter. This page is not "
					+ "the whole answer.");
		}
		List<IssuePayload> issues = page.rows()
			.stream()
			.map(row -> new IssuePayload((Long) row.get("id"), projects.slug((Long) row.get("project_id")),
					(String) row.get("title"), (String) row.get("culprit"), (String) row.get("level"),
					row.get("first_seen").toString(), row.get("last_seen").toString(), (Long) row.get("event_count")))
			.toList();
		if (status == Status.ignored) {
			caveats.add((issues.isEmpty() ? "No Issue matched. " : "")
					+ "An ignored Issue is in the window when it was last seen or last dropped an Event after "
					+ window.from() + " and was first seen before " + window.to() + ", so its last_seen can be "
					+ "older than the window, and one that has dropped nothing in the window is outside it rather "
					+ "than absent.");
		}
		else if (issues.isEmpty()) {
			caveats.add("No Issue matched. An Issue is in the window when it was last seen after " + window.from()
					+ " and first seen before " + window.to() + ", so an older Issue that has gone quiet is "
					+ "outside it rather than absent.");
		}
		return new IssueSearchResult(window, appliedStatus, appliedSort, issues, page.nextCursor(), caveats);
	}

	static SearchQuery buildIssueSearchQuery(List<Long> project, List<String> environment, String status,
			String release, Instant from, Instant to, String query, String sort, String cursor) {
		return IssueController.buildIssueQuery(project, environment, status, release, from, to, query, sort, cursor);
	}

	static List<String> sortKeys() {
		return List.copyOf(SORTS.keySet());
	}

	static String controllerSort(String sort) {
		return SORTS.get(sort);
	}

	private static String status(@Nullable Status requested, List<String> caveats) {
		if (requested == null) {
			caveats.add("status was not supplied, so the default of '" + DEFAULT_STATUS
					+ "' was applied, so resolved and ignored Issues are not in this result. Call again with "
					+ "status=resolved or status=ignored to see those.");
			return DEFAULT_STATUS;
		}
		return requested.name();
	}

	private static String sort(@Nullable Sort requested) {
		return requested == null ? DEFAULT_SORT : requested.name();
	}

}
