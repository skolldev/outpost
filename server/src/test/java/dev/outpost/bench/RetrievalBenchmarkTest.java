package dev.outpost.bench;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

import dev.outpost.support.PlanFacts;
import dev.outpost.support.TelemetrySeeder;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

class RetrievalBenchmarkTest {

	@Nested
	class Scaling {

		@Test
		void scalesRowCountsButNotTheShapeOfTheData() {
			TelemetrySeeder.Scale tenth = TelemetrySeeder.Scale.DEFAULT.times(0.1);

			assertThat(tenth.events()).isEqualTo(TelemetrySeeder.Scale.DEFAULT.events() / 10);
			assertThat(tenth.logs()).isEqualTo(TelemetrySeeder.Scale.DEFAULT.logs() / 10);
			assertThat(tenth.txns()).isEqualTo(TelemetrySeeder.Scale.DEFAULT.txns() / 10);
			assertThat(tenth.users()).isEqualTo(TelemetrySeeder.Scale.DEFAULT.users());
			assertThat(tenth.issues()).isEqualTo(TelemetrySeeder.Scale.DEFAULT.issues());
			assertThat(tenth.windowDays()).isEqualTo(TelemetrySeeder.Scale.DEFAULT.windowDays());
			assertThat(tenth.releases()).isEqualTo(TelemetrySeeder.Scale.DEFAULT.releases());
			assertThat(tenth.projects()).isEqualTo(TelemetrySeeder.Scale.DEFAULT.projects());
			assertThat(tenth.spansPerTxn()).isEqualTo(TelemetrySeeder.Scale.DEFAULT.spansPerTxn());
		}

		@Test
		void neverScalesRowCountsAwayToNothing() {
			TelemetrySeeder.Scale tiny = TelemetrySeeder.Scale.GUARD.times(0.000001);

			assertThat(tiny.events()).isPositive();
			assertThat(tiny.logs()).isPositive();
			assertThat(tiny.txns()).isPositive();
		}

		@Test
		void derivesSpanCountFromTransactions() {
			assertThat(TelemetrySeeder.Scale.DEFAULT.spans())
				.isEqualTo(TelemetrySeeder.Scale.DEFAULT.txns() * TelemetrySeeder.Scale.DEFAULT.spansPerTxn());
		}

		@Test
		void guardScaleStillSpansSeveralWeeks() {
			assertThat(TelemetrySeeder.Scale.GUARD.windowDays()).isGreaterThan(28);
		}

	}

	@Nested
	class PageWalking {

		@Test
		void acceptsAPageOfFreshIds() {
			PageWalk walk = PageWalk.inspect(List.of("a", "b"), List.of("c", "d"));

			assertThat(walk.advanced()).isTrue();
		}

		@Test
		void rejectsAPageThatRepeatsTheOneBeforeIt() {
			PageWalk walk = PageWalk.inspect(List.of("a", "b"), List.of("a", "b"));

			assertThat(walk.advanced()).isFalse();
			assertThat(walk.sharedWithPreviousPage()).containsExactly("a", "b");
			assertThat(walk.describe()).contains("really page 1");
		}

		@Test
		void rejectsAPartialOverlapToo() {
			PageWalk walk = PageWalk.inspect(List.of("a", "b"), List.of("b", "c"));

			assertThat(walk.advanced()).isFalse();
			assertThat(walk.sharedWithPreviousPage()).containsExactly("b");
		}

		@Test
		void rejectsAPageThatRepeatsARowWithinItself() {
			PageWalk walk = PageWalk.inspect(List.of(), List.of("a", "a", "b"));

			assertThat(walk.advanced()).isFalse();
			assertThat(walk.repeatedWithinPage()).containsExactly("a");
		}

		@Test
		void treatsTheFirstPageAsAdvanced() {
			assertThat(PageWalk.inspect(List.of(), List.of("a", "b")).advanced()).isTrue();
		}

	}

	@Nested
	class CursorWalking {

		private static final int PAGE_SIZE = 10;

		@Test
		void returnsTheCursorThatOpensTheRequestedPage() throws Exception {
			CursorWalk walk = CursorWalk.to(5, pagesOf(200));

			assertThat(walk.depth()).isEqualTo(5);
			assertThat(walk.cursor()).isEqualTo(cursorFor(5));
			assertThat(walk.pageIsFull()).isTrue();
		}

		@Test
		void doesNotStopAPageEarlyOrRunAPageLate() throws Exception {
			assertThat(CursorWalk.to(2, pagesOf(200)).cursor()).isEqualTo(cursorFor(2));
			assertThat(CursorWalk.to(20, pagesOf(200)).cursor()).isEqualTo(cursorFor(20));
		}

		@Test
		void stopsAtTheLastPageWhenTheDataRunsOut() throws Exception {
			CursorWalk walk = CursorWalk.to(50, pagesOf(35));

			assertThat(walk.depth()).isEqualTo(4);
			assertThat(walk.cursor()).isEqualTo(cursorFor(4));
			assertThat(walk.pageIsFull()).isFalse();
		}

		@Test
		void reportsAnExactlyFullFinalPageAsNotGuaranteedFull() throws Exception {
			CursorWalk walk = CursorWalk.to(50, pagesOf(40));

			assertThat(walk.depth()).isEqualTo(4);
			assertThat(walk.pageIsFull()).isFalse();
		}

		@Test
		void refusesADatasetWithNowhereToWalk() {
			assertThatThrownBy(() -> CursorWalk.to(50, pagesOf(PAGE_SIZE)))
				.isInstanceOf(AssertionError.class)
				.hasMessageContaining("needs somewhere to go");
		}

		@Test
		void failsWhenTheCursorStopsAdvancing() {
			CursorWalk.Pages stuck = cursor -> new CursorWalk.Page(List.of("a", "b"), "always-page-1");

			assertThatThrownBy(() -> CursorWalk.to(50, stuck)).isInstanceOf(AssertionError.class)
				.hasMessageContaining("really page 1");
		}

		private static CursorWalk.Pages pagesOf(int rows) {
			return cursor -> {
				int page = cursor == null ? 1 : Integer.parseInt(cursor.substring("page-".length()));
				int firstRow = (page - 1) * PAGE_SIZE;
				List<String> ids = new ArrayList<>();
				for (int row = firstRow; row < Math.min(firstRow + PAGE_SIZE, rows); row++) {
					ids.add("row-" + row);
				}
				boolean more = firstRow + PAGE_SIZE < rows;
				return new CursorWalk.Page(ids, more ? cursorFor(page + 1) : null);
			};
		}

		private static String cursorFor(int page) {
			return "page-" + page;
		}

	}

	@Nested
	class ScenarioFiltering {

		private static final List<String> KNOWN = List.of("issues", "traces", "trace detail");

		@Test
		void runsEveryScenarioWhenNoneIsNamed() {
			for (String unset : new String[] { null, "", "  " }) {
				ScenarioFilter filter = ScenarioFilter.parse(unset, KNOWN);

				assertThat(KNOWN).allMatch(filter::selects);
				assertThat(filter.describe()).isEqualTo("all");
			}
		}

		@Test
		void runsOnlyTheNamedScenarios() {
			ScenarioFilter filter = ScenarioFilter.parse("traces", KNOWN);

			assertThat(filter.selects("traces")).isTrue();
			assertThat(filter.selects("issues")).isFalse();
			assertThat(filter.selects("trace detail")).isFalse();
			assertThat(filter.describe()).isEqualTo("traces");
		}

		@Test
		void takesSeveralNamesAndSpellsASpaceAsAHyphen() {
			ScenarioFilter filter = ScenarioFilter.parse(" Trace-Detail, traces ,traces", KNOWN);

			assertThat(filter.selects("trace detail")).isTrue();
			assertThat(filter.selects("traces")).isTrue();
			assertThat(filter.selects("issues")).isFalse();
			assertThat(filter.describe()).isEqualTo("trace detail, traces");
		}

		@Test
		void refusesANameNoScenarioHasRatherThanRunningNothing() {
			assertThatThrownBy(() -> ScenarioFilter.parse("traces,trace", KNOWN))
				.isInstanceOf(IllegalArgumentException.class)
				.hasMessageContaining("\"trace\"")
				.hasMessageContaining("issues, traces, trace-detail");
		}

	}

	@Nested
	class PlanParsing {

		private final PlanFacts facts = PlanFacts.parse(fixture("plans/log-page-bounded.json"));

		@Test
		void sumsBufferCountsAcrossEveryNodeAndPlanning() {
			assertThat(facts.sharedHits()).isEqualTo(325);
			assertThat(facts.sharedReads()).isZero();
			assertThat(facts.logicalIo()).isEqualTo(325);
		}

		@Test
		void collectsThePartitionsTheQueryActuallyRead() {
			assertThat(facts.partitionsScanned("log_record")).containsExactly("log_record_p20260713",
					"log_record_p20260720", "log_record_p20260727", "log_record_p20260803", "log_record_p20260810");
			assertThat(facts.partitionsScanned("event")).isEmpty();
		}

		@Test
		void separatesSequentialScansFromOtherAccess() {
			assertThat(facts.sequentialScansOf("log_record")).hasSize(5);
			assertThat(facts.sequentialScansOf("event")).isEmpty();
		}

		@Test
		void recordsWhichNodeTypesRan() {
			assertThat(facts.ran("Sort")).isTrue();
			assertThat(facts.ran("Append")).isTrue();
			assertThat(facts.ran("Index Scan")).isFalse();
		}

		@Test
		void reportsNoTempIoForAPlanThatSortedInMemory() {
			assertThat(facts.tempBlocks()).isZero();
		}

		@Test
		void readsThePlanningTimeThatExecutionTimeLeavesOut() {
			assertThat(facts.planningMillis()).isEqualTo(0.213);
		}

		@Test
		void reportsNoJitForAPlanPostgresInterpreted() {
			assertThat(facts.jitRan()).isFalse();
			assertThat(facts.jitFunctions()).isZero();
			assertThat(facts.jitMillis()).isZero();
		}

	}

	@Nested
	class JitParsing {

		private final PlanFacts interpreted = PlanFacts.parse(fixture("plans/log-page-bounded.json"));

		private final PlanFacts compiled = PlanFacts.parse(fixture("plans/count-jit-compiled.json"));

		@Test
		void readsHowManyFunctionsPostgresCompiledAndWhatTheCompileCost() {
			assertThat(compiled.jitRan()).isTrue();
			assertThat(compiled.jitFunctions()).isEqualTo(3);
			assertThat(compiled.jitMillis()).isEqualTo(3.641);
			assertThat(compiled.planningMillis()).isEqualTo(0.653);
		}

		@Test
		void stillReadsTheBlocksOfACompiledPlan() {
			assertThat(compiled.logicalIo()).isEqualTo(2 * (477 + 31) + 167);
		}

		@Test
		void addsPlanningAndJitAcrossTheStatementsOfOneEndpoint() {
			PlanFacts endpoint = PlanFacts.NONE.merge(interpreted).merge(compiled).merge(compiled);

			assertThat(endpoint.planningMillis()).isCloseTo(0.213 + 2 * 0.653, within(1e-9));
			assertThat(endpoint.jitFunctions()).isEqualTo(6);
			assertThat(endpoint.jitMillis()).isCloseTo(2 * 3.641, within(1e-9));
			assertThat(endpoint.jitRan()).isTrue();
		}

		@Test
		void anEndpointWhoseStatementsAllRanInterpretedPaidNoJit() {
			assertThat(PlanFacts.NONE.merge(interpreted).merge(interpreted).jitRan()).isFalse();
		}

		@Test
		void aStatementWithoutASummaryHasNoPlanningTimeOrJit() {
			PlanFacts bare = PlanFacts.parse("[{\"Plan\": {\"Node Type\": \"Result\"}}]");

			assertThat(bare.planningMillis()).isZero();
			assertThat(bare.jitRan()).isFalse();
		}

		@Test
		void countsCompiledFunctionsEvenWhenPostgresOmitsTheirTiming() {
			PlanFacts untimed = PlanFacts.parse("[{\"Plan\": {\"Node Type\": \"Result\"}, \"JIT\": {\"Functions\": 2}}]");

			assertThat(untimed.jitRan()).isTrue();
			assertThat(untimed.jitMillis()).isZero();
		}

	}

	@Nested
	class PlanParsingEdgeCases {

		private static final String PLAN = """
				[
				  {
				    "Plan": {
				      "Node Type": "Sort",
				      "Actual Loops": 1,
				      "Shared Hit Blocks": 100,
				      "Shared Read Blocks": 7,
				      "Temp Read Blocks": 40,
				      "Temp Written Blocks": 44,
				      "Plans": [
				        {
				          "Node Type": "Append",
				          "Actual Loops": 1,
				          "Shared Hit Blocks": 100,
				          "Plans": [
				            {
				              "Node Type": "Seq Scan",
				              "Relation Name": "event_p20260720",
				              "Actual Loops": 1,
				              "Shared Hit Blocks": 100
				            },
				            {
				              "Node Type": "Seq Scan",
				              "Relation Name": "event_p20260601",
				              "Actual Loops": 0,
				              "Shared Hit Blocks": 0
				            }
				          ]
				        }
				      ]
				    }
				  }
				]
				""";

		private final PlanFacts facts = PlanFacts.parse(PLAN);

		@Test
		void ignoresPartitionsTheExecutorNeverTouched() {
			assertThat(facts.partitionsScanned("event")).containsExactly("event_p20260720");
			assertThat(facts.sequentialScansOf("event")).containsExactly("event_p20260720");
		}

		@Test
		void sumsTempBlocksInBothDirections() {
			assertThat(facts.tempReadBlocks()).isEqualTo(40);
			assertThat(facts.tempWrittenBlocks()).isEqualTo(44);
			assertThat(facts.tempBlocks()).isEqualTo(84);
		}

		@Test
		void countsBlocksReadFromDiskAlongsideBlocksFoundInCache() {
			assertThat(facts.sharedHits()).isEqualTo(300);
			assertThat(facts.sharedReads()).isEqualTo(7);
			assertThat(facts.logicalIo()).isEqualTo(307);
		}

		@Test
		void mergesTheFactsOfSeveralStatements() {
			PlanFacts merged = PlanFacts.NONE.merge(facts).merge(facts);

			assertThat(merged.logicalIo()).isEqualTo(2 * facts.logicalIo());
			assertThat(merged.partitionsScanned("event")).containsExactly("event_p20260720");
		}

	}

	private static String fixture(String path) {
		try (var in = RetrievalBenchmarkTest.class.getClassLoader().getResourceAsStream(path)) {
			return new String(in.readAllBytes(), StandardCharsets.UTF_8);
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}

}
