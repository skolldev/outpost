package dev.outpost.bench;

import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Arrays;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.LongAdder;
import java.util.function.Supplier;
import java.util.concurrent.locks.LockSupport;

public final class LoadDriver implements AutoCloseable {

	private static final int MAX_IN_FLIGHT = 20_000;

	public static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(20);

	public record Step(int ratePerSecond, Duration duration) {
	}

	public record Result(int targetRate, long offered, long responses, double achievedOfferRate,
			Map<Integer, Long> statusCounts, Map<String, Long> failureCounts, long shed, double p50Millis,
			double p95Millis, double p99Millis, double maxMillis) {

		public long status(int code) {
			return statusCounts.getOrDefault(code, 0L);
		}

		public long failures() {
			return failureCounts.values().stream().mapToLong(Long::longValue).sum();
		}

		public long dispatched() {
			return offered - shed;
		}

		public double achievedDispatchRate() {
			return offered == 0 ? 0 : achievedOfferRate * dispatched() / offered;
		}

	}

	private final HttpClient http = HttpClient.newBuilder()
		.version(HttpClient.Version.HTTP_1_1)
		.connectTimeout(Duration.ofSeconds(5))
		.executor(Executors.newVirtualThreadPerTaskExecutor())
		.build();

	public Result run(Step step, Supplier<HttpRequest> requests) throws InterruptedException {
		int offered = Math.toIntExact(step.ratePerSecond() * step.duration().toMillis() / 1000);
		long intervalNanos = TimeUnit.SECONDS.toNanos(1) / step.ratePerSecond();

		long[] latencies = new long[offered];
		AtomicInteger latencyIndex = new AtomicInteger();
		Map<Integer, LongAdder> statuses = new ConcurrentHashMap<>();
		Map<String, LongAdder> failures = new ConcurrentHashMap<>();
		LongAdder shed = new LongAdder();
		Semaphore inFlight = new Semaphore(MAX_IN_FLIGHT);
		CountDownLatch done = new CountDownLatch(offered);

		long startNanos = System.nanoTime();
		for (int i = 0; i < offered; i++) {
			long dueAt = startNanos + i * intervalNanos;
			parkUntil(dueAt);
			if (!inFlight.tryAcquire()) {
				shed.increment();
				done.countDown();
				continue;
			}
			Thread.ofVirtual().start(() -> {
				try {
					HttpResponse<Void> response = http.send(requests.get(), HttpResponse.BodyHandlers.discarding());
					statuses.computeIfAbsent(response.statusCode(), code -> new LongAdder()).increment();
					latencies[latencyIndex.getAndIncrement()] = System.nanoTime() - dueAt;
				}
				catch (Exception e) {
					failures.computeIfAbsent(describe(e), key -> new LongAdder()).increment();
				}
				finally {
					inFlight.release();
					done.countDown();
				}
			});
		}
		long offerNanos = System.nanoTime() - startNanos;
		if (!done.await(2, TimeUnit.MINUTES)) {
			failures.computeIfAbsent("still in flight after 2m", key -> new LongAdder()).add(done.getCount());
		}

		long[] samples = Arrays.copyOf(latencies, latencyIndex.get());
		Arrays.sort(samples);
		Map<Integer, Long> statusCounts = new TreeMap<>();
		statuses.forEach((code, count) -> statusCounts.put(code, count.sum()));
		Map<String, Long> failureCounts = new TreeMap<>();
		failures.forEach((cause, count) -> failureCounts.put(cause, count.sum()));
		return new Result(step.ratePerSecond(), offered, samples.length,
				offered / (offerNanos / (double) TimeUnit.SECONDS.toNanos(1)), statusCounts, failureCounts, shed.sum(),
				percentileMillis(samples, 0.50), percentileMillis(samples, 0.95), percentileMillis(samples, 0.99),
				percentileMillis(samples, 1.0));
	}

	private static String describe(Exception e) {
		Throwable root = e;
		while (root.getCause() != null) {
			root = root.getCause();
		}
		String message = root.getMessage();
		if (message == null) {
			return root.getClass().getSimpleName();
		}
		return root.getClass().getSimpleName() + ": " + message.split("\\R")[0].replaceAll("\\d+", "N");
	}

	private static void parkUntil(long dueAtNanos) {
		long wait = dueAtNanos - System.nanoTime();
		if (wait > 0) {
			LockSupport.parkNanos(wait);
		}
	}

	private static double percentileMillis(long[] sortedNanos, double quantile) {
		if (sortedNanos.length == 0) {
			return Double.NaN;
		}
		int index = (int) Math.ceil(quantile * sortedNanos.length) - 1;
		return sortedNanos[Math.clamp(index, 0, sortedNanos.length - 1)] / 1_000_000.0;
	}

	@Override
	public void close() {
		http.close();
	}

}
