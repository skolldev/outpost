package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

class McpToolQueryReuseTest {

	private static final Path TOOLS = Path.of("src/main/java/dev/outpost/query");

	private static final Set<String> TOOLS_WITH_THEIR_OWN_SQL = Set.of("IssueContextTool.java",
			"TransactionSearchTool.java");

	@Test
	void noToolDeclaresSqlOfItsOwn() throws IOException {
		assertThat(TOOLS).as("the Tool sources are not where this test expects them").isDirectory();

		List<String> offenders = new ArrayList<>();
		try (Stream<Path> sources = Files.list(TOOLS)) {
			for (Path source : sources.filter(path -> path.getFileName().toString().contains("Tool")).toList()) {
				String name = source.getFileName().toString();
				if (TOOLS_WITH_THEIR_OWN_SQL.contains(name)) {
					continue;
				}
				String text = Files.readString(source, StandardCharsets.UTF_8);
				if (text.contains("SELECT ") && text.contains(" FROM ")) {
					offenders.add(name);
				}
			}
		}
		assertThat(offenders)
			.as("Tools carrying SQL of their own. Call the controller's build…Query factory instead, so the "
					+ "statement arrives with its performance guard (ADR-0016); if the question is genuinely new, "
					+ "write a guard for it and add the file to TOOLS_WITH_THEIR_OWN_SQL")
			.isEmpty();
	}

	@Test
	void findIssuesRunsTheIssueListsOwnStatement() {
		Instant to = Instant.now();
		Instant from = to.minus(14, ChronoUnit.DAYS);
		List<Long> project = List.of(7L);
		List<String> environment = List.of("production");

		assertThat(IssueSearchTool.buildIssueSearchQuery(project, environment, "unresolved", "shop@1.0.0", from, to,
				"checkout", "last_seen", null))
			.isEqualTo(IssueController.buildIssueQuery(project, environment, "unresolved", "shop@1.0.0", from, to,
					"checkout", "last_seen", null));
	}

	@Test
	void everyFindIssuesSortReachesAnOrderOfItsOwn() {
		assertThat(IssueSearchTool.sortKeys().stream()
			.map(IssueSearchTool::controllerSort)
			.map(IssueController::issuePage)
			.distinct()).as("issue list orders reached by the find_issues sorts %s", IssueSearchTool.sortKeys())
			.hasSameSizeAs(IssueSearchTool.sortKeys());
	}

	@Test
	void searchLogsRunsTheLogStreamsOwnStatement() {
		Instant to = Instant.now();
		Instant from = to.minus(14, ChronoUnit.DAYS);
		LogRecordFilter filter = LogRecordFilter.of(List.of(7L), List.of("production"), List.of("error"), null,
				"shop@1.0.0", "timeout", List.of("order.id=137"), List.of("user.id=42"), TimeWindow.between(from, to));

		assertThat(LogSearchTool.buildLogSearchQuery(filter, null)).isEqualTo(LogController.buildLogQuery(filter, null));
	}

	@Test
	void theSurroundingLogWindowRunsTheLogStreamsOwnStatement() {
		Instant at = Instant.now();

		assertThat(IssueContextTool.buildSurroundingLogQuery(7L, at.minus(5, ChronoUnit.MINUTES), at))
			.isEqualTo(LogController.buildLogQuery(
					LogRecordFilter.inProject(7L, TimeWindow.between(at.minus(5, ChronoUnit.MINUTES), at)), null));
	}

	@Test
	void performanceOverviewRunsTheLeaderboardsOwnStatements() {
		Instant to = Instant.now();
		Instant from = to.minus(7, ChronoUnit.DAYS);
		TransactionFilter filter = TransactionFilter
			.of(List.of(7L), List.of("production"), "shop@1.0.0", TimeWindow.between(from, to))
			.containing("checkout");

		for (String sort : TransactionGroupController.sortKeys()) {
			assertThat(PerformanceOverviewTool.buildPerformanceOverviewQuery(filter, sort))
				.as("performance_overview sorted by %s", sort)
				.isEqualTo(TransactionGroupController.buildLeaderboardQuery(filter, sort));
		}
		assertThat(PerformanceOverviewTool.buildPerformanceCardinalityQuery(filter))
			.isEqualTo(TransactionGroupController.buildDistinctGroupQuery(filter));
	}

	@Test
	void findTransactionsCountsErrorsWithTheGroupDetailsOwnStatement() {
		Instant to = Instant.now();
		TransactionFilter filter = TransactionFilter
			.of(List.of(7L), List.of("production"), "shop@1.0.0", TimeWindow.between(to.minus(7, ChronoUnit.DAYS), to))
			.inGroup("GET /api/checkout", "http.server");

		assertThat(TransactionSearchTool.buildErrorCountQuery(filter))
			.isEqualTo(TransactionGroupController.buildErrorQuery(filter));
	}

	@Test
	void theUptimeReadIsNotDeclaredTwice() throws IOException {
		Path controller = Path.of("src/main/java/dev/outpost/uptime/UptimeController.java");
		assertThat(controller).as("the uptime controller is not where this test expects it").isRegularFile();

		String text = Files.readString(controller, StandardCharsets.UTF_8);
		assertThat(text)
			.as("UptimeController declares statements over the uptime read tables again; it must delegate to "
					+ "UptimeStatusService, which uptime_status reads through too")
			.doesNotContain("FROM uptime_check")
			.doesNotContain("FROM uptime_incident");
	}

	@Test
	void getEventRawRunsTheEventLookupAloneAndNotThePagesNeighbourProbes() {
		UUID id = UUID.fromString("0f4c2f4e-9b3a-4a1e-8f2b-6d5c1a2b3c4d");
		List<QueryPlans.Built> page = QueryPlans.eventDetail(id, 7L, Instant.now());

		assertThat(QueryPlans.eventRaw(id).sql()).isEqualTo(IssueController.EVENT_BY_ID);
		assertThat(page).as("the event detail page's statements").hasSize(3);
		assertThat(page.get(0).sql()).isEqualTo(IssueController.EVENT_BY_ID);
		assertThat(page.stream().skip(1).map(QueryPlans.Built::sql))
			.as("the neighbour probes get_event_raw does not issue")
			.containsExactly(IssueController.NEWER_EVENT_IN_ISSUE, IssueController.OLDER_EVENT_IN_ISSUE);
	}

	@Test
	void everyRankingTheToolOffersIsOneTheLeaderboardWhitelists() {
		assertThat(PerformanceOverviewTool.sortKeys()).isNotEmpty()
			.allSatisfy(sort -> assertThat(TransactionGroupController.sortKeys())
				.as("performance_overview sort %s", sort)
				.contains(PerformanceOverviewTool.controllerSort(sort)));
	}

	@Test
	void everyEnumeratedParameterAdvertisesExactlyTheValuesItsWhitelistAccepts() {
		assertThat(names(IssueSearchTool.Sort.values())).containsExactlyInAnyOrderElementsOf(IssueSearchTool.sortKeys());
		assertThat(names(IssueSearchTool.Status.values()))
			.containsExactlyInAnyOrderElementsOf(IssueSearchTool.STATUSES);
		assertThat(names(TransactionSearchTool.Sort.values()))
			.containsExactlyInAnyOrderElementsOf(TransactionSearchTool.sortKeys());
		assertThat(names(PerformanceOverviewTool.Sort.values()))
			.containsExactlyInAnyOrderElementsOf(PerformanceOverviewTool.sortKeys());
	}

	private static List<String> names(Enum<?>[] constants) {
		return Stream.of(constants).map(Enum::name).toList();
	}

}
