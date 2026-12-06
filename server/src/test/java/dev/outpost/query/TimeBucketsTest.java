package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class TimeBucketsTest {

	private static final Instant NOW = Instant.parse("2026-08-05T14:23:47Z");

	private static final Instant ALIGNED_NOW = Instant.parse("2026-08-05T00:00:00Z");

	@ParameterizedTest(name = "{0}h draws {2} buckets of {1}")
	@CsvSource({ "1, PT1M, 60", "24, PT15M, 96", "168, PT2H, 84", "336, PT4H, 84", "720, PT6H, 120" })
	void eachRangeDrawsItsRung(long windowHours, Duration expected, long expectedBuckets) {
		Instant from = ALIGNED_NOW.minus(windowHours, ChronoUnit.HOURS);

		Duration bucket = TimeBuckets.width(from, ALIGNED_NOW);

		assertThat(bucket).isEqualTo(expected);
		assertThat(Duration.between(from, ALIGNED_NOW).dividedBy(bucket)).isEqualTo(expectedBuckets);
	}

	@ParameterizedTest
	@CsvSource({ "1, PT1M", "24, PT15M", "168, PT2H", "336, PT4H", "720, PT6H" })
	void anUnalignedWindowSpansOneMoreBucketThanItsLength(long windowHours, Duration expected) {
		Instant from = NOW.minus(windowHours, ChronoUnit.HOURS);

		assertThat(TimeBuckets.width(from, NOW)).isEqualTo(expected);
	}

	@ParameterizedTest
	@CsvSource({ "1", "6", "24", "72", "168", "336", "720", "2160", "8760" })
	void noWindowUpToAYearDrawsMoreThanTheBandAllows(long windowHours) {
		Instant from = NOW.minus(windowHours, ChronoUnit.HOURS);

		assertThat(bucketsDrawn(from, NOW)).isBetween(1L, 150L);
	}

	@ParameterizedTest
	@CsvSource({ "PT1M", "PT15M", "PT6H", "P1D", "P7D" })
	void aligningFloorsOntoTheGridAndStaysThere(Duration bucket) {
		Instant aligned = TimeBuckets.alignDown(NOW, bucket);

		assertThat(aligned).isBeforeOrEqualTo(NOW).isAfter(NOW.minus(bucket));
		assertThat(TimeBuckets.alignDown(aligned, bucket)).isEqualTo(aligned);
		assertThat(Duration.between(TimeBuckets.ORIGIN, aligned).toSeconds() % bucket.toSeconds()).isZero();
	}

	@ParameterizedTest
	@CsvSource({ "72, 1000", "72, 5000", "150, 20000" })
	void widthWithinWidensATooLongWindowByWholeWeeks(int maxBuckets, long windowDays) {
		Instant from = NOW.minus(windowDays, ChronoUnit.DAYS);

		Duration bucket = TimeBuckets.widthWithin(from, NOW, maxBuckets);

		assertThat(bucket.toDays() % 7).isZero();
		assertThat(drawn(from, NOW, bucket)).isBetween(1L, (long) maxBuckets);
		assertThat(drawn(from, NOW, bucket.minusDays(7))).isGreaterThan(maxBuckets);
	}

	private static long drawn(Instant from, Instant to, Duration bucket) {
		Instant aligned = TimeBuckets.alignDown(from, bucket);
		return Math.ceilDiv(to.getEpochSecond() - aligned.getEpochSecond(), bucket.toSeconds());
	}

	private static long bucketsDrawn(Instant from, Instant to) {
		Duration bucket = TimeBuckets.width(from, to);
		Instant aligned = TimeBuckets.alignDown(from, bucket);
		return Math.ceilDiv(to.getEpochSecond() - aligned.getEpochSecond(), bucket.toSeconds());
	}

	@Test
	void aHistoryLongerThanTheLadderGetsMoreBucketsRatherThanACoarserOne() {
		Instant from = NOW.minus(4 * 365, ChronoUnit.DAYS);

		Duration bucket = TimeBuckets.width(from, NOW);

		assertThat(bucket).isEqualTo(Duration.ofDays(7));
		assertThat(Duration.between(from, NOW).dividedBy(bucket)).isGreaterThan(150);
	}

	@Test
	void anEmptyWindowResolvesToTheFinestRung() {
		assertThat(TimeBuckets.width(NOW, NOW)).isEqualTo(Duration.ofMinutes(1));
		assertThat(TimeBuckets.width(NOW, NOW.minusSeconds(60))).isEqualTo(Duration.ofMinutes(1));
	}

}
