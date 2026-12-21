package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class ClientReportCountersTest {

	private final ClientReportCounters counters = new ClientReportCounters();

	@Test
	void addsUpAReasonAcrossCategories() {
		record("""
				{"discarded_events":[{"reason":"sample_rate","category":"error","quantity":3},
				{"reason":"sample_rate","category":"span","quantity":4}]}
				""");

		assertThat(counters.snapshot()).containsExactly(Map.entry("7:sample_rate", 7L));
	}

	@Test
	void countsReasonsNoSdkDefinesTogetherAsOther() {
		record("""
				{"discarded_events":[{"reason":"made-up-1","category":"x1","quantity":2},
				{"reason":"made:up:2","category":"x2","quantity":3},{"category":"error"}]}
				""");

		assertThat(counters.snapshot()).containsExactly(Map.entry("7:other", 6L));
	}

	private void record(String report) {
		counters.record(7, new ObjectMapper().readTree(report));
	}
}
