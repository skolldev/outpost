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
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

@Component
@Order(9)
class PerformanceOverviewTool implements Tool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record PerformanceOverviewResult(ToolSupport.Window window, @Nullable Long matched,
			@Nullable Long matched_at_least, int returned, long groups_below_5_transactions,
			List<TransactionGroupPayload> transaction_groups, @Nullable List<GroupKey> next_group_keys,
			@Nullable String next_cursor, List<String> caveats) {

		private PerformanceOverviewResult withNextGroupKeys(List<GroupKey> keys) {
			return new PerformanceOverviewResult(window, matched, matched_at_least, returned, groups_below_5_transactions,
					transaction_groups, keys, next_cursor, caveats);
		}
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record GroupKey(@Nullable String project_slug, String name, @Nullable String op) {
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

	private static final int MAX_PREVIEW_BYTES = 1024;

	static final int DEFAULT_LIMIT = 20;

	private static final ToolInput<String> NAME_CONTAINS = ToolInput.text("name_contains");

	private static final ToolInput<String> SORT = ToolInput.oneOf("sort", SORTS.keySet())
		.withDefault(DEFAULT_SORT);

	private static final ToolInput<Integer> LIMIT = ToolInput
		.between("limit", 1, TransactionGroupController.maxGroups())
		.withDefault(DEFAULT_LIMIT);

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("performance_overview", """
			Rank Transaction Groups, a Project's recurring requests or jobs keyed by name and op, by time spent, \
			worst first. It answers what is slow; list_issues answers what is broken. Figures cover the \
			Transactions received, a sample when an SDK samples traces.""",
			CommonInputs.PROJECT_SLUGS, CommonInputs.ENVIRONMENTS, CommonInputs.RELEASE, NAME_CONTAINS, SORT,
			CommonInputs.STATISTICS_FROM, CommonInputs.TO, LIMIT, PageCursor.INPUT);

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
		List<String> environments = arguments.get(CommonInputs.ENVIRONMENTS);
		String release = arguments.get(CommonInputs.RELEASE);
		ToolSupport.Window requested = ToolSupport.window(arguments, CommonInputs.STATISTICS_FROM, CommonInputs.TO,
				cursor.firstReadAt());
		ToolSupport.Projects projects = support.projects();
		List<Long> projectIds = projects.resolve(arguments.get(CommonInputs.PROJECT_SLUGS));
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
			if (belowTheFloor > 0) {
				caveats.add("No Transaction Group is ranked: each one received holds fewer than "
						+ TransactionGroupController.minSamples() + " Transactions, too few for its percentiles to mean much.");
			}
			else if (release != null && arguments.omits(CommonInputs.STATISTICS_FROM) && arguments.omits(CommonInputs.TO)) {
				caveats.add("No Transaction matched this Release and the other filters between " + window.from() + " and "
						+ window.to() + ". To check the preceding window, pass " + window.from() + " as to.");
			}
			else {
				caveats.add("No Transaction was received that matches, so there is no Transaction Group to rank.");
			}
		}
		ResponseBudget budget = support.budget();
		PerformanceOverviewResult page = budget.page(groups, arguments.get(LIMIT),
				shown -> new PerformanceOverviewResult(ToolSupport.Window.of(window), matched.matched(),
						matched.matchedAtLeast(), shown.size(), belowTheFloor,
						shown.stream().map(RankedGroup::group).toList(), null,
						shown.size() < groups.size() ? cursor.after(position(shown.getLast(), ranking)) : null, caveats));
		return preview(page, groups.subList(page.returned(), groups.size()), budget);
	}

	private static PerformanceOverviewResult preview(PerformanceOverviewResult page, List<RankedGroup> remaining,
			ResponseBudget budget) {
		if (remaining.isEmpty()) {
			return page;
		}
		int ceiling = Math.min(ResponseBudget.MAX_BYTES, budget.bytes(page) + MAX_PREVIEW_BYTES);
		int available = ceiling - budget.bytes(page.withNextGroupKeys(List.of()));
		List<GroupKey> keys = new ArrayList<>();
		for (RankedGroup row : remaining) {
			TransactionGroupPayload group = row.group();
			GroupKey key = new GroupKey(group.project_slug(), group.name(), group.op());
			available -= budget.bytes(key) + (keys.isEmpty() ? 0 : 1);
			if (available < 0) {
				break;
			}
			keys.add(key);
		}
		return keys.isEmpty() ? page : page.withNextGroupKeys(keys);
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
