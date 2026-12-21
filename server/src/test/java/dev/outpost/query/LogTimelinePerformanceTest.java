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
class LogTimelinePerformanceTest {

	private static final int WINDOW_DAYS = 14;

	private static final long MAX_TIMELINE_BLOCKS = 2_500;

	private static final List<String> TIMELINE_INDEX = List.of("idx_log_timeline");

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	TelemetrySeeder.Seeded seeded;

	@BeforeAll
	void seed() {
		seeded = GuardDataset.seedUnlessUnwrittenSinceLastSeed(jdbc, partitions);
	}

	private record Shape(String name, List<Long> project, List<String> environment, Instant from, Instant to) {
	}

	private List<Shape> uiShapes(Instant since) {
		List<Long> oneProject = List.of(seeded.projectId());
		List<String> oneEnvironment = List.of(seeded.environment());
		Instant now = Instant.now();
		Instant hourEnd = QueryGuard.endOfLatestHourInsideOnePartition(now);
		return List.of(new Shape("14d (the default)", null, null, since, now),
				new Shape("All time", null, null, null, now),
				new Shape("1h", null, null, hourEnd.minus(1, ChronoUnit.HOURS), hourEnd),
				new Shape("14d, one project", oneProject, null, since, now),
				new Shape("All time, one project", oneProject, null, null, now),
				new Shape("14d, one environment", null, oneEnvironment, since, now));
	}

	@Test
	void everyTimelineShapeIsIndexOnly() {
		Instant since = windowStart();
		for (Shape shape : uiShapes(since)) {
			PlanFacts facts = timeline(shape).explain(jdbc);

			QueryGuard.assertWalksIndex(jdbc, facts, "log_record", TIMELINE_INDEX, "log timeline — " + shape.name());
			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, "log timeline — " + shape.name());
		}
	}

	@Test
	void everyTimelineShapeStaysUnderItsCeiling() {
		Instant since = windowStart();
		for (Shape shape : uiShapes(since)) {
			PlanFacts facts = timeline(shape).explain(jdbc);

			QueryGuard.assertUnderCeiling(facts, MAX_TIMELINE_BLOCKS, "log timeline — " + shape.name());
		}
		QueryGuard.assertCeilingCanFail(jdbc, MAX_TIMELINE_BLOCKS, "log_record");
	}

	@Test
	void theTimelinePrunesToItsWindow() {
		Instant since = windowStart();

		PlanFacts facts = QueryPlans.logTimeline(null, null, null, null, null, null, null, since, Instant.now())
			.explain(jdbc);

		QueryGuard.assertPrunesFrom(jdbc, facts, "log_record", since, "a 14-day log timeline");
	}

	@Test
	void theAggregateDoesNotSpill() {
		Instant since = windowStart();
		for (Shape shape : uiShapes(since)) {
			PlanFacts facts = timeline(shape).explain(jdbc);

			QueryGuard.assertNoTempFiles(facts, "log timeline — " + shape.name());
		}
	}

	@Test
	void theChartStaysWithinAnOrderOfMagnitudeOfTheListBesideIt() {
		Instant since = windowStart();
		long list = QueryPlans.logs(null, null, null, null, null, null, null, since, null, null)
			.explain(jdbc)
			.logicalIo();
		PlanFacts chart = QueryPlans.logTimeline(null, null, null, null, null, null, null, since, Instant.now())
			.explain(jdbc);

		assertThat(chart.logicalIo())
			.as("blocks for the 14-day timeline against the %d the log list beside it costs%n%s", list, chart.plan())
			.isLessThan(10 * list);
	}

	private QueryPlans.Built timeline(Shape shape) {
		Instant from = shape.from() != null ? shape.from()
				: partitions.earliestPartitionStart(PartitionManager.LOG_RECORD).orElseThrow();
		return QueryPlans.logTimeline(shape.project(), shape.environment(), null, null, null, null, null, from,
				shape.to());
	}

	private static Instant windowStart() {
		return QueryGuard.startOfPartitionHolding(Instant.now().minus(WINDOW_DAYS, ChronoUnit.DAYS));
	}

}
