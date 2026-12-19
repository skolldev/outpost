package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import dev.outpost.support.GuardDataset;
import dev.outpost.support.PlanFacts;
import dev.outpost.support.TelemetrySeeder;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class IssueQueryPerformanceTest {

	private static final long MAX_SPARKLINE_BLOCKS = 14_000;

	private static final int DEEP_PAGE_TOLERANCE = 4;

	private static final String DEFAULT_STATUS = "unresolved";

	private static final List<String> STATUSES = List.of("unresolved", "resolved");

	private static final List<String> SORTS = List.of("last_seen", "count", "first_seen");

	private static final int UI_RANGE_DAYS = 14;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	@Autowired
	PlatformTransactionManager transactions;

	TelemetrySeeder.Seeded seeded;

	@BeforeAll
	void seed() {
		seeded = GuardDataset.seedUnlessUnwrittenSinceLastSeed(jdbc, partitions);
	}

	@Test
	void deepPageCostsWhatPageOneCosts() {
		long pageOneBlocks = pageOne().explain(jdbc).logicalIo();
		String cursor = QueryPlans.issueCursorAtPage(jdbc, "last_seen", 3);

		PlanFacts deep = uiList(null, DEFAULT_STATUS, "last_seen", cursor).explain(jdbc);

		assertThat(deep.logicalIo()).as("blocks for a deep issue page against the %d page 1 costs%n%s", pageOneBlocks,
				deep.plan()).isLessThanOrEqualTo(DEEP_PAGE_TOLERANCE * pageOneBlocks);
	}

	@Test
	void issueListSortIsIndexSupported() {
		for (String sort : SORTS) {
			PlanFacts facts = uiList(null, DEFAULT_STATUS, sort, null).explain(jdbc);

			assertDoesNotSort("status=" + DEFAULT_STATUS + "&sort=" + sort, facts);
			QueryGuard.assertNoTempFiles(facts, "the issue list, sort=" + sort);
		}
	}

	@Test
	void everyIssueListShapeWalksItsOwnIndex() {
		List<Long> project = List.of(seeded.projectId());

		for (String status : STATUSES) {
			assertWalks("status=" + status, explainWithoutSort(uiList(null, status, "last_seen", null)),
					"idx_issue_status_last_seen_id");
			assertWalks("status=" + status + "&sort=count", explainWithoutSort(uiList(null, status, "count", null)),
					"idx_issue_status_event_count_id");
			assertWalks("status=" + status + "&project=", explainWithoutSort(uiList(project, status, "last_seen", null)),
					"idx_issue_project_status_last_seen_id");
			assertWalks("status=" + status + "&project=&sort=count",
					explainWithoutSort(uiList(project, status, "count", null)),
					"idx_issue_project_status_event_count_id");
			assertWalks("status=" + status + "&sort=first_seen",
					explainWithoutSort(uiList(null, status, "first_seen", null)), "idx_issue_status_first_seen_id");
			assertWalks("status=" + status + "&project=&sort=first_seen",
					explainWithoutSort(uiList(project, status, "first_seen", null)),
					"idx_issue_project_status_first_seen_id");
		}
	}

	private static void assertDoesNotSort(String shape, PlanFacts facts) {
		assertThat(facts.ran("Sort"))
			.as("issue list %s sorts the whole table rather than walking an index%n%s", shape, facts.plan())
			.isFalse();
	}

	private static void assertWalks(String shape, PlanFacts facts, String index) {
		assertThat(facts.indexesUsed())
			.as("indexes read for issue list %s, with the sort priced out%n%s", shape, facts.plan())
			.contains(index);
		assertDoesNotSort(shape + " (with the sort priced out)", facts);
	}

	private PlanFacts explainWithoutSort(QueryPlans.Built built) {
		TransactionTemplate transaction = new TransactionTemplate(transactions);
		transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
		return transaction.execute(status -> {
			jdbc.sql("SET LOCAL enable_sort = off").update();
			status.setRollbackOnly();
			return built.explain(jdbc);
		});
	}

	@Test
	void sparklinePrunesToItsWindow() {
		Instant since = QueryPlans.sparklineSince();
		PlanFacts facts = QueryPlans.sparkline(pageIds(), since).explain(jdbc);

		QueryGuard.assertPrunesFrom(jdbc, facts, "event", since, "the issue-list sparkline");
		QueryGuard.assertUnderCeiling(facts, MAX_SPARKLINE_BLOCKS, "the issue-list sparkline");
		QueryGuard.assertNoTempFiles(facts, "the issue-list sparkline");
		QueryGuard.assertCeilingCanFail(jdbc, MAX_SPARKLINE_BLOCKS, "event");
	}

	@Test
	void issueFrequencyWalksTheIssueIndexWithinItsWindow() {
		Instant to = Instant.now();
		Instant from = to.minus(UI_RANGE_DAYS, ChronoUnit.DAYS);
		PlanFacts facts = QueryPlans.issueFrequency(seeded.issueId(), null, from, to).explain(jdbc);
		String what = "the issue-detail event frequency";

		QueryGuard.assertPrunesFrom(jdbc, facts, "event", from, what);
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
		QueryGuard.assertWalksIndex(jdbc, facts, "event", List.of("idx_event_issue_ts"), what);
		QueryGuard.assertNoTempFiles(facts, what);
	}

	@Test
	void edgeReleasesProbeTheIssueIndexAtTheIssuesFirstAndLastSeen() {
		PlanFacts facts = QueryPlans.edgeReleases(seeded.issueId()).explain(jdbc);
		String what = "the issue's first and last release";

		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
		QueryGuard.assertWalksIndex(jdbc, facts, "event", List.of("idx_event_issue_ts"), what);
		QueryGuard.assertNoTempFiles(facts, what);
	}

	@Test
	void usersAffectedReadsNoEventPartition() {
		QueryPlans.Built list = pageOne();

		assertThat(list.rows(jdbc)).as("rows of the issue list page").isNotEmpty()
			.allSatisfy(row -> assertThat(row).containsKey("users_affected"));
		PlanFacts facts = list.explain(jdbc);
		assertThat(facts.relationsScanned())
			.as("relations read by the issue list, which carries users-affected%n%s", facts.plan())
			.noneMatch(relation -> relation.startsWith("event"));
	}

	@Test
	void releaseFilterCostsWhatTheEnvironmentFilterCosts() {
		PlanFacts facts = QueryPlans.issueList(null, null, null, seeded.release(), null, null, null, "last_seen", null)
			.explain(jdbc);

		assertThat(facts.relationsScanned()).as("relations read by the issue-list release filter%n%s", facts.plan())
			.noneMatch(relation -> relation.startsWith("event"));
	}

	@Test
	void releaseInAnEnvironmentAndARangeStaysOffTheEventTable() {
		QueryPlans.Built list = QueryPlans.issueList(null, List.of(seeded.environment()), null, seeded.release(),
				Instant.now().minus(UI_RANGE_DAYS, ChronoUnit.DAYS), Instant.now(), null, "last_seen", null);
		PlanFacts facts = list.explain(jdbc);

		assertThat(list.rows(jdbc)).as("Issues on the seeded Release in the seeded Environment").isNotEmpty();
		assertThat(facts.relationsScanned())
			.as("relations read by the issue-list release filter with an environment and a range%n%s", facts.plan())
			.contains("issue_release_env_stats")
			.noneMatch(relation -> relation.startsWith("event"));
	}

	@Test
	void anEventWindowReadsOnlyThePartitionsItReaches() {
		Instant from = Instant.now().minus(1, ChronoUnit.DAYS);
		QueryPlans.Built list = QueryPlans.issueListWithEventIn("", from, from.plus(1, ChronoUnit.HOURS));
		PlanFacts facts = list.explain(jdbc);
		String what = "the issue list within an event window";

		assertThat(list.rows(jdbc)).as("Issues with an Event in the window").isNotEmpty();
		QueryGuard.assertPrunesFrom(jdbc, facts, "event", from, what);
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
		QueryGuard.assertNoTempFiles(facts, what);
	}

	@Test
	void environmentFilterStaysOffTheEventTable() {
		PlanFacts facts = QueryPlans
			.issueList(null, List.of(seeded.environment()), null, null, null, null, null, "last_seen", null)
			.explain(jdbc);

		assertThat(facts.relationsScanned()).as("relations read by the issue-list environment filter%n%s", facts.plan())
			.noneMatch(relation -> relation.startsWith("event"));
	}

	private QueryPlans.Built uiList(List<Long> project, String status, String sort, String cursor) {
		Instant from = Instant.now().minus(UI_RANGE_DAYS, ChronoUnit.DAYS);
		return QueryPlans.issueList(project, null, status, null, from, null, null, sort, cursor);
	}

	private QueryPlans.Built pageOne() {
		return uiList(null, DEFAULT_STATUS, "last_seen", null);
	}

	private List<Long> pageIds() {
		return QueryPlans.issueIdsOnPage(jdbc, pageOne());
	}

}
