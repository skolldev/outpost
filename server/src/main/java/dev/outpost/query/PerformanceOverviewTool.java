package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.sql.Array;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.ToDoubleFunction;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

@Component
class PerformanceOverviewTool implements Tool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record PerformanceOverviewResult(ToolSupport.Window window, @Nullable Long matched,
			@Nullable Long matched_at_least, long groups_below_5_transactions,
			List<TransactionGroupPayload> transaction_groups, @Nullable String next_cursor, List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record TransactionGroupPayload(@Nullable String project_slug, String name, @Nullable String op,
			long transactions_received, String last_transaction_at, double total_ms, double avg_ms, double max_ms,
			double p50_ms, double p95_ms, double p99_ms) {
	}

	private record RankedGroup(long projectId, TransactionGroupPayload group) {
	}

	private record Ranking(String controllerSort, ToDoubleFunction<TransactionGroupPayload> value) {
	}

	private static final Map<String, Ranking> SORTS = sorts();

	private static Map<String, Ranking> sorts() {
		Map<String, Ranking> sorts = new LinkedHashMap<>();
		sorts.put("total_ms", new Ranking("total_ms", TransactionGroupPayload::total_ms));
		sorts.put("p95_ms", new Ranking("p95", TransactionGroupPayload::p95_ms));
		sorts.put("p50_ms", new Ranking("p50", TransactionGroupPayload::p50_ms));
		sorts.put("transactions_received", new Ranking("count", TransactionGroupPayload::transactions_received));
		return Collections.unmodifiableMap(sorts);
	}

	private static final String DEFAULT_SORT = "total_ms";

	static final int DEFAULT_LIMIT = 20;

	private static final ToolInput<List<String>> PROJECT_SLUGS = ToolInput.texts("project_slugs",
			"Project slugs from list_projects. Omit for every Project.");

	private static final ToolInput<List<String>> ENVIRONMENTS = ToolInput.texts("environments",
			"Environment Names from list_projects. Matched exactly. "
			+ "Omit for every Environment.");

	private static final ToolInput<String> RELEASE = ToolInput.text("release",
			"Exact release version, e.g. shop@1.4.2; list_projects "
			+ "shows each Project's recent versions. Narrows which Transactions are measured; it does not "
			+ "split the groups.");

	private static final ToolInput<String> NAME_CONTAINS = ToolInput.text("name_contains",
			"Case-insensitive substring of the Transaction Group name.");

	private static final ToolInput<String> SORT = ToolInput.oneOf("sort", SORTS.keySet(),
			"total_ms (the default), p95_ms, p50_ms or "
			+ "transactions_received. All rank worst first.")
		.withDefault(DEFAULT_SORT);

	private static final ToolInput<String> FROM = ToolInput.text("from",
			"Start of the window: an ISO-8601 instant, or an ISO-8601 "
			+ "duration such as PT1H or P2D meaning that far back from `to`. Defaults to "
			+ ToolSupport.DEFAULT_WINDOW_DAYS + " days before `to`; anything earlier than 30 days before "
			+ "`to` is clamped.")
		.withDefault(ToolSupport.DEFAULT_FROM);

	private static final ToolInput<String> TO = ToolInput.text("to",
			"End of the window as an ISO-8601 instant. Defaults to now.");

	private static final ToolInput<Integer> LIMIT = ToolInput.between("limit", 1, TransactionGroupController.maxGroups(),
			"Transaction Groups to return. Defaults to " + DEFAULT_LIMIT
			+ ".")
		.withDefault(DEFAULT_LIMIT);

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("performance_overview", """
			Transaction Groups ranked by duration, worst first. A Transaction Group is the recurring \
			activity that Transactions sharing a Project, name and op are instances of, typically a route \
			or a job. Answers "what is slow"; it does not answer "what is broken", which is list_issues. To \
			see the Transactions behind one group, call list_transactions with its name and op. The numbers \
			describe the Transactions Outpost received, a sample whenever the SDK samples traces.""",
			PROJECT_SLUGS, ENVIRONMENTS, RELEASE, NAME_CONTAINS, SORT, FROM, TO, LIMIT, PageCursor.INPUT);

	private final JdbcTemplate jdbc;

	private final ToolSupport support;

	private final ObjectMapper mapper;

	PerformanceOverviewTool(ToolSupport support, ObjectMapper mapper) {
		this.jdbc = support.jdbc();
		this.support = support;
		this.mapper = mapper;
	}

	@Override
	public ToolDeclaration declaration() {
		return DECLARATION;
	}

	@Override
	public PerformanceOverviewResult call(ToolArguments arguments) {
		PageCursor cursor = PageCursor.open(DECLARATION, arguments);
		List<String> environments = arguments.get(ENVIRONMENTS);
		String release = arguments.get(RELEASE);
		ToolSupport.Window requested = ToolSupport.window(arguments, FROM, TO, cursor.firstReadAt());
		ToolSupport.Projects projects = support.projects();
		List<Long> projectIds = projects.resolve(arguments.get(PROJECT_SLUGS));
		support.requireKnownEnvironments(environments);
		support.requireKnownRelease(release);
		Ranking ranking = SORTS.get(arguments.get(SORT));

		List<String> caveats = new ArrayList<>();
		TimeWindow window = ToolSupport.statisticsWindow(requested, caveats);
		TransactionFilter filter = TransactionFilter.of(projectIds, environments, release, window).containing(arguments.get(NAME_CONTAINS));

		SearchQuery search = buildPerformanceOverviewQuery(filter, ranking.controllerSort(),
				cursor.reading(() -> position(cursor)));
		List<RankedGroup> groups = jdbc.query(search.sql(), (rs, row) -> {
			Array percentiles = rs.getArray("percentiles");
			Double[] p = (Double[]) percentiles.getArray();
			return new RankedGroup(rs.getLong("project_id"), new TransactionGroupPayload(
					projects.slug(rs.getLong("project_id")), rs.getString("name"), rs.getString("op"), rs.getLong("txn_count"),
					rs.getTimestamp("last_seen").toInstant().toString(), rs.getDouble("total_ms"), rs.getDouble("avg_ms"),
					rs.getDouble("max_ms"), p[0], p[1], p[2]));
		}, search.params().toArray());

		SearchQuery cardinality = buildPerformanceCardinalityQuery(filter);
		TransactionGroupController.GroupCounts counts = jdbc.queryForObject(cardinality.sql(),
				TransactionGroupController::mapGroupCounts, cardinality.params().toArray());
		BoundedCount matched = BoundedCount.of(counts.ranked());
		long belowTheFloor = counts.distinct() - counts.ranked();
		if (groups.isEmpty()) {
			caveats.add(belowTheFloor > 0
					? "No Transaction Group is ranked: each one received holds fewer than "
							+ TransactionGroupController.minSamples() + " Transactions, too few for its percentiles to mean much."
					: "No Transaction was received that matches, so there is no Transaction Group to rank.");
		}
		return support.budget().page(groups, arguments.get(LIMIT),
				shown -> new PerformanceOverviewResult(ToolSupport.Window.of(window), matched.matched(),
						matched.matchedAtLeast(), belowTheFloor, shown.stream().map(RankedGroup::group).toList(),
						shown.size() < groups.size() ? cursor.after(position(shown.getLast(), ranking)) : null, caveats));
	}

	private TransactionGroupController.@Nullable GroupPosition position(PageCursor cursor) {
		if (cursor.isFirstPage()) {
			return null;
		}
		try {
			return mapper.readValue(cursor.position(), TransactionGroupController.GroupPosition.class);
		}
		catch (JacksonException e) {
			throw new KeysetPage.InvalidCursorException(e);
		}
	}

	private String position(RankedGroup last, Ranking ranking) {
		return mapper.writeValueAsString(new TransactionGroupController.GroupPosition(ranking.value().applyAsDouble(last.group()),
				last.projectId(), last.group().name(), last.group().op()));
	}

	static SearchQuery buildPerformanceOverviewQuery(TransactionFilter filter, String sort,
			TransactionGroupController.@Nullable GroupPosition after) {
		return TransactionGroupController.buildLeaderboardQuery(filter, sort, after);
	}

	static SearchQuery buildPerformanceCardinalityQuery(TransactionFilter filter) {
		return TransactionGroupController.buildGroupCountsQuery(filter);
	}

	static List<String> sortKeys() {
		return List.copyOf(SORTS.keySet());
	}

	static String controllerSort(String sort) {
		return SORTS.get(sort).controllerSort();
	}

}
