package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
@Order(10)
class TransactionSearchTool implements Tool {

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record TransactionSearchResult(ToolSupport.Window window, String project_slug, String name,
			@Nullable String op, @Nullable Long matched, @Nullable Long matched_at_least, int returned,
			long transactions_in_traces_with_errors, List<TransactionPayload> transactions, @Nullable String next_cursor,
			List<String> caveats) {
	}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record TransactionPayload(String trace_id, String environment, @Nullable String release,
			String start_ts, double duration_ms, @Nullable String span_status) {
	}

	private record TransactionRow(UUID id, Instant startTs, TransactionPayload transaction) {

		String position(String sort) {
			return SORTS.get(sort)
				.cursorAfter(Map.of("id", id, "start_ts", startTs, "duration_ms", transaction.duration_ms()));
		}
	}

	static final int DEFAULT_LIMIT = 10;

	static final int MAX_LIMIT = 50;

	static final String NO_OP = "(none)";

	private static final Map<String, KeysetPage> SORTS = sorts();

	private static Map<String, KeysetPage> sorts() {
		Map<String, KeysetPage> sorts = new LinkedHashMap<>();
		sorts.put("duration_ms", KeysetPage.of(KeysetPage.KeyColumn.doubles("duration_ms"),
				KeysetPage.KeyColumn.uuid("id"), MAX_LIMIT));
		sorts.put("start_ts", KeysetPage.of(KeysetPage.KeyColumn.instant("start_ts"), KeysetPage.KeyColumn.uuid("id"),
				MAX_LIMIT));
		return Collections.unmodifiableMap(sorts);
	}

	private static final String DEFAULT_SORT = "duration_ms";

	private static final ToolInput<String> PROJECT_SLUG = ToolInput.text("project_slug")
		.describedAs("Slug from list_projects.")
		.required("a slug from list_projects");

	private static final ToolInput<String> NAME = ToolInput.text("name")
		.describedAs("Exact name from performance_overview.")
		.required("a Transaction Group name from performance_overview");

	private static final ToolInput<String> OP = ToolInput.text("op")
		.describedAs("Exact op from performance_overview. May be omitted when the name has one op.");

	private static final ToolInput<String> SORT = ToolInput.oneOf("sort", SORTS.keySet())
		.describedAs("start_ts lists the most recent first.")
		.withDefault(DEFAULT_SORT);

	private static final ToolInput<Integer> LIMIT = ToolInput.between("limit", 1, MAX_LIMIT)
		.withDefault(DEFAULT_LIMIT);

	private static final ToolDeclaration DECLARATION = ToolDeclaration.of("list_transactions", """
			List the received Transactions of one Transaction Group, slowest first, each with the trace_id \
			get_trace takes. Name the group by the project_slug, name and op performance_overview reports.""",
			PROJECT_SLUG, NAME, OP, CommonInputs.ENVIRONMENTS, CommonInputs.RELEASE, SORT,
			CommonInputs.STATISTICS_FROM, CommonInputs.TO, LIMIT, PageCursor.INPUT);

	private final JdbcTemplate jdbc;

	private final ToolSupport support;

	TransactionSearchTool(ToolSupport support) {
		this.jdbc = support.jdbc();
		this.support = support;
	}

	@Override
	public ToolDeclaration declaration() {
		return DECLARATION;
	}

	@Override
	public TransactionSearchResult call(ToolArguments arguments) {
		PageCursor cursor = PageCursor.open(DECLARATION, arguments);
		String projectSlug = arguments.get(PROJECT_SLUG);
		String name = arguments.get(NAME);
		List<String> environments = arguments.get(CommonInputs.ENVIRONMENTS);
		String release = arguments.get(CommonInputs.RELEASE);
		ToolSupport.Window requested = ToolSupport.window(arguments, CommonInputs.STATISTICS_FROM, CommonInputs.TO,
				cursor.firstReadAt());
		ToolSupport.Projects projects = support.projects();
		long projectId = projects.resolve(List.of(projectSlug)).get(0);
		support.requireKnownEnvironments(environments);
		support.requireKnownRelease(release);
		String sort = arguments.get(SORT);

		List<String> caveats = new ArrayList<>();
		TimeWindow window = ToolSupport.statisticsWindow(requested, caveats);
		String op = arguments.omits(OP) ? onlyOp(projectId, name, window) : arguments.get(OP);

		TransactionFilter group = TransactionFilter.of(List.of(projectId), environments, release, window)
			.inGroup(name, NO_OP.equals(op) ? null : op);
		SearchQuery search = cursor.reading(() -> buildTransactionSearchQuery(group, sort, cursor.position()));
		List<TransactionRow> rows = jdbc.query(search.sql(),
				(rs, row) -> new TransactionRow(rs.getObject("id", UUID.class), rs.getTimestamp("start_ts").toInstant(),
						new TransactionPayload(rs.getString("trace_id"), rs.getString("environment"), rs.getString("release"),
								rs.getTimestamp("start_ts").toInstant().toString(), rs.getDouble("duration_ms"),
								rs.getString("status"))),
				search.params().toArray());
		if (rows.isEmpty()) {
			caveats.add("No Transaction matched between " + window.from() + " and " + window.to() + ". The group is "
					+ "matched exactly: name and op must be character-for-character what performance_overview reported.");
		}

		BoundedCount matched = support.matched(buildTransactionCountQuery(group));
		SearchQuery errors = buildErrorCountQuery(group);
		long withErrors = jdbc.queryForObject(errors.sql(), Long.class, errors.params().toArray());
		return support.budget().page(rows, arguments.get(LIMIT),
				shown -> new TransactionSearchResult(ToolSupport.Window.of(window), projectSlug, name, op, matched.matched(),
						matched.matchedAtLeast(), shown.size(), withErrors,
						shown.stream().map(TransactionRow::transaction).toList(),
						shown.size() < rows.size() ? cursor.after(shown.getLast().position(sort)) : null,
						caveats));
	}

	@Nullable
	private String onlyOp(long projectId, String name, TimeWindow window) {
		SearchQuery search = buildOpsOfNameQuery(projectId, name, window);
		List<String> ops = jdbc.query(search.sql(), (rs, row) -> Objects.requireNonNullElse(rs.getString("op"), NO_OP),
				search.params().toArray());
		if (ops.size() > 1) {
			throw new RefusedInputException("The Transaction Group name '" + name + "' has several ops in this window: "
					+ String.join(", ", ops) + ". Pass one as op.");
		}
		return ops.isEmpty() ? null : ops.getFirst();
	}

	static SearchQuery buildOpsOfNameQuery(long projectId, String name, TimeWindow window) {
		StringBuilder sql = new StringBuilder("SELECT op FROM txn WHERE 1=1");
		List<Object> params = new ArrayList<>();
		TransactionFilter.of(List.of(projectId), null, null, window).named(name, TransactionFilter.Op.ANY).appendTo(sql, params);
		sql.append(" GROUP BY op ORDER BY op NULLS LAST");
		return new SearchQuery(sql.toString(), params);
	}

	static SearchQuery buildTransactionSearchQuery(TransactionFilter filter, String sort, @Nullable String cursor) {
		StringBuilder sql = new StringBuilder("""
				SELECT id, trace_id, environment, release, start_ts, duration_ms, status
				FROM txn WHERE 1=1""");
		List<Object> params = new ArrayList<>();
		filter.appendTo(sql, params);
		KeysetPage.Tail tail = SORTS.get(sort).build(cursor);
		sql.append(tail.sql());
		params.addAll(tail.params());
		return new SearchQuery(sql.toString(), params);
	}

	static SearchQuery buildTransactionCountQuery(TransactionFilter filter) {
		StringBuilder sql = new StringBuilder("SELECT 1 FROM txn WHERE 1=1");
		List<Object> params = new ArrayList<>();
		filter.appendTo(sql, params);
		return new SearchQuery(BoundedCount.of(sql.toString()), params);
	}

	static SearchQuery buildErrorCountQuery(TransactionFilter filter) {
		return TransactionGroupController.buildErrorQuery(filter);
	}

	static KeysetPage pageSortedBy(String sort) {
		return SORTS.get(sort);
	}

	static List<String> sortKeys() {
		return List.copyOf(SORTS.keySet());
	}

}
