package dev.outpost.support;

import java.time.Duration;
import java.util.function.IntSupplier;

public final class IngestDrain {

	private IngestDrain() {
	}

	public static void awaitIdle(IntSupplier outstanding, Duration timeout) throws InterruptedException {
		long deadline = System.nanoTime() + timeout.toNanos();
		while (true) {
			int remaining = outstanding.getAsInt();
			if (remaining == 0) {
				return;
			}
			long nanosLeft = deadline - System.nanoTime();
			if (nanosLeft <= 0) {
				throw new AssertionError(remaining + (remaining == 1 ? " item" : " items")
						+ " still queued or in flight after " + timeout);
			}
			Thread.sleep(Math.min(200, Math.max(1, Duration.ofNanos(nanosLeft).toMillis())));
		}
	}

}
