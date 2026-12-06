package dev.outpost.query;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

final class TimeBuckets {

	private TimeBuckets() {
	}

	private static final List<Duration> RUNGS = List.of(Duration.ofMinutes(1), Duration.ofMinutes(5),
			Duration.ofMinutes(15), Duration.ofHours(1), Duration.ofHours(2), Duration.ofHours(4), Duration.ofHours(6),
			Duration.ofDays(1), Duration.ofDays(7));

	private static final int MAX_BUCKETS = 150;

	static final Instant ORIGIN = Instant.parse("1970-01-05T00:00:00Z");

	static Duration width(Instant from, Instant to) {
		return width(from, to, MAX_BUCKETS);
	}

	static Duration width(Instant from, Instant to, int maxBuckets) {
		for (Duration rung : RUNGS) {
			if (count(from, to, rung) <= maxBuckets) {
				return rung;
			}
		}
		return RUNGS.getLast();
	}

	static Duration widthWithin(Instant from, Instant to, int maxBuckets) {
		Duration width = width(from, to, maxBuckets);
		long multiple = 1;
		while (count(from, to, width.multipliedBy(multiple)) > maxBuckets) {
			multiple++;
		}
		return width.multipliedBy(multiple);
	}

	private static long count(Instant from, Instant to, Duration rung) {
		long width = rung.toSeconds();
		long span = to.getEpochSecond() - alignDown(from, rung).getEpochSecond();
		return Math.max(1, Math.ceilDiv(span, width));
	}

	static Instant alignDown(Instant instant, Duration bucket) {
		long width = bucket.toSeconds();
		long offset = instant.getEpochSecond() - ORIGIN.getEpochSecond();
		return ORIGIN.plusSeconds(Math.floorDiv(offset, width) * width);
	}

	static java.sql.Timestamp originParam() {
		return java.sql.Timestamp.from(ORIGIN);
	}

}
