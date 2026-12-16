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
import java.util.stream.Stream;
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

	private static final long MAX_LIST_LOG_RECORDS_BLOCKS = 4_000;

	private static final long MAX_TRACE_LOG_BLOCKS = 500;

	private static final long MAX_GROUP_LOOKUP_BLOCKS = 500;

	private static final long MAX_TRACE_FANOUT_BLOCKS = 2_000;

	private static final long MAX_EVENT_PAYLOAD_BLOCKS = 1_050;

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
	void listIssuesBindsBothPredicatesTheListIndexesLeadWith() {
		for (String status : QueryPlans.toolIssueStatuses()) {
			for (String sort : QueryPlans.listIssuesSorts()) {
				String sql = QueryPlans.listIssues(List.of(), null, status, null, from, to, null, sort, null).sql();

				assertThat(sql).as("list_issues, status=%s sort=%s", status, sort).contains("AND status = ?");
				if ("both".equals(status)) {
					assertThat(sql.split(" UNION ALL ")).hasSize(2).allSatisfy(branch -> assertThat(branch)
						.contains("AND status = ?", "AND last_seen >= ?", "ORDER BY", "LIMIT "));
				}
				else if ("muted".equals(status)) {
					assertThat(sql).as("list_issues, status=muted sort=%s", sort).doesNotContain("last_seen >= ?");
				}
				else {
					assertThat(sql).as("list_issues, status=%s sort=%s", status, sort).contains("AND last_seen >= ?");
				}
			}
		}
	}

	@Test
	void listIssuesSortsInMemoryForEveryStatusAndOrderItAnswers() {
		for (String status : QueryPlans.toolIssueStatuses()) {
			for (String sort : QueryPlans.listIssuesSorts()) {
				PlanFacts facts = QueryPlans.listIssues(List.of(), null, status, null, from, to, null, sort, null)
					.explain(jdbc);

				QueryGuard.assertNoTempFiles(facts, "list_issues, status=" + status + " sort=" + sort);
			}
		}
	}

	@Test
	void listLogRecordsPrunesToTheWindowItDefaultsTo() {
		PlanFacts facts = listLogRecords();

		QueryGuard.assertCeilingCanFail(jdbc, MAX_LIST_LOG_RECORDS_BLOCKS, PartitionManager.LOG_RECORD);
		QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.LOG_RECORD, from, "list_log_records");
		QueryGuard.assertUnderCeiling(facts, MAX_LIST_LOG_RECORDS_BLOCKS, "list_log_records");
		QueryGuard.assertNoTempFiles(facts, "list_log_records");
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, "list_log_records");
	}

	@Test
	void listLogRecordsByTraceIdStaysUnderTheSameCeiling() {
		PlanFacts facts = QueryPlans
			.listLogRecords(List.of(), null, null, seeded.traceId(), null, null, null, from, to, null)
			.explain(jdbc);

		QueryGuard.assertUnderCeiling(facts, MAX_LIST_LOG_RECORDS_BLOCKS, "list_log_records by trace_id");
		QueryGuard.assertNoTempFiles(facts, "list_log_records by trace_id");
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, "list_log_records by trace_id");
	}

	@Test
	void everyListIssuesCountStopsPastTenThousandWithoutSpilling() {
		for (String status : QueryPlans.toolIssueStatuses()) {
			for (QueryPlans.Built built : List.of(QueryPlans.listIssuesCount(status, null, from, to),
					QueryPlans.listIssuesCount(status, "order", from, to),
					QueryPlans.listIssuesReceivingEventsSince(status, from, null, to))) {
				PlanFacts facts = built.explain(jdbc);

				assertThat(facts.ran("Limit")).as("count of list_issues, status=%s%n%s", status, facts.plan()).isTrue();
				QueryGuard.assertNoTempFiles(facts, "count of list_issues, status=" + status);
				QueryGuard.assertReadsAtMostRows(facts, "issue", seeded.issues(), "count of list_issues, status=" + status);
			}
		}
	}

	@Test
	void theListLogRecordsCountStopsPastTenThousandInsideItsWindow() {
		PlanFacts facts = QueryPlans.listLogRecordsCount(null, null, from, to).explain(jdbc);
		String what = "count of list_log_records";

		assertThat(seeded.logs()).as("the guard dataset is too small for the count to stop early")
			.isGreaterThan(2L * QueryPlans.mostRowsCounted());
		QueryGuard.assertReadsAtMostRows(facts, PartitionManager.LOG_RECORD, QueryPlans.mostRowsCounted(), what);
		QueryGuard.assertUnderCeiling(facts, MAX_LIST_LOG_RECORDS_BLOCKS, what);
		QueryGuard.assertNoTempFiles(facts, what);
		QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.LOG_RECORD, from, what);
	}

	@Test
	void theLevelsAnEmptyListLogRecordsNamesComeFromTheNewestRecordsInTheWindow() {
		PlanFacts facts = QueryPlans.listLogRecordsLevels(null, from, to).explain(jdbc);
		String what = "levels of list_log_records";

		QueryGuard.assertReadsAtMostRows(facts, PartitionManager.LOG_RECORD, LogController.NEWEST_LEVELS_SAMPLE, what);
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
		QueryGuard.assertNoTempFiles(facts, what);
		QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.LOG_RECORD, from, what);
	}

	@Test
	void logRecordsOfATraceAreReadOverTheWholeRetentionPeriodThroughTheTraceIndex() {
		Instant oldestKept = partitions.earliestPartitionStart(PartitionManager.LOG_RECORD).orElseThrow();

		for (QueryPlans.Built built : List.of(
				QueryPlans.listLogRecords(List.of(), null, null, seeded.traceId(), null, null, null, oldestKept, to, null),
				QueryPlans.listLogRecordsCount(seeded.traceId(), null, oldestKept, to),
				QueryPlans.listLogRecordsLevels(seeded.traceId(), oldestKept, to),
				QueryPlans.listLogAttributeValues(TelemetrySeeder.ATTRIBUTE_KEY, seeded.traceId(), oldestKept, to))) {
			PlanFacts facts = built.explain(jdbc);
			String what = "Log Records of a Trace, unwindowed";

			QueryGuard.assertReadsOnlyIndex(jdbc, facts, PartitionManager.LOG_RECORD, List.of("idx_log_trace"), what);
			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
			QueryGuard.assertUnderCeiling(facts, MAX_TRACE_LOG_BLOCKS, what);
		}
		QueryGuard.assertCeilingCanFail(jdbc, MAX_TRACE_LOG_BLOCKS, PartitionManager.LOG_RECORD);
	}

	@Test
	void everyTraceFanOutStatementStaysUnderItsCeiling() {
		QueryGuard.assertCeilingCanFail(jdbc, MAX_TRACE_FANOUT_BLOCKS, PartitionManager.TXN);

		for (QueryPlans.Built built : getTrace()) {
			PlanFacts facts = built.explain(jdbc);
			String what = "a get_trace fan-out statement";

			QueryGuard.assertUnderCeiling(facts, MAX_TRACE_FANOUT_BLOCKS, what);
			QueryGuard.assertNoTempFiles(facts, what);
			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
		}
	}

	@Test
	void theWholeTraceCallSortsInMemoryAndScansNoTelemetrySequentially() {
		PlanFacts call = getTrace()
			.stream()
			.map(built -> built.explain(jdbc))
			.reduce(PlanFacts::merge)
			.orElseThrow();

		QueryGuard.assertNoTempFiles(call, "one get_trace call");
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, call, "one get_trace call");
	}

	@Test
	void getEventPayloadIsOneIndexProbePerPartition() {
		PlanFacts facts = eventPayload();

		QueryGuard.assertCeilingCanFail(jdbc, MAX_EVENT_PAYLOAD_BLOCKS, PartitionManager.EVENT);
		QueryGuard.assertUnderCeiling(facts, MAX_EVENT_PAYLOAD_BLOCKS, "get_event_payload");
		QueryGuard.assertNoTempFiles(facts, "get_event_payload");
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, "get_event_payload");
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
	void laterPagesOfThePerformanceRankingCostWhatTheFirstDoes() {
		TimeWindow window = QueryPlans.performanceWindow(from, to);
		for (String sort : QueryPlans.performanceSorts()) {
			PlanFacts facts = QueryPlans.performanceOverviewAfter(seeded.projectId(), TelemetrySeeder.KNOWN_TRANSACTION_NAME,
					null, 300, sort, window.from(), window.to())
				.explain(jdbc);
			String what = "a later page of performance_overview sorted by " + sort;

			QueryGuard.assertUnderCeiling(facts, MAX_PERFORMANCE_BLOCKS, what);
			QueryGuard.assertNoTempFiles(facts, what);
			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
			QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.TXN, window.from(), what);
		}
	}

	@Test
	void listTransactionsCountsAndFindsTheOpsOfOneNameNotTheTable() {
		TimeWindow window = QueryPlans.performanceWindow(from, to);
		for (QueryPlans.Built built : List.of(
				QueryPlans.listTransactionsCount(seeded.projectId(), TelemetrySeeder.KNOWN_TRANSACTION_NAME,
						TelemetrySeeder.KNOWN_TRANSACTION_OP, window.from(), window.to()),
				QueryPlans.listTransactionsOps(seeded.projectId(), TelemetrySeeder.KNOWN_TRANSACTION_NAME, window.from(),
						window.to()))) {
			PlanFacts facts = built.explain(jdbc);
			String what = "the count or the ops of list_transactions";

			QueryGuard.assertUnderCeiling(facts, MAX_GROUP_LOOKUP_BLOCKS, what);
			QueryGuard.assertNoTempFiles(facts, what);
			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
			QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.TXN, window.from(), what);
		}
		QueryGuard.assertCeilingCanFail(jdbc, MAX_GROUP_LOOKUP_BLOCKS, PartitionManager.TXN);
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
	void listTransactionsReadsOneGroupNotTheTable() {
		QueryGuard.assertCeilingCanFail(jdbc, MAX_PERFORMANCE_BLOCKS, PartitionManager.TXN);
		TimeWindow window = QueryPlans.performanceWindow(from, to);

		for (String sort : QueryPlans.listTransactionsSorts()) {
			for (String cursor : Arrays.asList(null, QueryPlans.listTransactionsCursorAt(sort, to, 200))) {
				PlanFacts facts = QueryPlans
					.listTransactions(seeded.projectId(), TelemetrySeeder.KNOWN_TRANSACTION_NAME,
							TelemetrySeeder.KNOWN_TRANSACTION_OP, null, null, sort, window.from(), window.to(), cursor)
					.explain(jdbc);
				String what = "list_transactions sorted by " + sort + ", cursor=" + cursor;

				QueryGuard.assertUnderCeiling(facts, MAX_PERFORMANCE_BLOCKS, what);
				QueryGuard.assertNoTempFiles(facts, what);
				QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
				QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.TXN, window.from(), what);
			}
		}
	}

	@Test
	void listTransactionsCountsErrorsWithinTheGroupDetailsCeiling() {
		TimeWindow window = QueryPlans.performanceWindow(from, to);
		PlanFacts facts = QueryPlans
			.listTransactionsErrors(seeded.projectId(), TelemetrySeeder.KNOWN_TRANSACTION_NAME,
					TelemetrySeeder.KNOWN_TRANSACTION_OP, window.from(), window.to())
			.explain(jdbc);
		String what = "list_transactions error count";

		QueryGuard.assertUnderCeiling(facts, MAX_GROUP_ERROR_BLOCKS, what);
		QueryGuard.assertNoTempFiles(facts, what);
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
		QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.TXN, window.from(), what);
	}

	@Test
	void listUptimeMonitorsNarrowsInTheDatabaseRatherThanInJava() {
		List<QueryPlans.Built> scoped = QueryPlans.listUptimeMonitors(List.of(seeded.projectId()),
				QueryPlans.uptimeDefaultDays());

		assertThat(scoped).allSatisfy(built -> assertThat(built.sql())
			.as("a list_uptime_monitors statement that ignores the Project filter")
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
	void noListUptimeMonitorsStatementSpillsAtTheWidestHistoryItWillRead() {
		for (int days : new int[] { QueryPlans.uptimeDefaultDays(), QueryPlans.uptimeMaxDays() }) {
			for (QueryPlans.Built built : QueryPlans.listUptimeMonitors(List.of(), days)) {
				QueryGuard.assertNoTempFiles(built.explain(jdbc), "a list_uptime_monitors statement over " + days + " days");
			}
		}
	}

	@Test
	void listFailedUptimeChecksWalksTheFailedCheckIndexInOrderOnEveryPage() {
		long monitor = seededMonitor();
		for (int pageSize : QueryPlans.uptimeFailedChecksPageSizes()) {
			String cursor = uptime.failedChecks(jdbc, monitor, QueryPlans.uptimeEarliest(), null, null, null, pageSize).nextCursor();
			assertThat(cursor).as("the guard dataset has too few failed Uptime Checks to page through").isNotNull();

			for (String page : Arrays.asList(null, cursor)) {
				PlanFacts facts = QueryPlans.uptimeFailedChecks(monitor, null, page, pageSize).explain(jdbc);

				QueryGuard.assertWalksIndex(jdbc, facts, "uptime_check", List.of("idx_uptime_check_failed"),
						"list_failed_uptime_checks, page size " + pageSize + ", cursor=" + page);
			}
		}
	}

	@Test
	void listFailedUptimeChecksScopedToAnIncidentReadsOnlyAnIndex() {
		for (int pageSize : QueryPlans.uptimeFailedChecksPageSizes()) {
			PlanFacts facts = QueryPlans.uptimeFailedChecks(seededMonitor(), Long.MAX_VALUE, null, pageSize)
				.explain(jdbc);

			assertThat(facts.sequentialScansOf("uptime_check")).as("list_failed_uptime_checks by Incident%n%s",
					facts.plan()).isEmpty();
			QueryGuard.assertReadsOnlyIndex(jdbc, facts, "uptime_check",
					List.of("idx_uptime_check_failed", "idx_uptime_check_incident"),
					"list_failed_uptime_checks by Incident, page size " + pageSize);
		}
	}

	@Test
	void theFailedUptimeCheckCountReadsOnlyAnIndexOfFailedOrIncidentChecks() {
		for (Long incident : Arrays.asList(null, Long.MAX_VALUE)) {
			PlanFacts facts = QueryPlans.uptimeFailedChecksCount(seededMonitor(), incident).explain(jdbc);

			assertThat(facts.sequentialScansOf("uptime_check")).as("count of failed Uptime Checks%n%s", facts.plan())
				.isEmpty();
			QueryGuard.assertReadsOnlyIndex(jdbc, facts, "uptime_check",
					List.of("idx_uptime_check_failed", "idx_uptime_check_incident"), "count of failed Uptime Checks");
		}
	}

	@Test
	void listUptimeIncidentsNeverScansTheChecksBehindThem() {
		for (Long monitor : Arrays.asList(null, seededMonitor())) {
			for (QueryPlans.Built built : List.of(QueryPlans.uptimeIncidentHistory(monitor),
					QueryPlans.uptimeIncidentPage(monitor, null),
					QueryPlans.uptimeIncidentPage(monitor, QueryPlans.uptimeIncidentCursorAt(to)), QueryPlans.uptimeIncidentCount(monitor))) {
				PlanFacts facts = built.explain(jdbc);

				assertThat(facts.sequentialScansOf("uptime_check"))
					.as("list_uptime_incidents, monitor=%s%n%s%n%s", monitor, built.sql(), facts.plan())
					.isEmpty();
			}
		}
	}

	private long seededMonitor() {
		return jdbc.sql("SELECT min(id) FROM uptime_monitor").query(Long.class).single();
	}

	private List<QueryPlans.Built> getTrace() {
		return Stream
			.concat(QueryPlans.getTrace(seeded.traceId(), null).stream(),
					QueryPlans.getTrace(seeded.traceId(), QueryPlans.spanCursorAt(seeded.windowStart())).stream())
			.toList();
	}

	private PlanFacts listIssues(String status) {
		return QueryPlans.listIssues(List.of(), null, status, null, from, to, null, "last_seen", null).explain(jdbc);
	}

	private PlanFacts listLogRecords() {
		return QueryPlans.listLogRecords(List.of(), null, null, null, null, null, null, from, to, null).explain(jdbc);
	}

	private PlanFacts eventPayload() {
		return QueryPlans.eventPayload(seeded.eventId()).explain(jdbc);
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
