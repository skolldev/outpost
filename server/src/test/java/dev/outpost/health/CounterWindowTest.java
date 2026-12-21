package dev.outpost.health;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class CounterWindowTest {

	private static final Instant START = Instant.parse("2026-12-21T09:00:00Z");

	private final CounterWindow<Long> window = new CounterWindow<>(Duration.ofMinutes(60), (a, b) -> a - b);

	@Test
	void countsSinceStartWhileTheProcessIsYoungerThanTheWindow() {
		window.sample(START, 5L);
		window.sample(START.plusSeconds(60), 8L);

		CounterWindow.Windowed<Long> windowed = window.since(START.plusSeconds(90), 11L);

		assertThat(windowed.counts()).isEqualTo(6L);
		assertThat(windowed.from()).isEqualTo(START);
		assertThat(windowed.sinceStart()).isTrue();
	}

	@Test
	void forgetsSamplesOlderThanTheWindowOnceItIsFull() {
		for (int minute = 0; minute <= 90; minute++) {
			window.sample(START.plusSeconds(minute * 60L), (long) minute * 10);
		}

		CounterWindow.Windowed<Long> windowed = window.since(START.plusSeconds(90 * 60L + 30), 905L);

		assertThat(windowed.from()).isEqualTo(START.plusSeconds(30 * 60L));
		assertThat(windowed.counts()).isEqualTo(605L);
		assertThat(windowed.sinceStart()).isFalse();
	}

	@Test
	void withoutAnySampleItCountsNothingFromNow() {
		CounterWindow.Windowed<Long> windowed = window.since(START, 7L);

		assertThat(windowed.counts()).isNull();
		assertThat(windowed.from()).isEqualTo(START);
		assertThat(windowed.sinceStart()).isTrue();
	}
}
