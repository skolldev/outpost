package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.ingest.IngestMetrics;
import dev.outpost.logging.LogThrottle;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Predicate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.dao.DataIntegrityViolationException;

@ExtendWith(OutputCaptureExtension.class)
class PoisonIsolationTest {

	private final LogThrottle throttle = new LogThrottle(Duration.ofMinutes(1));

	private final List<List<String>> attempts = new ArrayList<>();

	private final List<String> poisoned = new ArrayList<>();

	@Test
	void aCleanBatchIsAttemptedOnceAndNeverSplit() {
		run(List.of("a", "b", "c"), item -> false);

		assertThat(attempts).containsExactly(List.of("a", "b", "c"));
		assertThat(poisoned).isEmpty();
	}

	@Test
	void onePoisonItemCostsOnlyItself() {
		run(List.of("a", "bad", "c"), "bad"::equals);

		assertThat(attempts).containsExactly(List.of("a", "bad", "c"), List.of("a"), List.of("bad"), List.of("c"));
		assertThat(poisoned).containsExactly("bad");
	}

	@Test
	void everyItemCanBePoison() {
		run(List.of("x", "y"), item -> true);

		assertThat(poisoned).containsExactly("x", "y");
	}

	@Test
	void theFailureReachesTheHandlerThatReportsIt() {
		List<String> reported = new ArrayList<>();
		PoisonIsolation.run(throttle, IngestMetrics.Signal.LOG, List.of("only"), item -> 42, batch -> {
			throw new IllegalStateException("constraint violated");
		}, (item, failure) -> reported.add(item + ": " + failure.getMessage()));

		assertThat(reported).containsExactly("only: constraint violated");
	}

	@Test
	void oneLineSummarisesTheBatchInsteadOfOnePerRow(CapturedOutput output) {
		run(List.of("a", "bad", "worse"), item -> !item.equals("a"));

		assertThat(output.getOut().lines().filter(line -> line.contains("PoisonIsolation"))).singleElement()
			.asString()
			.contains("WARN", "a batch of 3 log rows failed and was retried row by row: 2 dropped",
					"first failure in project 42: IllegalStateException");
	}

	@Test
	void aBatchThatStoresNothingIsAnError(CapturedOutput output) {
		run(List.of("x", "y"), item -> true);

		assertThat(output).contains("ERROR").contains("2 dropped");
	}

	@Test
	void theLineNamesTheSqlStateAndNeverTheRow(CapturedOutput output) {
		PoisonIsolation.run(throttle, IngestMetrics.Signal.LOG, List.of("row"), item -> 42, batch -> {
			throw new DataIntegrityViolationException("INSERT ... VALUES ('private body')",
					new SQLException("Failing row contains (private body)", "23514"));
		}, (item, failure) -> poisoned.add(item));

		assertThat(output).contains("DataIntegrityViolationException (SQLState 23514)")
			.doesNotContain("private body");
	}

	private void run(List<String> batch, Predicate<String> poison) {
		PoisonIsolation.run(throttle, IngestMetrics.Signal.LOG, batch, item -> 42, items -> {
			attempts.add(List.copyOf(items));
			if (items.stream().anyMatch(poison)) {
				throw new IllegalStateException("poison item in batch");
			}
		}, (item, failure) -> poisoned.add(item));
	}
}
