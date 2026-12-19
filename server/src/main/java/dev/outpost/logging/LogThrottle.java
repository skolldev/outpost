package dev.outpost.logging;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.OptionalLong;
import java.util.function.LongSupplier;

public final class LogThrottle {

	private static final int MAX_KEYS = 1000;

	private final long intervalNanos;

	private final LongSupplier nanoTime;

	private final Map<Object, Window> windows = new LinkedHashMap<>() {
		@Override
		protected boolean removeEldestEntry(Map.Entry<Object, Window> eldest) {
			return size() > MAX_KEYS;
		}
	};

	public LogThrottle(Duration interval) {
		this(interval, System::nanoTime);
	}

	public LogThrottle(Duration interval, LongSupplier nanoTime) {
		this.intervalNanos = interval.toNanos();
		this.nanoTime = nanoTime;
	}

	public synchronized OptionalLong suppressedSinceLastLine(Object key) {
		long now = nanoTime.getAsLong();
		Window window = windows.get(key);
		if (window != null && now - window.openedAt < intervalNanos) {
			window.suppressed++;
			return OptionalLong.empty();
		}
		windows.remove(key);
		windows.put(key, new Window(now));
		return OptionalLong.of(window == null ? 0 : window.suppressed);
	}

	private static final class Window {

		private final long openedAt;

		private long suppressed;

		private Window(long openedAt) {
			this.openedAt = openedAt;
		}
	}
}
