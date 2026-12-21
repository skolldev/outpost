package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.outpost.support.PlanFacts;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class QueryGuardTest {

	@Test
	void assertNoJitFailsOnAPlanPostgresCompiledNamingTheStatementAndTheCompileCost() {
		PlanFacts compiled = PlanFacts.parse(fixture("plans/count-jit-compiled.json"));

		assertThatThrownBy(() -> QueryGuard.assertNoJit(compiled, "trace search page 1"))
			.isInstanceOf(AssertionError.class)
			.hasMessageContaining("functions JIT-compiled for trace search page 1 (3.6 ms)")
			.hasMessageContaining("jit_above_cost")
			.hasMessageContaining("\"Functions\": 3");
	}

	@Test
	void assertNoJitPassesAPlanPostgresInterpreted() {
		PlanFacts interpreted = PlanFacts.parse(fixture("plans/log-page-bounded.json"));

		assertThatCode(() -> QueryGuard.assertNoJit(interpreted, "log page")).doesNotThrowAnyException();
	}

	@Test
	void aWindowStartLateOnSundayWidensToTheMondayItsWeeklyPartitionStartsOn() {
		Instant sundayNight = Instant.parse("2026-11-22T21:18:27Z");

		assertThat(QueryGuard.startOfPartitionHolding(sundayNight)).isEqualTo(Instant.parse("2026-11-16T00:00:00Z"));
	}

	@Test
	void aWindowStartOnAPartitionBoundaryStaysPut() {
		Instant monday = Instant.parse("2026-11-23T00:00:00Z");

		assertThat(QueryGuard.startOfPartitionHolding(monday)).isEqualTo(monday);
	}

	@Test
	void anHourThatWouldStraddleAPartitionBoundaryEndsOnTheBoundary() {
		Instant earlyMonday = Instant.parse("2026-12-21T00:49:52Z");

		assertThat(QueryGuard.endOfLatestHourInsideOnePartition(earlyMonday))
			.isEqualTo(Instant.parse("2026-12-21T00:00:00Z"));
	}

	@Test
	void anHourThatStartsOnAPartitionBoundaryEndsNow() {
		Instant oneOnMonday = Instant.parse("2026-12-21T01:00:00Z");

		assertThat(QueryGuard.endOfLatestHourInsideOnePartition(oneOnMonday)).isEqualTo(oneOnMonday);
	}

	private static String fixture(String path) {
		try (var in = QueryGuardTest.class.getClassLoader().getResourceAsStream(path)) {
			return new String(in.readAllBytes(), StandardCharsets.UTF_8);
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}

}
