package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import dev.outpost.support.GuardDataset;
import dev.outpost.support.PlanFacts;
import dev.outpost.support.TelemetrySeeder;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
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
class TransactionGroupPerformanceTest {

	private static final long MAX_LEADERBOARD_BLOCKS = 2_000;

	private static final long MAX_DETAIL_BLOCKS = 200;

	static final long MAX_ERROR_BLOCKS = 600;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	TelemetrySeeder.Seeded seeded;

	@BeforeAll
	void seed() {
		seeded = GuardDataset.seedUnlessUnwrittenSinceLastSeed(jdbc, partitions);
	}

	private record Shape(String name, List<Long> project, List<String> environment, String release, String query,
			String sort, int days) {

		static Shape of(String name, List<Long> project, List<String> environment, int days) {
			return new Shape(name, project, environment, null, null, "total_ms", days);
		}

		Shape sortedBy(String sort) {
			return new Shape(name + ", sort=" + sort, project, environment, release, query, sort, days);
		}

		Shape filteredBy(String label, String release, String query) {
			return new Shape(name + ", " + label, project, environment, release, query, sort, days);
		}
	}

	private List<Shape> uiShapes() {
		List<Long> oneProject = List.of(seeded.projectId());
		List<String> oneEnvironment = List.of(seeded.environment());
		Shape widest = Shape.of("30d (the cap)", null, null, 30);
		List<Shape> shapes = new ArrayList<>(List.of(widest, Shape.of("14d (the default)", null, null, 14),
				Shape.of("30d, one project", oneProject, null, 30),
				Shape.of("30d, one environment", null, oneEnvironment, 30),
				Shape.of("30d, project + environment", oneProject, oneEnvironment, 30),
				Shape.of("1h", null, null, 0),
				widest.filteredBy("one release", seeded.release(), null),
				widest.filteredBy("name search", null, "orders"),
				widest.filteredBy("release + name search", seeded.release(), "orders")));
		for (String sort : QueryPlans.transactionGroupSorts()) {
			shapes.add(widest.sortedBy(sort));
		}
		return List.copyOf(shapes);
	}

	@Test
	void noShapeSequentiallyScansTheTransactionTable() {
		for (Shape shape : uiShapes()) {
			PlanFacts facts = leaderboard(shape).explain(jdbc);

			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, "leaderboard — " + shape.name());
		}
	}

	@Test
	void everyShapeStaysUnderItsCeiling() {
		for (Shape shape : uiShapes()) {
			PlanFacts facts = leaderboard(shape).explain(jdbc);

			QueryGuard.assertUnderCeiling(facts, MAX_LEADERBOARD_BLOCKS, "leaderboard — " + shape.name());
		}
		QueryGuard.assertCeilingCanFail(jdbc, MAX_LEADERBOARD_BLOCKS, "txn");
	}

	@Test
	void theLeaderboardPrunesToItsWindow() {
		Shape widest = uiShapes().get(0);
		QueryPlans.Built built = leaderboard(widest);

		PlanFacts facts = built.explain(jdbc);

		assertThat(built.rows(jdbc)).as("Transaction Groups returned — pruning to nothing proves nothing").isNotEmpty();
		QueryGuard.assertPrunesFrom(jdbc, facts, "txn", window(widest).from(), "a 30-day leaderboard");
	}

	@Test
	void nothingIsEvaluatedOncePerGroup() {
		for (Shape shape : uiShapes()) {
			PlanFacts facts = leaderboard(shape).explain(jdbc);

			assertThat(facts.correlatedSubplans())
				.as("subplans re-run per output row by leaderboard — %s%n%s", shape.name(), facts.plan())
				.isEmpty();
		}
	}

	@Test
	void theFixtureStillFillsTheLimitOnceTheSampleFloorApplies() {
		Shape widest = uiShapes().get(0);

		int ranked = leaderboard(widest).rows(jdbc).size();
		long distinct = (long) cardinality(widest).rows(jdbc).get(0).get("distinct_groups");

		assertThat(ranked).as("ranked groups at the 30-day cap — the floor left too few to certify a plan")
			.isGreaterThan(100);
		assertThat(distinct).as("distinct Transaction Groups in the window").isGreaterThan(100);
	}

	@Test
	void theCardinalityCountIsGuardedLikeTheListItAnnotates() {
		for (Shape shape : uiShapes()) {
			PlanFacts facts = cardinality(shape).explain(jdbc);
			String what = "cardinality — " + shape.name();

			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
			QueryGuard.assertUnderCeiling(facts, MAX_LEADERBOARD_BLOCKS, what);
			QueryGuard.assertNoTempFiles(facts, what);
			assertThat(facts.correlatedSubplans()).as("subplans re-run per output row by %s%n%s", what, facts.plan())
				.isEmpty();
		}
	}

	@Test
	void theDetailViewIsGuardedLikeTheListItOpensFrom() {
		for (Group group : detailGroups()) {
			QueryPlans.Built built = detail(group);
			PlanFacts facts = built.explain(jdbc);
			String what = "detail — " + group.label();

			assertThat((Long) built.rows(jdbc).get(0).get("txn_count")).as("Transactions in %s", what)
				.isGreaterThan(0);
			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
			QueryGuard.assertUnderCeiling(facts, MAX_DETAIL_BLOCKS, what);
			QueryGuard.assertNoTempFiles(facts, what);
			assertThat(facts.correlatedSubplans()).as("subplans re-run per output row by %s%n%s", what, facts.plan())
				.isEmpty();
		}
		QueryGuard.assertCeilingCanFail(jdbc, MAX_DETAIL_BLOCKS, "txn");
	}

	@Test
	void theTrendIsGuardedLikeTheStatisticsItAccompanies() {
		for (Group group : detailGroups()) {
			QueryPlans.Built built = trend(group);
			PlanFacts facts = built.explain(jdbc);
			String what = "trend — " + group.label();

			assertThat(built.rows(jdbc)).as("buckets returned by %s", what).isNotEmpty();
			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
			QueryGuard.assertUnderCeiling(facts, MAX_DETAIL_BLOCKS, what);
			QueryGuard.assertNoTempFiles(facts, what);
			assertThat(facts.correlatedSubplans()).as("subplans re-run per output row by %s%n%s", what, facts.plan())
				.isEmpty();
		}
	}

	@Test
	void theTrendPrunesToTheSameWindowAsTheStatistics() {
		QueryPlans.Built built = trend(detailGroups().get(0));

		PlanFacts facts = built.explain(jdbc);

		assertThat(built.rows(jdbc)).as("buckets returned — pruning to nothing proves nothing").isNotEmpty();
		QueryGuard.assertPrunesFrom(jdbc, facts, "txn", window(uiShapes().get(0)).from(), "a 30-day trend");
	}

	@Test
	void everyPredicateOnTheDetailViewIsAnIndexCondition() {
		for (Group group : detailGroups()) {
			for (Map.Entry<String, QueryPlans.Built> statement : Map.of("detail", detail(group), "trend",
					trend(group))
				.entrySet()) {
				PlanFacts facts = statement.getValue().explain(jdbc);

				assertThat(facts.plan())
					.as("%s — %s re-checks a predicate per row rather than seeking on it%n%s", statement.getKey(),
							group.label(), facts.plan())
					.doesNotContain("\"Filter\"");
			}
		}
	}

	@Test
	void theDetailViewPrunesToItsWindow() {
		Group group = detailGroups().get(0);

		PlanFacts facts = detail(group).explain(jdbc);

		QueryGuard.assertPrunesFrom(jdbc, facts, "txn", window(uiShapes().get(0)).from(), "a 30-day detail view");
	}

	@Test
	void theErrorCountIsGuardedLikeTheDetailViewItCompletes() {
		for (Group group : detailGroups()) {
			QueryPlans.Built built = errors(group);
			PlanFacts facts = built.explain(jdbc);
			String what = "error count — " + group.label();

			assertThat((Long) built.rows(jdbc).get(0).get("count")).as("Transactions with errors in %s", what)
				.isGreaterThan(0);
			QueryGuard.assertNoSequentialScanOfTelemetry(jdbc, facts, what);
			QueryGuard.assertUnderCeiling(facts, MAX_ERROR_BLOCKS, what);
			QueryGuard.assertNoTempFiles(facts, what);
			QueryGuard.assertPrunesFrom(jdbc, facts, "txn", window(uiShapes().get(0)).from(), what);
		}
		QueryGuard.assertCeilingCanFail(jdbc, MAX_ERROR_BLOCKS, "txn");
	}

	private QueryPlans.Built errors(Group group) {
		TimeWindow window = window(uiShapes().get(0));
		return QueryPlans.transactionGroupErrors(group.project(), group.name(), group.op(), null, null, window.from(),
				window.to());
	}

	private record Group(String label, long project, String name, String op) {
	}

	private List<Group> detailGroups() {
		return List.of(busiestGroup("busiest group", "op IS NOT NULL"), busiestGroup("null op", "op IS NULL"));
	}

	private Group busiestGroup(String label, String where) {
		return jdbc.sql("""
				SELECT project_id, name, op FROM txn WHERE %s
				GROUP BY project_id, name, op ORDER BY count(*) DESC, project_id, name LIMIT 1
				""".formatted(where))
			.query((rs, i) -> new Group(label, rs.getLong("project_id"), rs.getString("name"), rs.getString("op")))
			.single();
	}

	private QueryPlans.Built detail(Group group) {
		TimeWindow window = window(uiShapes().get(0));
		return QueryPlans.transactionGroupDetail(group.project(), group.name(), group.op(), null, null, window.from(),
				window.to());
	}

	private QueryPlans.Built trend(Group group) {
		TimeWindow window = window(uiShapes().get(0));
		return QueryPlans.transactionGroupTrend(group.project(), group.name(), group.op(), null, null, window.from(),
				window.to());
	}

	private QueryPlans.Built leaderboard(Shape shape) {
		TimeWindow window = window(shape);
		return QueryPlans.transactionGroups(shape.project(), shape.environment(), shape.release(), shape.query(),
				shape.sort(), window.from(), window.to());
	}

	private QueryPlans.Built cardinality(Shape shape) {
		TimeWindow window = window(shape);
		return QueryPlans.transactionGroupCardinality(shape.project(), shape.environment(), shape.release(),
				shape.query(), window.from(), window.to());
	}

	private TimeWindow window(Shape shape) {
		Instant now = Instant.now();
		Instant from = shape.days() > 0 ? now.minus(shape.days(), ChronoUnit.DAYS) : now.minus(1, ChronoUnit.HOURS);
		return QueryPlans.transactionGroupWindow(from, now);
	}

}
