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
class TraceSearchOrderingPerformanceTest {

	private static final List<String> START_ORDER_AND_TRACE_LOOKUP = List.of("idx_txn_start_id", "idx_txn_trace");

	private static final String DEDUP_BY_SORTING_EVERY_TRACE = "Unique";

	private static final String NAME_NO_TRANSACTION_HAS = "no-such-transaction";

	private static final int WINDOW_DAYS = 14;

	private static final int DEEP_PAGE = 3;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	TelemetrySeeder.Seeded seeded;

	@BeforeAll
	void seed() {
		seeded = GuardDataset.seedUnlessUnwrittenSinceLastSeed(jdbc, partitions);
	}

	private record Shape(String name, Boolean hasErrors, Instant from) {

		QueryPlans.Built at(String cursor) {
			return QueryPlans.traceSearch(null, null, null, null, null, null, hasErrors, from, null, cursor);
		}

		List<QueryPlans.Built> statementsAt(JdbcClient jdbc, String cursor) {
			return QueryPlans.traceSearchStatements(jdbc, null, null, null, null, null, null, hasErrors, from, null,
					cursor);
		}
	}

	private List<Shape> uiShapes(Instant since) {
		return List.of(new Shape("All time", null, null), new Shape("14d (the default)", null, since),
				new Shape("with errors, All time", true, null), new Shape("with errors, 14d", true, since));
	}

	@Test
	void pageOneWalksTransactionsNewestFirstInsteadOfSortingThem() {
		PlanFacts facts = new Shape("All time", null, null).at(null).explain(jdbc);

		QueryGuard.assertWalksIndex(jdbc, facts, PartitionManager.TXN, START_ORDER_AND_TRACE_LOOKUP,
				"trace search page 1");
	}

	@Test
	void theDefaultWindowWalksOnlyThePartitionsInsideIt() {
		Instant since = windowStart();
		PlanFacts facts = new Shape("14d (the default)", null, since).at(null).explain(jdbc);

		QueryGuard.assertWalksIndex(jdbc, facts, PartitionManager.TXN, START_ORDER_AND_TRACE_LOOKUP,
				"trace search page 1, 14d");
		QueryGuard.assertPrunesFrom(jdbc, facts, PartitionManager.TXN, since, "trace search page 1, 14d");
	}

	@Test
	void everyShapeFillsItsPageAtDepthFromTheNewestTransactionsWithoutSpilling() {
		Instant since = windowStart();
		for (Shape shape : uiShapes(since)) {
			for (String cursor : new String[] { null, QueryPlans.traceCursorAtPage(jdbc, DEEP_PAGE, shape::at) }) {
				String what = "trace search — " + shape.name() + (cursor == null ? ", page 1" : ", page " + DEEP_PAGE);
				List<QueryPlans.Built> statements = shape.statementsAt(jdbc, cursor);

				assertThat(statements).as("statements run by %s — a second one sorts every error Trace in range", what)
					.hasSize(1);
				assertThat(statements.get(0).rows(jdbc)).as("rows read by %s", what)
					.hasSize(QueryPlans.tracePageSize() + 1);
				PlanFacts facts = statements.get(0).explain(jdbc);
				QueryGuard.assertReadsOnlyIndex(jdbc, facts, PartitionManager.TXN, START_ORDER_AND_TRACE_LOOKUP, what);
				QueryGuard.assertNoTempFiles(facts, what);
			}
		}
	}

	@Test
	void errorSearchSortsEveryErrorTraceOnlyWhenTheNewestTransactionsCannotFillThePage() {
		List<QueryPlans.Built> statements = QueryPlans.traceSearchStatements(jdbc, null, null, null,
				NAME_NO_TRANSACTION_HAS, null, null, true, null, null, null);

		assertThat(statements).hasSize(2);
		assertThat(statements.get(1).explain(jdbc).ran(DEDUP_BY_SORTING_EVERY_TRACE)).isTrue();
	}

	private static Instant windowStart() {
		return Instant.now().minus(WINDOW_DAYS, ChronoUnit.DAYS);
	}

}
