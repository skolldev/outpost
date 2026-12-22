package dev.outpost.pipeline;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.PreparedStatementCreator;
import org.springframework.jdbc.core.RowMapper;

class TelemetryOriginsTest {

	private static final Instant AT = Instant.parse("2026-12-15T10:00:00Z");

	private record Origin(long projectId, String environment, String release,
			Instant timestamp) implements ProcessedTelemetry {

		Origin(long projectId, String environment, String release) {
			this(projectId, environment, release, AT);
		}
	}

	private final JdbcTemplate jdbc = mock(JdbcTemplate.class);

	private final TelemetryOrigins origins = new TelemetryOrigins(jdbc);

	@Test
	void upsertsOnceForABatchSharingOneOrigin() {
		List<Origin> batch = IntStream.range(0, 500).mapToObj(i -> new Origin(1L, "prod", "shop@1.0.0")).toList();

		origins.ensure(batch);

		verify(jdbc, times(1)).update(contains("INTO environment"), eq(1L), eq("prod"));
		verify(jdbc, times(1)).update(contains("INTO release"), eq(1L), eq("shop@1.0.0"));
		verifyFirstSeen(1L, "shop@1.0.0", "prod", AT);
		verifyProjectsHeldInOneQuery();
		verifyNoMoreInteractions(jdbc);
	}

	@Test
	void recordsTheEarliestTimestampOfABatchForEachReleaseAndEnvironment() {
		origins.ensure(List.of(new Origin(1L, "prod", "shop@1.0.0", AT.plusSeconds(60)),
				new Origin(1L, "prod", "shop@1.0.0", AT.minusSeconds(60)), new Origin(1L, "prod", "shop@1.0.0", AT),
				new Origin(1L, "staging", "shop@1.0.0", AT.plusSeconds(5))));

		verifyFirstSeen(1L, "shop@1.0.0", "prod", AT.minusSeconds(60));
		verifyFirstSeen(1L, "shop@1.0.0", "staging", AT.plusSeconds(5));
		verify(jdbc, times(2)).update(contains("INTO release_first_seen"), any(Object[].class));
	}

	@Test
	void recordsFirstSeenInASortedOrderSoConcurrentBatchesCannotDeadlock() {
		origins.ensure(List.of(new Origin(2L, "prod", "shop@1.0.0"), new Origin(1L, "staging", "shop@1.0.1"),
				new Origin(1L, "staging", "shop@1.0.0"), new Origin(1L, "prod", "shop@1.0.0")));

		InOrder order = inOrder(jdbc);
		order.verify(jdbc).update(contains("INTO release"), eq(2L), eq("shop@1.0.0"));
		verifyFirstSeen(order, 1L, "shop@1.0.0", "prod", AT);
		verifyFirstSeen(order, 1L, "shop@1.0.0", "staging", AT);
		verifyFirstSeen(order, 1L, "shop@1.0.1", "staging", AT);
		verifyFirstSeen(order, 2L, "shop@1.0.0", "prod", AT);
	}

	@Test
	void upsertsOncePerDistinctPair() {
		origins.ensure(List.of(new Origin(1L, "prod", "shop@1.0.0"), new Origin(1L, "prod", "shop@1.0.1"),
				new Origin(1L, "staging", "shop@1.0.0"), new Origin(2L, "prod", "shop@1.0.0")));

		verify(jdbc).update(contains("INTO environment"), eq(1L), eq("prod"));
		verify(jdbc).update(contains("INTO environment"), eq(1L), eq("staging"));
		verify(jdbc).update(contains("INTO environment"), eq(2L), eq("prod"));
		verify(jdbc).update(contains("INTO release"), eq(1L), eq("shop@1.0.0"));
		verify(jdbc).update(contains("INTO release"), eq(1L), eq("shop@1.0.1"));
		verify(jdbc).update(contains("INTO release"), eq(2L), eq("shop@1.0.0"));
		verifyFirstSeen(1L, "shop@1.0.0", "prod", AT);
		verifyFirstSeen(1L, "shop@1.0.1", "prod", AT);
		verifyFirstSeen(1L, "shop@1.0.0", "staging", AT);
		verifyFirstSeen(2L, "shop@1.0.0", "prod", AT);
		verifyProjectsHeldInOneQuery();
		verifyNoMoreInteractions(jdbc);
	}

	@Test
	void skipsReleaselessOrigins() {
		origins.ensure(List.of(new Origin(1L, "prod", null), new Origin(1L, "prod", "shop@1.0.0")));

		verify(jdbc, times(1)).update(contains("INTO environment"), eq(1L), eq("prod"));
		verify(jdbc, times(1)).update(contains("INTO release"), eq(1L), eq("shop@1.0.0"));
		verifyFirstSeen(1L, "shop@1.0.0", "prod", AT);
		verifyProjectsHeldInOneQuery();
		verifyNoMoreInteractions(jdbc);
	}

	@Test
	void skipsBlankReleases() {
		origins.ensure(List.of(new Origin(1L, "prod", ""), new Origin(1L, "prod", "  "),
				new Origin(1L, "prod", "shop@1.0.0")));

		verify(jdbc, times(1)).update(contains("INTO environment"), eq(1L), eq("prod"));
		verify(jdbc, times(1)).update(contains("INTO release"), eq(1L), eq("shop@1.0.0"));
		verifyFirstSeen(1L, "shop@1.0.0", "prod", AT);
		verifyProjectsHeldInOneQuery();
		verifyNoMoreInteractions(jdbc);
	}

	@Test
	void upsertsInASortedOrderSoConcurrentBatchesCannotDeadlock() {
		origins.ensure(List.of(new Origin(2L, "staging", "shop@1.0.1"), new Origin(1L, "prod", "shop@1.0.0")));

		InOrder order = inOrder(jdbc);
		order.verify(jdbc).update(contains("INTO environment"), eq(1L), eq("prod"));
		order.verify(jdbc).update(contains("INTO environment"), eq(2L), eq("staging"));
		order.verify(jdbc).update(contains("INTO release"), eq(1L), eq("shop@1.0.0"));
		order.verify(jdbc).update(contains("INTO release"), eq(2L), eq("shop@1.0.1"));
	}

	@Test
	void doesNothingForAnEmptyBatch() {
		origins.ensure(List.of());

		verify(jdbc, times(0)).update(anyString(), eq(1L), eq("prod"));
		verifyProjectsHeldInOneQuery();
		verifyNoMoreInteractions(jdbc);
	}

	private void verifyFirstSeen(long project, String release, String environment, Instant at) {
		verify(jdbc).update(contains("INTO release_first_seen"), eq(project), eq(release), eq(environment),
				eq(Timestamp.from(at)));
	}

	private void verifyFirstSeen(InOrder order, long project, String release, String environment, Instant at) {
		order.verify(jdbc).update(contains("INTO release_first_seen"), eq(project), eq(release), eq(environment),
				eq(Timestamp.from(at)));
	}

	private void verifyProjectsHeldInOneQuery() {
		verify(jdbc, times(1)).query(any(PreparedStatementCreator.class), any(RowMapper.class));
	}
}
