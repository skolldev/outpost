package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
class IssueSearchTool implements Tool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record IssueSearchResult(ToolSupport.@Nullable Window window, List<IssuePayload> issues,
			@Nullable String next_cursor, List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record IssuePayload(long id, @Nullable String project_slug, String title, @Nullable String culprit,
			String level, String first_seen, String last_seen, long events_received_all_time,
			long application_users_affected, @Nullable Boolean drops_new_events, @Nullable Long events_dropped,
			@Nullable String last_dropped) {
	}

	static final String DEFAULT_STATUS = "unresolved";

	static final int DEFAULT_LIMIT = 25;

	static final int MAX_LIMIT = IssueController.PAGE_SIZE;

	static final List<String> STATUSES = IssueController.STATUSES;

	private static final Map<String, String> SORTS = sorts();

	private static Map<String, String> sorts() {
		Map<String, String> sorts = new LinkedHashMap<>();
		sorts.put("last_seen", "last_seen");
		sorts.put("events_received_all_time", "count");
		sorts.put("first_seen", "first_seen");
		return Collections.unmodifiableMap(sorts);
	}

	private static final String DEFAULT_SORT = "last_seen";

	private static final ToolInput<List<String>> PROJECT_SLUGS = ToolInput.texts("project_slugs",
			"Project slugs from list_projects. Omit for every Project.");

	private static final ToolInput<List<String>> ENVIRONMENTS = ToolInput.texts("environments",
			"Environment Names from list_projects, e.g. production. "
			+ "Matched exactly. Omit for every Environment.");

	private static final ToolInput<String> STATUS = ToolInput.oneOf("status", STATUSES,
			"unresolved (the default), resolved, or muted. "
			+ "A muted Issue's Events are still stored unless its drops_new_events is true, in which case "
			+ "they are counted in events_dropped and not stored. There is no value for both: call twice.")
		.withDefault(DEFAULT_STATUS);

	private static final ToolInput<String> RELEASE = ToolInput.text("release",
			"Exact release version, e.g. shop@1.4.2; list_projects "
			+ "shows each Project's recent versions.");

	private static final ToolInput<String> TITLE_CONTAINS = ToolInput.text("title_contains",
			"Case-insensitive substring. Also matches the Culprit.");

	private static final ToolInput<String> FROM = ToolInput.text("from",
			"Start of the window: an ISO-8601 instant, or an ISO-8601 "
			+ "duration such as PT1H or P2D meaning that far back from `to`. Defaults to "
			+ ToolSupport.DEFAULT_WINDOW_DAYS + " days before `to`.")
		.withDefault(ToolSupport.DEFAULT_FROM);

	private static final ToolInput<String> TO = ToolInput.text("to",
			"End of the window as an ISO-8601 instant. Defaults to now.");

	private static final ToolInput<String> SORT = ToolInput.oneOf("sort", SORTS.keySet(),
			"Each sorts newest or largest first.")
		.withDefault(DEFAULT_SORT);

	private static final ToolInput<Integer> LIMIT = ToolInput.between("limit", 1, MAX_LIMIT,
			"Issues to return. Defaults to " + DEFAULT_LIMIT
			+ ", at most " + MAX_LIMIT + ".")
		.withDefault(DEFAULT_LIMIT);

	private static final ToolInput<String> CURSOR = ToolInput.text("cursor", "next_cursor from a previous call.");

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_issues", """
			Issues matching a filter, newest activity first unless sort says otherwise. An Issue is a \
			group of Events sharing a fingerprint. Use this to find an issue_id, then call \
			get_issue for its Event, stack, Log Records and Trace. Filters are combined with \
			AND. Results are paged: pass the returned next_cursor back as cursor for the next page. \
			Each call lists one status, so the Issues do not repeat it. Read the `caveats` array.""",
			PROJECT_SLUGS, ENVIRONMENTS, STATUS, RELEASE, TITLE_CONTAINS, FROM, TO, SORT, LIMIT, CURSOR);

	private final JdbcTemplate jdbc;

	private final ToolSupport support;

	IssueSearchTool(ToolSupport support) {
		this.jdbc = support.jdbc();
		this.support = support;
	}

	@Override
	public ToolDeclaration declaration() {
		return DECLARATION;
	}

	@Override
	public IssueSearchResult call(ToolArguments arguments) {
		List<String> environments = arguments.get(ENVIRONMENTS);
		String release = arguments.get(RELEASE);
		String cursor = arguments.get(CURSOR);
		boolean muted = IssueController.MUTED.equals(arguments.get(STATUS));
		List<String> caveats = new ArrayList<>();
		ToolSupport.Window window = ToolSupport.window(arguments, FROM, TO, muted ? new ArrayList<>() : caveats);
		ToolSupport.Projects projects = support.projects();
		List<Long> projectIds = projects.resolve(arguments.get(PROJECT_SLUGS));
		support.requireKnownEnvironments(environments);
		support.requireKnownRelease(release);
		String appliedStatus = status(arguments, caveats);
		String appliedSort = arguments.get(SORT);
		int size = ToolSupport.limit(arguments, LIMIT, "Issues", caveats);

		SearchQuery search = ToolSupport.readingCursor(cursor,
				() -> buildIssueSearchQuery(projectIds, environments, appliedStatus, release, window.fromInstant(),
						window.toInstant(), arguments.get(TITLE_CONTAINS), SORTS.get(appliedSort), cursor));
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
			mapped.put("users_affected", rs.getLong("users_affected"));
			mapped.put("drops_new_events", rs.getBoolean("drops_new_events"));
			mapped.put("dropped_event_count", rs.getLong("dropped_event_count"));
			java.sql.Timestamp lastDropped = rs.getTimestamp("last_dropped_at");
			mapped.put("last_dropped_at", lastDropped == null ? null : lastDropped.toInstant().toString());
			return mapped;
		}, search.params().toArray());

		List<IssuePayload> matched = rows.stream().map(row -> payload(row, projects, muted)).toList();
		int returned = support.rowsThatFit(matched, size);
		KeysetPage.Page page = IssueController.issuePage(SORTS.get(appliedSort)).paginate(rows, returned);
		if (page.nextCursor() != null) {
			caveats.add("More Issues matched than the " + returned + " returned. Pass next_cursor back as cursor to read "
					+ "the rest" + (returned == size && size < MAX_LIMIT ? ", raise limit to at most " + MAX_LIMIT : "")
					+ ", or narrow the filter. This page is not the whole answer.");
		}
		List<IssuePayload> issues = matched.subList(0, returned);
		if (muted) {
			caveats.add((issues.isEmpty() ? "No Issue matched. " : "")
					+ "Muting is a decision, not telemetry in a window, so every muted Issue matching the other "
					+ "filters is returned, from and to were not applied and no window is returned.");
		}
		else if (issues.isEmpty()) {
			caveats.add("No Issue matched. An Issue is in the window when it was last seen after " + window.from()
					+ " and first seen before " + window.to() + ", so an older Issue that has gone quiet is "
					+ "outside it rather than absent.");
		}
		return new IssueSearchResult(muted ? null : window, issues, page.nextCursor(), caveats);
	}

	private static IssuePayload payload(Map<String, Object> row, ToolSupport.Projects projects, boolean muted) {
		return new IssuePayload((Long) row.get("id"), projects.slug((Long) row.get("project_id")),
				(String) row.get("title"), (String) row.get("culprit"), (String) row.get("level"),
				row.get("first_seen").toString(), row.get("last_seen").toString(), (Long) row.get("event_count"),
				(Long) row.get("users_affected"),
				muted ? (Boolean) row.get("drops_new_events") : null,
				muted ? (Long) row.get("dropped_event_count") : null,
				muted ? (String) row.get("last_dropped_at") : null);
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

	private static String status(ToolArguments arguments, List<String> caveats) {
		if (arguments.omits(STATUS)) {
			caveats.add("status was not supplied, so the default of '" + DEFAULT_STATUS
					+ "' was applied, so resolved and muted Issues are not in this result. Call again with "
					+ "status=resolved or status=muted to see those.");
		}
		return arguments.get(STATUS);
	}

}
