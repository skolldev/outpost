package dev.outpost.health;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.ingest.IngestMetrics;
import java.util.Map;
import org.junit.jupiter.api.Test;

class HealthTotalsTest {

	private static final IngestMetrics.Totals NO_INGEST = new IngestMetrics.Totals(Map.of(), Map.of(), 0, 0, 0);

	@Test
	void leavesOnlyTheDiscardsAndFailedTicksSinceTheEarlierReading() {
		HealthTotals earlier = new HealthTotals(NO_INGEST, 3, Map.of("7:sample_rate:error", 10L, "7:queue_overflow:error", 4L));
		HealthTotals later = new HealthTotals(NO_INGEST, 5,
				Map.of("7:sample_rate:error", 25L, "7:queue_overflow:error", 4L, "8:network_error:span", 2L));

		HealthTotals since = later.minus(earlier);

		assertThat(since.uptimeFailedTicks()).isEqualTo(2);
		assertThat(since.sdkDiscards()).containsOnly(Map.entry("7:sample_rate:error", 15L),
				Map.entry("8:network_error:span", 2L));
	}
}
