package dev.outpost.uptime;

import java.time.Duration;
import java.util.Map;
import java.util.OptionalLong;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;

final class InFlightChecks {

	static final Duration LONGER_THAN_TWO_TIMED_OUT_PROBES = Duration.ofSeconds(90);

	private static final class Check {

		private final long startedAt;

		private boolean reportedStuck;

		private Check(long startedAt) {
			this.startedAt = startedAt;
		}
	}

	private final Map<Long, Check> checks = new ConcurrentHashMap<>();

	private final LongSupplier nanoTime;

	InFlightChecks(LongSupplier nanoTime) {
		this.nanoTime = nanoTime;
	}

	boolean add(long monitorId) {
		return checks.putIfAbsent(monitorId, new Check(nanoTime.getAsLong())) == null;
	}

	void remove(long monitorId) {
		checks.remove(monitorId);
	}

	void clear() {
		checks.clear();
	}

	int size() {
		return checks.size();
	}

	OptionalLong secondsWhenFirstFoundStuck(long monitorId) {
		Check check = checks.get(monitorId);
		if (check == null || check.reportedStuck) {
			return OptionalLong.empty();
		}
		long running = nanoTime.getAsLong() - check.startedAt;
		if (running < LONGER_THAN_TWO_TIMED_OUT_PROBES.toNanos()) {
			return OptionalLong.empty();
		}
		check.reportedStuck = true;
		return OptionalLong.of(TimeUnit.NANOSECONDS.toSeconds(running));
	}
}
