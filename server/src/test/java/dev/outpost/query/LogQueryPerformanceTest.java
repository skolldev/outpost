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

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class LogQueryPerformanceTest {

	private static final int WINDOW_DAYS = 14;

	private static final long MAX_TRACE_LOOKUP_BLOCKS = 790;

	private static final long MAX_PAGE_ONE_BLOCKS = 2_500;

	private static final long MAX_SELECTIVE_ATTRIBUTE_BLOCKS = 1_500;

	private static final long MAX_KEY_LOOKUP_BLOCKS = 100;

	private static final int DEEP_PAGE_TOLERANCE = 2;

	private static final int DEEP_PAGE = 3;

	private static final List<String> TWO_ENVIRONMENTS = List.of(TelemetrySeeder.ENVIRONMENTS.get(0),
			TelemetrySeeder.ENVIRONMENTS.get(1));

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	TelemetrySeeder.Seeded seeded;

	@BeforeAll
	void seed() {
		seeded = GuardDataset.seedUnlessUnwrittenSinceLastSeed(jdbc, partitions);
	}

	private record Shape(String name, List<Long> project, List<String> environment, Instant from,
			List<String> indexes) {

		QueryPlans.Built at(String cursor) {
			return QueryPlans.logs(project, environment, null, null, null, null, null, from, null, cursor);
		}

		QueryPlans.Built oldestFirstAt(String cursor) {
			return QueryPlans.logsOldestFirst(project, environment, from, null, cursor);
		}
	}

	private List<Shape> uiShapes(Instant since) {
		List<Long> oneProject = List.of(seeded.projectId());
		List<String> oneEnvironment = List.of(seeded.environment());
		List<String> global = List.of("idx_log_ts_id");
		List<String> byProject = List.of("idx_log_project_ts_id");
		List<String> byProjectAndEnv = List.of("idx_log_project_env_ts", "idx_log_project_ts_id");
		return List.of(new Shape("global, 14d (the default)", null, null, since, global),
				new Shape("global, All time", null, null, null, global),
				new Shape("one project, 14d", oneProject, null, since, byProject),
				new Shape("one project, All time", oneProject, null, null, byProject),
				new Shape("one environment, 14d", null, oneEnvironment, since, global),
				new Shape("one environment, All time", null, oneEnvironment, null, global),
				new Shape("two environments, 14d", null, TWO_ENVIRONMENTS, since, global),
				new Shape("one project + one environment, 14d", oneProject, oneEnvironment, since, byProjectAndEnv),
				new Shape("one project + one environment, All time", oneProject, oneEnvironment, null,
						byProjectAndEnv));
	}

	@Test
	void logListPageOneIsIndexSupported() {
		PlanFacts facts = pageOne().explain(jdbc);

		QueryGuard.assertWalksIndex(jdbc, facts, "log_record", List.of("idx_log_ts_id"), "log list page 1");
		QueryGuard.assertUnderCeiling(facts, MAX_PAGE_ONE_BLOCKS, "log list page 1");
		QueryGuard.assertCeilingCanFail(jdbc, MAX_PAGE_ONE_BLOCKS, "log_record");
	}

	@Test
	void everyLogListShapeWalksItsOwnIndex() {
		Instant since = windowStart();
		for (Shape shape : uiShapes(since)) {
			PlanFacts facts = shape.at(null).explain(jdbc);

			QueryGuard.assertWalksIndex(jdbc, facts, "log_record", shape.indexes(), "log list — " + shape.name());
		}
	}

	@Test
	void everyLogListShapeStaysIndexedAtDepth() {
		Instant since = windowStart();
		for (Shape shape : uiShapes(since)) {
			String cursor = QueryPlans.logCursorAtPage(jdbc, DEEP_PAGE, shape::at);
			PlanFacts facts = shape.at(cursor).explain(jdbc);

			QueryGuard.assertWalksIndex(jdbc, facts, "log_record", shape.indexes(),
					"log list at page " + DEEP_PAGE + " — " + shape.name());
		}
	}

	@Test
	void everyLogListShapeWalksItsOwnIndexOldestFirstAtAnyDepth() {
		Instant since = windowStart();
		for (Shape shape : uiShapes(since)) {
			String cursor = QueryPlans.oldestFirstLogCursorAtPage(jdbc, DEEP_PAGE, shape::oldestFirstAt);
			for (String at : java.util.Arrays.asList(null, cursor)) {
				String what = "oldest-first log list " + (at == null ? "page 1" : "page " + DEEP_PAGE) + " — "
						+ shape.name();
				PlanFacts facts = shape.oldestFirstAt(at).explain(jdbc);

				QueryGuard.assertWalksIndex(jdbc, facts, "log_record", shape.indexes(), what);
				QueryGuard.assertUnderCeiling(facts, MAX_PAGE_ONE_BLOCKS, what);
				QueryGuard.assertNoTempFiles(facts, what);
			}
		}
		QueryGuard.assertCeilingCanFail(jdbc, MAX_PAGE_ONE_BLOCKS, "log_record");
	}

	@Test
	void deepPageCostsWhatPageOneCostsAndBothStayUnderTheCeiling() {
		long pageOneBlocks = pageOne().explain(jdbc).logicalIo();
		String cursor = QueryPlans.logCursorAtPage(jdbc, DEEP_PAGE);

		PlanFacts deep = QueryPlans.logs(null, null, null, null, null, null, null, null, null, cursor).explain(jdbc);

		assertThat(deep.logicalIo()).as("blocks for a deep log page against the %d page 1 costs%n%s", pageOneBlocks,
				deep.plan()).isLessThanOrEqualTo(DEEP_PAGE_TOLERANCE * pageOneBlocks);
		QueryGuard.assertUnderCeiling(deep, MAX_PAGE_ONE_BLOCKS, "a deep log page");
		QueryGuard.assertCeilingCanFail(jdbc, MAX_PAGE_ONE_BLOCKS, "log_record");
	}

	@Test
	void traceLookupUsesTheTraceIndex() {
		PlanFacts facts = QueryPlans.logs(null, null, null, seeded.traceId(), null, null, null, null, null, null)
			.explain(jdbc);

		QueryGuard.assertUnderCeiling(facts, MAX_TRACE_LOOKUP_BLOCKS, "logs by trace_id");
		QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, "logs by trace_id");
		QueryGuard.assertNoTempFiles(facts, "logs by trace_id");
		QueryGuard.assertCeilingCanFail(jdbc, MAX_TRACE_LOOKUP_BLOCKS, "log_record");
	}

	@Test
	void timeBoundedQueryPrunesToItsWindow() {
		Instant since = windowStart();
		PlanFacts facts = boundedLogs(since, null, List.of(seeded.attributeKey() + "=" + seeded.attributeValue()))
			.explain(jdbc);

		QueryGuard.assertPrunesFrom(jdbc, facts, "log_record", since, "a 14-day-bounded log query");
		QueryGuard.assertNoTempFiles(facts, "a 14-day-bounded log query");
	}

	@Test
	void selectiveAttributeEqualityIsServedByTheAttributesIndex() {
		Instant since = windowStart();
		String selective = seeded.attributeKey() + "=" + seeded.attributeValue();
		for (List<String> attr : List.of(List.of(selective),
				List.of(selective, "logger.name=dev.outpost.OrderService"))) {
			String what = "a 14-day log query filtered by " + attr;
			PlanFacts facts = boundedLogs(since, null, attr).explain(jdbc);

			QueryGuard.assertReadsOnlyIndex(jdbc, facts, "log_record", List.of("idx_log_attributes"), what);
			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
			QueryGuard.assertUnderCeiling(facts, MAX_SELECTIVE_ATTRIBUTE_BLOCKS, what);
			QueryGuard.assertNoTempFiles(facts, what);
		}
		QueryGuard.assertCeilingCanFail(jdbc, MAX_SELECTIVE_ATTRIBUTE_BLOCKS, "log_record");
	}

	@Test
	void attributePresenceFilterStaysWithinTheUnfilteredCost() {
		Instant since = windowStart();
		long unfiltered = boundedLogs(since, null, null).explain(jdbc).logicalIo();
		PlanFacts facts = boundedLogs(since, null, List.of(seeded.attributeKey())).explain(jdbc);

		assertThat(facts.logicalIo())
			.as("blocks for an attribute-presence filter against the %d an unfiltered page costs%n%s", unfiltered,
					facts.plan())
			.isLessThanOrEqualTo(DEEP_PAGE_TOLERANCE * unfiltered);
	}

	@Test
	void excludingAnAttributeValueWalksTheTimestampIndexWithinTheUnfilteredCost() {
		Instant since = windowStart();
		long unfiltered = boundedLogs(since, null, null).explain(jdbc).logicalIo();
		String what = "a 14-day log query excluding one attribute value";
		PlanFacts facts = QueryPlans
			.logs(null, null, null, null, null, null, null,
					List.of(seeded.attributeKey() + "=" + seeded.attributeValue()), since, null, null)
			.explain(jdbc);

		QueryGuard.assertWalksIndex(jdbc, facts, "log_record", List.of("idx_log_ts_id"), what);
		QueryGuard.assertNoTempFiles(facts, what);
		assertThat(facts.logicalIo())
			.as("blocks for %s against the %d an unfiltered page costs%n%s", what, unfiltered, facts.plan())
			.isLessThanOrEqualTo(DEEP_PAGE_TOLERANCE * unfiltered);
	}

	@Test
	void attributeKeyLookupReadsTheCatalogAndNoTelemetry() {
		Instant since = windowStart();
		for (List<Long> project : java.util.Arrays.asList(null, List.of(seeded.projectId()))) {
			String what = "attribute keys for project " + project;
			PlanFacts facts = QueryPlans.logAttributeKeys(project, since).explain(jdbc);

			assertThat(facts.relationsScanned()).as("relations read by %s%n%s", what, facts.plan())
				.containsExactly("log_attribute_key");
			QueryGuard.assertUnderCeiling(facts, MAX_KEY_LOOKUP_BLOCKS, what);
			QueryGuard.assertNoTempFiles(facts, what);
		}
		QueryGuard.assertCeilingCanFail(jdbc, MAX_KEY_LOOKUP_BLOCKS, "log_record");
	}

	@Test
	void attributeValueSampleStopsAtTheSampleHoweverWideTheWindow() {
		Instant since = windowStart();
		List<Long> oneProject = List.of(seeded.projectId());
		String selective = seeded.attributeKey() + "=" + seeded.attributeValue();
		record Sample(String name, List<Long> project, List<String> attr, Instant from, List<String> indexes) {
		}
		for (Sample sample : List.of(new Sample("global, 14d", null, null, since, List.of("idx_log_ts_id")),
				new Sample("global, All time", null, null, null, List.of("idx_log_ts_id")),
				new Sample("one project, 14d", oneProject, null, since, List.of("idx_log_project_ts_id")),
				new Sample("one project, All time", oneProject, null, null, List.of("idx_log_project_ts_id")),
				new Sample("a selective attribute filter, 14d", null, List.of(selective), since,
						List.of("idx_log_attributes")))) {
			String what = "the logger.name value sample — " + sample.name();
			PlanFacts facts = QueryPlans.logAttributeValues("logger.name", sample.project(), sample.attr(),
					sample.from()).explain(jdbc);

			QueryGuard.assertReadsOnlyIndex(jdbc, facts, "log_record", sample.indexes(), what);
			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
			QueryGuard.assertReadsAtMostRows(facts, "log_record", LogAttributeSuggestions.SAMPLE_SIZE, what);
			QueryGuard.assertNoTempFiles(facts, what);
		}
		assertThat(jdbc.sql("SELECT count(*) FROM log_record WHERE \"timestamp\" >= ?")
			.param(java.sql.Timestamp.from(since))
			.query(Long.class)
			.single()).as("Log Records in the 14-day window — the sample bound cannot fail unless the window holds more")
			.isGreaterThan(LogAttributeSuggestions.SAMPLE_SIZE);
	}

	private static Instant windowStart() {
		return QueryGuard.startOfPartitionHolding(Instant.now().minus(WINDOW_DAYS, ChronoUnit.DAYS));
	}

	private QueryPlans.Built pageOne() {
		return QueryPlans.logs(null, null, null, null, null, null, null, null, null, null);
	}

	private QueryPlans.Built boundedLogs(Instant since, String query, List<String> attr) {
		return QueryPlans.logs(null, null, null, null, null, query, attr, since, null, null);
	}

}
