package dev.outpost.bench;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import org.junit.jupiter.api.Test;

class IngestBenchmarkTest {

	@Test
	void burstRateStaysWithinTheKnownGoodDriverRateAsCapacityGrows() {
		LoadDriver.Step step = IngestBenchmark.burstStep(50_000);

		assertThat(step.ratePerSecond()).isEqualTo(3_200);
		assertThat(step.duration()).isEqualTo(Duration.ofSeconds(47));
		assertThat(step.ratePerSecond() * step.duration().toSeconds()).isGreaterThanOrEqualTo(150_000);
	}

}
