package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.jspecify.annotations.Nullable;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
@Order(2)
class IssueSearchTool implements Tool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record IssueSearchResult(ToolSupport.@Nullable Window window, @Nullable Long matched,
			@Nullable Long matched_at_least, int returned, List<IssuePayload> issues, @Nullable String next_cursor,
			List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record IssuePayload(long id, @Nullable String project_slug, String status, String title, @Nullable String culprit,
			String level, String first_seen, String last_seen, long events_received_all_time,
			long application_users_affected, @Nullable Boolean drops_new_events, @Nullable Long events_dropped,
			@Nullable String last_dropped) {
	}

	private static final String BOTH = "both";

	static final String DEFAULT_STATUS = BOTH;

	static final int DEFAULT_LIMIT = 25;

	static final int MAX_LIMIT = IssueController.PAGE_SIZE;

	static final List<String> STATUSES = Stream.concat(Stream.of(BOTH), IssueController.STATUSES.stream())
		.toList();

	private static final Map<String, String> SORTS = sorts();

	private static Map<String, String> sorts() {
		Map<String, String> sorts = new LinkedHashMap<>();
		sorts.put("last_seen", "last_seen");
		sorts.put("events_received_all_time", "count");
		sorts.put("first_seen", "first_seen");
		return Collections.unmodifiableMap(sorts);
	}

	private static final String DEFAULT_SORT = "last_seen";

	private static final ToolInput<List<String>> ENVIRONMENTS = ToolInput.texts("environments")
		.describedAs("Issues with an Event in these Environment Names from list_projects.");

	private static final ToolInput<String> STATUS = ToolInput.oneOf("status", STATUSES).withDefault(DEFAULT_STATUS);

	private static final ToolInput<String> RELEASE = ToolInput.text("release")
		.describedAs("Issues with an Event in this exact version from list_projects, such as shop@1.4.2. "
				+ "environments, from and to then apply to that version's Events.");

	private static final ToolInput<String> TITLE_CONTAINS = ToolInput.text("title_contains")
		.describedAs("Also matches the Culprit.");

	private static final ToolInput<String> SORT = ToolInput.oneOf("sort", SORTS.keySet())
		.describedAs("Each sorts newest or largest first.")
		.withDefault(DEFAULT_SORT);

	private static final ToolInput<Integer> LIMIT = ToolInput.between("limit", 1, MAX_LIMIT)
		.withDefault(DEFAULT_LIMIT);

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_issues", """
			List Issues, the error Events Outpost grouped as one failure, seen in a time window, most recently \
			seen first. By default includes unresolved and resolved Issues.""",
			CommonInputs.PROJECT_SLUGS, ENVIRONMENTS, STATUS, RELEASE, TITLE_CONTAINS, CommonInputs.FROM,
			CommonInputs.TO, SORT, LIMIT, PageCursor.INPUT);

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
		PageCursor cursor = PageCursor.open(DECLARATION, arguments);
		List<String> environments = arguments.get(ENVIRONMENTS);
		String release = arguments.get(RELEASE);
		String status = arguments.get(STATUS);
		String title = arguments.get(TITLE_CONTAINS);
		boolean muted = IssueController.MUTED.equals(status);
		ToolSupport.Window window = ToolSupport.window(arguments, CommonInputs.FROM, CommonInputs.TO, cursor.firstReadAt());
		ToolSupport.Projects projects = support.projects();
		List<Long> projectIds = projects.resolve(arguments.get(CommonInputs.PROJECT_SLUGS));
		support.requireKnownEnvironments(environments);
		support.requireKnownRelease(release);
		String sort = SORTS.get(arguments.get(SORT));

		SearchQuery search = cursor.reading(() -> buildIssueSearchQuery(projectIds, environments, status, release,
				window.fromInstant(), window.toInstant(), title, sort, cursor.position()));
		List<Map<String, Object>> rows = jdbc.query(search.sql(), (rs, row) -> {
			Map<String, Object> mapped = new LinkedHashMap<>();
			mapped.put("id", rs.getLong("id"));
			mapped.put("project_id", rs.getLong("project_id"));
			mapped.put("status", rs.getString("status"));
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

		IssueFilter filter = new IssueFilter(projectIds, environments, statuses(status), release, window.fromInstant(),
				window.toInstant(), title);
		BoundedCount matched = support.matched(IssueController.buildIssueCountQuery(filter));
		List<String> caveats = new ArrayList<>();
		if (!cursor.isFirstPage()) {
			BoundedCount changed = support.matched(IssueController.buildIssuesReceivingEventsSinceQuery(
					arguments.omits(CommonInputs.TO) ? filter.until(null) : filter, cursor.firstReadAt()));
			caveats.addAll(changedSinceTheFirstPage(changed));
		}
		boolean nothingMatched = rows.isEmpty() && cursor.isFirstPage();
		if (rows.isEmpty() && !nothingMatched) {
			caveats.add("No Issue is left after the previous page.");
		}
		if (muted) {
			caveats.add((nothingMatched ? "No Issue matched. " : "")
					+ "Muting is a decision, not telemetry in a window, so every muted Issue matching the other "
					+ "filters is returned, from and to were not applied and no window is returned.");
		}
		else if (nothingMatched) {
			String where = release == null || release.isBlank() ? "" : " in that Release";
			caveats.add("No Issue matched. An Issue is in the window when it was last seen" + where + " after "
					+ window.from() + " and first seen" + where + " before " + window.to()
					+ ", so an older Issue that has gone quiet" + where + " is outside it rather than absent.");
		}
		if (nothingMatched) {
			caveats.addAll(matchesOfAnotherStatus(filter, muted ? " between " + window.from() + " and " + window.to() : ""));
		}
		KeysetPage page = IssueController.issuePage(sort);
		return support.budget().page(rows, arguments.get(LIMIT), shown -> new IssueSearchResult(muted ? null : window,
				matched.matched(), matched.matchedAtLeast(), shown.size(),
				shown.stream().map(row -> payload(row, projects, muted)).toList(),
				shown.size() < rows.size() ? cursor.after(page.cursorAfter(shown.getLast())) : null, caveats));
	}

	private List<String> matchesOfAnotherStatus(IssueFilter filter, String period) {
		List<String> matches = new ArrayList<>();
		for (String status : IssueController.STATUSES) {
			if (!filter.statuses().contains(status)) {
				String label = IssueController.MUTED.equals(status) ? "muted (all time)" : status;
				BoundedCount matched = support.matched(IssueController.buildIssueCountQuery(filter.withStatus(status)));
				if (matched.matched() == null) {
					matches.add("over " + matched.matchedAtLeast() + " " + label);
				}
				else if (matched.matched() > 0) {
					matches.add(matched.matched() + " " + label);
				}
			}
		}
		return matches.isEmpty() ? List.of()
				: List.of("Issues of another status match the other filters" + period + ": " + String.join(", ", matches)
						+ ". Pass that status to list them.");
	}

	private static List<String> changedSinceTheFirstPage(BoundedCount changed) {
		if (changed.matched() != null && changed.matched() == 0) {
			return List.of();
		}
		return List.of((changed.matched() != null ? changed.matched() : "Over " + changed.matchedAtLeast())
				+ " matching Issues received Events after the first page was read and may be missing from these pages; "
				+ "omit cursor to read from the start.");
	}

	@Override
	public Set<String> fieldsAnotherToolReturnsWhole() {
		return Set.of("title", "culprit");
	}

	private static IssuePayload payload(Map<String, Object> row, ToolSupport.Projects projects, boolean muted) {
		return new IssuePayload((Long) row.get("id"), projects.slug((Long) row.get("project_id")),
				(String) row.get("status"), (String) row.get("title"), (String) row.get("culprit"), (String) row.get("level"),
				row.get("first_seen").toString(), row.get("last_seen").toString(), (Long) row.get("event_count"),
				(Long) row.get("users_affected"),
				muted ? (Boolean) row.get("drops_new_events") : null,
				muted ? (Long) row.get("dropped_event_count") : null,
				muted ? (String) row.get("last_dropped_at") : null);
	}

	static SearchQuery buildIssueSearchQuery(List<Long> project, List<String> environment, String status,
			String release, Instant from, Instant to, String query, String sort, String cursor) {
		Function<String, SearchQuery> page = selected -> IssueController.buildIssueQuery(project, environment,
				selected, release, from, to, query, sort, cursor);
		List<SearchQuery> pages = statuses(status).stream().map(page).toList();
		if (pages.size() == 1) {
			return pages.getFirst();
		}
		return new SearchQuery(pages.stream().map(SearchQuery::sql).collect(Collectors.joining(") UNION ALL (", "(", ")"))
				+ IssueController.issuePage(sort).build(null).sql(),
				pages.stream().flatMap(each -> each.params().stream()).toList());
	}

	static List<String> statuses(String status) {
		return BOTH.equals(status) ? List.of("unresolved", "resolved") : List.of(status);
	}

	static List<String> sortKeys() {
		return List.copyOf(SORTS.keySet());
	}

	static String controllerSort(String sort) {
		return SORTS.get(sort);
	}

}
