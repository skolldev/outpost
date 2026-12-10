package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import dev.outpost.support.GuardDataset;
import dev.outpost.support.PlanFacts;
import dev.outpost.support.TelemetrySeeder;
import dev.outpost.uptime.UptimeStatusService;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class McpToolPerformanceTest {

	private static final long MAX_SEARCH_LOGS_BLOCKS = 4_000;

	private static final long MAX_TRACE_FANOUT_BLOCKS = 2_000;

	private static final long MAX_EVENT_RAW_BLOCKS = 1_050;

	private static final long MAX_PERFORMANCE_BLOCKS = 2_000;

	private static final long MAX_GROUP_ERROR_BLOCKS = TransactionGroupPerformanceTest.MAX_ERROR_BLOCKS;

	private static final long MAX_UPTIME_LAST_CHECK_BLOCKS = 1_300;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	@Autowired
	UptimeStatusService uptime;

	TelemetrySeeder.Seeded seeded;

	Instant to;

	Instant from;

	@BeforeAll
	void seed() {
		seeded = GuardDataset.seedUnlessUnwrittenSinceLastSeed(jdbc, partitions);
		to = Instant.now();
		from = to.minus(QueryPlans.toolWindow());
	}

	@Test
	void findIssuesBindsBothPredicatesTheListIndexesLeadWith() {
		for (String status : QueryPlans.toolIssueStatuses()) {
			for (String sort : QueryPlans.findIssuesSorts()) {
				String sql = QueryPlans.findIssues(List.of(), null, status, null, from, to, null, sort, null).sql();

				assertThat(sql).as("find_issues, status=%s sort=%s", status, sort).contains("AND status = ?");
				if ("muted".equals(status)) {
					assertThat(sql).as("find_issues, status=muted sort=%s", sort).doesNotContain("last_seen >= ?");
				}
				else {
					assertThat(sql).as("find_issues, status=%s sort=%s", status, sort).contains("AND last_seen >= ?");
				}
			}
		}
	}

	@Test
	void findIssuesSortsInMemoryForEveryStatusAndOrderItAnswers() {
		for (String status : QueryPlans.toolIssueStatuses()) {
			for (String sort : QueryPlans.findIssuesSorts()) {
				PlanFacts facts = QueryPlans.findIssues(List.of(), null, status, null, from, to, null, sort, null)
					.explain(jdbc);

				QueryGuard.assertNoTempFiles(facts, "find_issues, status=" + status + " sort=" + sort);
			}
		}
	}

	@Test
	void searchLogsPrunesToTheWindowItDefaultsTo() {
		PlanFacts facts = searchLogs();

		QueryGuard.assertCeilingCanFail(jdbc, MAX_SEARCH_LOGS_BLOCKS, PartitionManager.LOG_RECORD);
		QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.LOG_RECORD, from, "search_logs");
		QueryGuard.assertUnderCeiling(facts, MAX_SEARCH_LOGS_BLOCKS, "search_logs");
		QueryGuard.assertNoTempFiles(facts, "search_logs");
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, "search_logs");
	}

	@Test
	void searchLogsByTraceIdStaysUnderTheSameCeiling() {
		PlanFacts facts = QueryPlans
			.searchLogs(List.of(), null, null, seeded.traceId(), null, null, null, from, to, null)
			.explain(jdbc);

		QueryGuard.assertUnderCeiling(facts, MAX_SEARCH_LOGS_BLOCKS, "search_logs by trace_id");
		QueryGuard.assertNoTempFiles(facts, "search_logs by trace_id");
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, "search_logs by trace_id");
	}

	@Test
	void everyTraceFanOutStatementStaysUnderItsCeiling() {
		QueryGuard.assertCeilingCanFail(jdbc, MAX_TRACE_FANOUT_BLOCKS, PartitionManager.TXN);

		for (QueryPlans.Built built : QueryPlans.traceDetail(seeded.traceId())) {
			PlanFacts facts = built.explain(jdbc);
			String what = "a get_trace fan-out statement";

			QueryGuard.assertUnderCeiling(facts, MAX_TRACE_FANOUT_BLOCKS, what);
			QueryGuard.assertNoTempFiles(facts, what);
			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
		}
	}

	@Test
	void theWholeTraceCallSortsInMemoryAndScansNoTelemetrySequentially() {
		PlanFacts call = QueryPlans.traceDetail(seeded.traceId())
			.stream()
			.map(built -> built.explain(jdbc))
			.reduce(PlanFacts::merge)
			.orElseThrow();

		QueryGuard.assertNoTempFiles(call, "one get_trace call");
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, call, "one get_trace call");
	}

	@Test
	void getEventRawIsOneIndexProbePerPartition() {
		PlanFacts facts = eventRaw();

		QueryGuard.assertCeilingCanFail(jdbc, MAX_EVENT_RAW_BLOCKS, PartitionManager.EVENT);
		QueryGuard.assertUnderCeiling(facts, MAX_EVENT_RAW_BLOCKS, "get_event_raw");
		QueryGuard.assertNoTempFiles(facts, "get_event_raw");
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, "get_event_raw");
	}

	@Test
	void everyPerformanceRankingStaysUnderItsCeilingAndPrunesToItsWindow() {
		QueryGuard.assertCeilingCanFail(jdbc, MAX_PERFORMANCE_BLOCKS, PartitionManager.TXN);
		TimeWindow window = QueryPlans.performanceWindow(from, to);

		for (String sort : QueryPlans.performanceSorts()) {
			PlanFacts facts = performanceOverview(sort);
			String what = "performance_overview sorted by " + sort;

			QueryGuard.assertUnderCeiling(facts, MAX_PERFORMANCE_BLOCKS, what);
			QueryGuard.assertNoTempFiles(facts, what);
			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
			QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.TXN, window.from(), what);
		}
	}

	@Test
	void thePerformanceCardinalityCountIsGuardedLikeTheRankingItAnnotates() {
		TimeWindow window = QueryPlans.performanceWindow(from, to);
		PlanFacts facts = performanceCardinality();
		String what = "the performance_overview cardinality count";

		QueryGuard.assertUnderCeiling(facts, MAX_PERFORMANCE_BLOCKS, what);
		QueryGuard.assertNoTempFiles(facts, what);
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
		QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.TXN, window.from(), what);
	}

	@Test
	void theDefaultWindowIsInsideThePerformanceViewsOwnCap() {
		assertThat(QueryPlans.performanceWindow(from, to).clamped())
			.as("the Tool's default window is clamped by the Performance view's cap before any caller asks for it")
			.isFalse();
	}

	@Test
	void findTransactionsReadsOneGroupNotTheTable() {
		QueryGuard.assertCeilingCanFail(jdbc, MAX_PERFORMANCE_BLOCKS, PartitionManager.TXN);
		TimeWindow window = QueryPlans.performanceWindow(from, to);

		for (String sort : QueryPlans.findTransactionsSorts()) {
			PlanFacts facts = QueryPlans
				.findTransactions(seeded.projectId(), TelemetrySeeder.KNOWN_TRANSACTION_NAME,
						TelemetrySeeder.KNOWN_TRANSACTION_OP, null, null, sort, window.from(), window.to(),
						QueryPlans.findTransactionsDefaultFetch())
				.explain(jdbc);
			String what = "find_transactions sorted by " + sort;

			QueryGuard.assertUnderCeiling(facts, MAX_PERFORMANCE_BLOCKS, what);
			QueryGuard.assertNoTempFiles(facts, what);
			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
			QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.TXN, window.from(), what);
		}
	}

	@Test
	void findTransactionsCountsErrorsWithinTheGroupDetailsCeiling() {
		TimeWindow window = QueryPlans.performanceWindow(from, to);
		PlanFacts facts = QueryPlans
			.findTransactionsErrors(seeded.projectId(), TelemetrySeeder.KNOWN_TRANSACTION_NAME,
					TelemetrySeeder.KNOWN_TRANSACTION_OP, window.from(), window.to())
			.explain(jdbc);
		String what = "find_transactions error count";

		QueryGuard.assertUnderCeiling(facts, MAX_GROUP_ERROR_BLOCKS, what);
		QueryGuard.assertNoTempFiles(facts, what);
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
		QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.TXN, window.from(), what);
	}

	@Test
	void uptimeStatusNarrowsInTheDatabaseRatherThanInJava() {
		List<QueryPlans.Built> scoped = QueryPlans.uptimeStatus(List.of(seeded.projectId()),
				QueryPlans.uptimeDefaultDays());

		assertThat(scoped).allSatisfy(built -> assertThat(built.sql())
			.as("a uptime_status statement that ignores the Project filter")
			.contains("m.project_id IN ("));
		assertThat(scoped).anySatisfy(built -> assertThat(built.params()).contains(
				QueryPlans.uptimeDefaultDays() - 1));
	}

	@Test
	void uptimeDailyRollupNeverReadsTheChecksBehindIt() {
		PlanFacts facts = QueryPlans.uptimeDailyRollup(List.of(), QueryPlans.uptimeMaxDays()).explain(jdbc);

		assertThat(facts.relationsScanned()).as("relations read by the uptime daily rollup%n%s", facts.plan())
			.contains("uptime_check_daily")
			.doesNotContain("uptime_check");
	}

	@Test
	void uptimeLastCheckProbesOncePerMonitor() {
		PlanFacts facts = QueryPlans.uptimeLastCheck(List.of()).explain(jdbc);

		QueryGuard.assertUnderCeiling(facts, MAX_UPTIME_LAST_CHECK_BLOCKS, "the uptime last-check statement");
		QueryGuard.assertCeilingCanFail(jdbc, MAX_UPTIME_LAST_CHECK_BLOCKS, "uptime_check");
	}

	@Test
	void noUptimeStatusStatementSpillsAtTheWidestHistoryItWillRead() {
		for (int days : new int[] { QueryPlans.uptimeDefaultDays(), QueryPlans.uptimeMaxDays() }) {
			for (QueryPlans.Built built : QueryPlans.uptimeStatus(List.of(), days)) {
				QueryGuard.assertNoTempFiles(built.explain(jdbc), "a uptime_status statement over " + days + " days");
			}
		}
	}

	@Test
	void findFailedUptimeChecksWalksTheFailedCheckIndexInOrderOnEveryPage() {
		long monitor = seededMonitor();
		for (int pageSize : QueryPlans.uptimeFailedChecksPageSizes()) {
			String cursor = uptime.failedChecks(jdbc, monitor, null, null, null, pageSize).nextCursor();
			assertThat(cursor).as("the guard dataset has too few failed Uptime Checks to page through").isNotNull();

			for (String page : Arrays.asList(null, cursor)) {
				PlanFacts facts = QueryPlans.uptimeFailedChecks(monitor, null, page, pageSize).explain(jdbc);

				QueryGuard.assertWalksIndex(jdbc, facts, "uptime_check", List.of("idx_uptime_check_failed"),
						"find_failed_uptime_checks, page size " + pageSize + ", cursor=" + page);
			}
		}
	}

	@Test
	void findFailedUptimeChecksScopedToAnIncidentReadsOnlyAnIndex() {
		for (int pageSize : QueryPlans.uptimeFailedChecksPageSizes()) {
			PlanFacts facts = QueryPlans.uptimeFailedChecks(seededMonitor(), Long.MAX_VALUE, null, pageSize)
				.explain(jdbc);

			assertThat(facts.sequentialScansOf("uptime_check")).as("find_failed_uptime_checks by Incident%n%s",
					facts.plan()).isEmpty();
			QueryGuard.assertReadsOnlyIndex(jdbc, facts, "uptime_check",
					List.of("idx_uptime_check_failed", "idx_uptime_check_incident"),
					"find_failed_uptime_checks by Incident, page size " + pageSize);
		}
	}

	@Test
	void listUptimeIncidentsNeverScansTheChecksBehindThem() {
		for (Integer limit : Arrays.asList(null, QueryPlans.uptimeIncidentsMaxFetch())) {
			PlanFacts facts = QueryPlans.uptimeIncidentHistory(seededMonitor(), limit).explain(jdbc);

			assertThat(facts.sequentialScansOf("uptime_check")).as("list_uptime_incidents, limit=%s%n%s", limit,
					facts.plan()).isEmpty();
		}
	}

	private long seededMonitor() {
		return jdbc.sql("SELECT min(id) FROM uptime_monitor").query(Long.class).single();
	}

	private PlanFacts findIssues(String status) {
		return QueryPlans.findIssues(List.of(), null, status, null, from, to, null, "last_seen", null).explain(jdbc);
	}

	private PlanFacts searchLogs() {
		return QueryPlans.searchLogs(List.of(), null, null, null, null, null, null, from, to, null).explain(jdbc);
	}

	private PlanFacts eventRaw() {
		return QueryPlans.eventRaw(seeded.eventId()).explain(jdbc);
	}

	private PlanFacts performanceOverview(String sort) {
		TimeWindow window = QueryPlans.performanceWindow(from, to);
		return QueryPlans.performanceOverview(List.of(), null, null, null, sort, window.from(), window.to())
			.explain(jdbc);
	}

	private PlanFacts performanceCardinality() {
		TimeWindow window = QueryPlans.performanceWindow(from, to);
		return QueryPlans.performanceCardinality(List.of(), null, null, null, window.from(), window.to())
			.explain(jdbc);
	}

}
