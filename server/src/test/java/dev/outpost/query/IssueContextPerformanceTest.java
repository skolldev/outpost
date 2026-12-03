package dev.outpost.query;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import dev.outpost.support.GuardDataset;
import dev.outpost.support.PlanFacts;
import dev.outpost.support.TelemetrySeeder;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class IssueContextPerformanceTest {

	private static final long MAX_ISSUE_CONTEXT_BLOCKS = 2_900;

	private static final long MAX_TRACE_SUMMARY_BLOCKS = 2_000;

	private static final long MAX_SURROUNDING_LOG_BLOCKS = 80;

	private static final long MAX_WIDEST_SURROUNDING_LOG_BLOCKS = 500;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	TelemetrySeeder.Seeded seeded;

	@BeforeAll
	void seed() {
		seeded = GuardDataset.seedUnlessUnwrittenSinceLastSeed(jdbc, partitions);
	}

	@Test
	void theIssueContextJoinStaysUnderItsCeiling() {
		PlanFacts facts = issueContext();

		QueryGuard.assertCeilingCanFail(jdbc, MAX_ISSUE_CONTEXT_BLOCKS, PartitionManager.EVENT);
		QueryGuard.assertUnderCeiling(facts, MAX_ISSUE_CONTEXT_BLOCKS, "the get_issue_context join");
		QueryGuard.assertNoTempFiles(facts, "the get_issue_context join");
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, "the get_issue_context join");
	}

	@Test
	void theLatestEventLookupWalksTheIssueIndex() {
		PlanFacts facts = issueContext();

		QueryGuard.assertWalksIndex(jdbc, facts, PartitionManager.EVENT, List.of("idx_event_issue_ts"),
				"the get_issue_context join");
	}

	@Test
	void theEnvironmentScopedLookupWalksTheSameIndexUnderTheSameCeiling() {
		PlanFacts facts = QueryPlans.issueContext(seeded.issueId(), seeded.environment()).explain(jdbc);
		String what = "the get_issue_context join scoped to one Environment";

		QueryGuard.assertUnderCeiling(facts, MAX_ISSUE_CONTEXT_BLOCKS, what);
		QueryGuard.assertNoTempFiles(facts, what);
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
		QueryGuard.assertWalksIndex(jdbc, facts, PartitionManager.EVENT, List.of("idx_event_issue_ts"), what);
	}

	@Test
	void theTraceSummaryStaysUnderItsCeiling() {
		PlanFacts facts = traceSummary();

		QueryGuard.assertCeilingCanFail(jdbc, MAX_TRACE_SUMMARY_BLOCKS, PartitionManager.TXN);
		QueryGuard.assertUnderCeiling(facts, MAX_TRACE_SUMMARY_BLOCKS, "the get_issue_context Trace summary");
		QueryGuard.assertNoTempFiles(facts, "the get_issue_context Trace summary");
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, "the get_issue_context Trace summary");
	}

	@Test
	void theTraceCountsAreEvaluatedOnceRatherThanPerRow() {
		PlanFacts facts = traceSummary();

		assertThat(facts.correlatedSubplans())
			.as("per-row subplans in the Trace summary — its three counts must be evaluated once each%n%s",
					facts.plan())
			.isEmpty();
	}

	@Test
	void everySurroundingLogWindowPrunesToItsOwnPartitions() {
		QueryGuard.assertCeilingCanFail(jdbc, MAX_WIDEST_SURROUNDING_LOG_BLOCKS, PartitionManager.LOG_RECORD);
		long[] ceilings = { MAX_SURROUNDING_LOG_BLOCKS, MAX_WIDEST_SURROUNDING_LOG_BLOCKS };
		List<Duration> windows = QueryPlans.surroundingLogWindows();

		for (int i = 0; i < windows.size(); i++) {
			Duration width = windows.get(i);
			String what = "the get_issue_context Log Records over " + width;
			PlanFacts facts = surroundingLogs(width);

			QueryGuard.assertUnderCeiling(facts, ceilings[i], what);
			QueryGuard.assertNoTempFiles(facts, what);
			QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.LOG_RECORD,
					seeded.eventTimestamp().minus(width), what);
		}
	}

	@Test
	void theWholeToolCallSortsInMemoryAndScansNoTelemetrySequentially() {
		PlanFacts call = issueContext().merge(traceSummary())
			.merge(surroundingLogs(QueryPlans.surroundingLogWindows().get(0)));

		QueryGuard.assertNoTempFiles(call, "one get_issue_context call");
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, call, "one get_issue_context call");
	}

	private PlanFacts issueContext() {
		return QueryPlans.issueContext(seeded.issueId()).explain(jdbc);
	}

	private PlanFacts traceSummary() {
		return QueryPlans.traceSummary(seeded.traceId()).explain(jdbc);
	}

	private PlanFacts surroundingLogs(Duration width) {
		Instant at = seeded.eventTimestamp();
		return QueryPlans.surroundingLogs(seeded.projectId(), at.minus(width),
				IssueContextTool.exclusiveLogWindowEnd(at)).explain(jdbc);
	}
}
