import dev.outpost.support.EnvelopeFactory;
import java.io.ByteArrayOutputStream;
import java.lang.management.ManagementFactory;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReferenceArray;
import java.util.concurrent.atomic.LongAdder;
import java.util.concurrent.locks.LockSupport;
import java.util.zip.GZIPOutputStream;

public final class LoadGenerator {

	private static final int MAX_IN_FLIGHT = 8_000;
	private static final HexFormat HEX = HexFormat.of();

	private final String target = text("target", "http://localhost:8080");
	private final String[] projects = text("projects", "").split(",");
	private final int fingerprints = number("fingerprints", 50);
	private final boolean length = text("framing", "length").equals("length");
	private final boolean gzip = text("gzip", "false").equals("true");
	private final String size = text("size", "small");
	private final int environments = number("environments", 1);
	private final int releases = number("releases", 1);
	private final int eventsPerEnvelope = number("events", 1);
	private final double duplicates = Double.parseDouble(text("duplicates", "0"));
	private final double poison = Double.parseDouble(text("poison", "0"));
	private final double malformed = Double.parseDouble(text("malformed", "0"));
	private final boolean mixed = text("mixed", "false").equals("true");
	private final double fixedDice = Double.parseDouble(text("dice", "-1"));
	private final String run = Long.toString(System.nanoTime(), 36);
	private final AtomicLong sequence = new AtomicLong();
	private final EnvelopeFactory factory = new EnvelopeFactory(50);
	private final AtomicReferenceArray<byte[]> recent = new AtomicReferenceArray<>(1024);
	private final Map<String, LongAdder> statuses = new ConcurrentHashMap<>();
	private final Map<String, LongAdder> acknowledged = new ConcurrentHashMap<>();
	private final LongAdder bytes = new LongAdder();
	private final Samples total = new Samples(1 << 16);
	private volatile Samples window = new Samples(1 << 12);
	private final AtomicLong worstLag = new AtomicLong();

	private final HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1)
		.connectTimeout(Duration.ofSeconds(10)).executor(Executors.newVirtualThreadPerTaskExecutor()).build();

	private record Body(byte[] bytes, String kind) {
	}

	private static final class Samples {
		private long[] values;
		private int count;

		Samples(int size) {
			values = new long[size];
		}

		synchronized void add(long value) {
			if (count == values.length) {
				values = Arrays.copyOf(values, count * 2);
			}
			values[count++] = value;
		}

		synchronized String json() {
			long[] sorted = Arrays.copyOf(values, count);
			Arrays.sort(sorted);
			return "\"n\":%d,\"p50_ms\":%s,\"p95_ms\":%s,\"p99_ms\":%s,\"max_ms\":%s".formatted(count, at(sorted, .5), at(sorted, .95),
					at(sorted, .99), at(sorted, 1));
		}

		private static String at(long[] sorted, double quantile) {
			return sorted.length == 0 ? "null"
					: "%.3f".formatted(sorted[Math.max(0, (int) Math.ceil(quantile * sorted.length) - 1)] / 1e6);
		}
	}

	public static void main(String[] args) throws Exception {
		LoadGenerator load = new LoadGenerator();
		load.warmUp();
		if (text("mode", "closed").equals("closed")) {
			load.closed(number("clients", 64), number("count", 45_000));
		}
		else {
			load.open(number("rate", 1000), number("seconds", 30));
		}
		System.exit(0);
	}

	private void warmUp() throws Exception {
		HttpRequest health = HttpRequest.newBuilder(URI.create(target + "/healthz")).build();
		Thread[] threads = new Thread[64];
		for (int i = 0; i < threads.length; i++) {
			threads[i] = Thread.ofVirtual().start(() -> {
				for (int n = 0; n < 150; n++) {
					body();
					try {
						http.send(health, HttpResponse.BodyHandlers.discarding());
					}
					catch (Exception e) {
						throw new IllegalStateException(e);
					}
				}
			});
		}
		for (Thread thread : threads) {
			thread.join();
		}
		for (int i = 0; i < recent.length(); i++) {
			recent.set(i, null);
		}
		warmUpCpu = cpuSeconds();
	}

	private double warmUpCpu;

	private static double cpuSeconds() {
		return ((com.sun.management.OperatingSystemMXBean) ManagementFactory.getOperatingSystemMXBean()).getProcessCpuTime() / 1e9;
	}

	private void closed(int clients, int count) throws Exception {
		AtomicInteger next = new AtomicInteger();
		long start = System.nanoTime();
		Thread[] threads = new Thread[clients];
		for (int i = 0; i < clients; i++) {
			threads[i] = Thread.ofVirtual().start(() -> {
				while (next.getAndIncrement() < count) {
					Body body = body();
					send(body, System.nanoTime());
				}
			});
		}
		for (Thread thread : threads) {
			thread.join();
		}
		finish(count, 0, start);
	}

	private void open(int rate, int seconds) throws Exception {
		int offered = Math.multiplyExact(rate, seconds);
		double interval = 1e9 / rate;
		Semaphore inFlight = new Semaphore(MAX_IN_FLIGHT);
		LongAdder shed = new LongAdder();
		long start = System.nanoTime();
		long nextWindow = start + 10_000_000_000L;
		for (int i = 0; i < offered; i++) {
			long due = start + (long) (i * interval);
			long wait = due - System.nanoTime();
			if (wait > 0) {
				LockSupport.parkNanos(wait);
			}
			else {
				worstLag.accumulateAndGet(-wait, Math::max);
			}
			if (System.nanoTime() > nextWindow) {
				Samples done = window;
				window = new Samples(1 << 12);
				System.out.println("{\"window\":" + (nextWindow - start) / 1_000_000_000L + "," + done.json() + "}");
				nextWindow += 10_000_000_000L;
			}
			if (!inFlight.tryAcquire()) {
				shed.increment();
				continue;
			}
			Thread.ofVirtual().start(() -> {
				try {
					send(body(), due);
				}
				finally {
					inFlight.release();
				}
			});
		}
		inFlight.acquire(MAX_IN_FLIGHT);
		finish(offered, shed.sum(), start);
	}

	private void finish(long offered, long shed, long start) {
		double seconds = (System.nanoTime() - start) / 1e9;
		double cpu = cpuSeconds() - warmUpCpu;
		System.out.println("{\"result\":true,\"offered\":%d,\"shed\":%d,\"seconds\":%.3f,\"worst_dispatch_lag_ms\":%.3f,\"body_bytes\":%d,\"cpu_seconds\":%.2f,\"cpus\":%d,\"statuses\":%s,\"acknowledged\":%s,%s}"
			.formatted(offered, shed, seconds, worstLag.get() / 1e6, bytes.sum(), cpu, Runtime.getRuntime().availableProcessors(),
					json(statuses), json(acknowledged), total.json()));
	}

	private static String json(Map<String, LongAdder> counts) {
		StringBuilder out = new StringBuilder("{");
		new TreeMap<>(counts).forEach((key, value) -> out.append(out.length() > 1 ? "," : "").append('"').append(key.replace('"', '\''))
			.append("\":").append(value.sum()));
		return out.append('}').toString();
	}

	private void send(Body body, long due) {
		String[] project = projects[(int) (sequence.get() % projects.length)].split(":");
		HttpRequest.Builder request = HttpRequest
			.newBuilder(URI.create(target + "/api/" + project[0] + "/envelope/?sentry_key=" + project[1]))
			.timeout(Duration.ofSeconds(30)).header("Content-Type", "application/x-sentry-envelope")
			.POST(HttpRequest.BodyPublishers.ofByteArray(body.bytes()));
		if (gzip) {
			request.header("Content-Encoding", "gzip");
		}
		String status;
		try {
			HttpResponse<Void> response = http.send(request.build(), HttpResponse.BodyHandlers.discarding());
			status = String.valueOf(response.statusCode());
			if (response.statusCode() == 429 && response.headers().firstValue("Retry-After").isEmpty()) {
				status = "429 without Retry-After";
			}
		}
		catch (Exception e) {
			Throwable root = e;
			while (root.getCause() != null) {
				root = root.getCause();
			}
			status = root.getClass().getSimpleName() + " " + String.valueOf(root.getMessage()).replaceAll("[0-9]+", "N");
		}
		long latency = System.nanoTime() - due;
		total.add(latency);
		window.add(latency);
		bytes.add(body.bytes().length);
		statuses.computeIfAbsent(status, key -> new LongAdder()).increment();
		if (status.equals("200")) {
			acknowledged.computeIfAbsent(body.kind(), key -> new LongAdder()).increment();
		}
	}

	private Body body() {
		ThreadLocalRandom random = ThreadLocalRandom.current();
		if (malformed > 0 && random.nextDouble() < malformed) {
			return new Body("{}\n{\"type\":\"event\",\"length\":99}\n{}".getBytes(StandardCharsets.UTF_8), "malformed");
		}
		if (duplicates > 0 && random.nextDouble() < duplicates) {
			byte[] earlier = recent.get(random.nextInt(recent.length()));
			if (earlier != null) {
				return new Body(earlier, "duplicate");
			}
		}
		String kind = "error";
		String envelope;
		double dice = fixedDice >= 0 ? fixedDice : mixed ? random.nextDouble() : 0;
		if (dice < 0.4) {
			boolean bad = poison > 0 && random.nextDouble() < poison;
			kind = bad ? "poison" : "error";
			envelope = errors(random, bad);
		}
		else if (dice < 0.6) {
			kind = "log";
			envelope = factory.log("env0", 20);
		}
		else if (dice < 0.9) {
			kind = "transaction";
			envelope = factory.transaction("env0", 5);
		}
		else {
			kind = "span";
			envelope = factory.streamedSpans("env0", 10);
		}
		byte[] wire = gzip ? zipped(envelope) : envelope.getBytes(StandardCharsets.UTF_8);
		if (duplicates > 0) {
			recent.set(random.nextInt(recent.length()), wire);
		}
		return new Body(wire, kind);
	}

	private String errors(ThreadLocalRandom random, boolean bad) {
		StringBuilder out = new StringBuilder("{\"event_id\":\"").append(hex(random)).append("\",\"sent_at\":\"").append(Instant.now()).append("\"}\n");
		for (int i = 0; i < eventsPerEnvelope; i++) {
			String event = error(random, bad);
			out.append("{\"type\":\"event\"");
			if (length) {
				out.append(",\"length\":").append(event.getBytes(StandardCharsets.UTF_8).length);
			}
			out.append("}\n").append(event).append('\n');
		}
		return out.toString();
	}

	private String error(ThreadLocalRandom random, boolean bad) {
		long n = sequence.getAndIncrement();
		int frames = size.equals("small") ? 2 : size.equals("medium") ? 25 : 90;
		int breadcrumbs = size.equals("small") ? 0 : size.equals("medium") ? 15 : 100;
		int context = size.equals("large") ? 10 : 3;
		StringBuilder out = new StringBuilder(size.equals("small") ? 1200 : 20_000);
		out.append("{\"event_id\":\"").append(hex(random)).append("\",\"timestamp\":\"").append(Instant.now())
			.append("\",\"platform\":\"java\",\"level\":\"error\",\"environment\":\"env").append(n % environments)
			.append("\",\"release\":\"bench@1.").append(n / 7 % releases).append(".0\",\"contexts\":{\"trace\":{\"trace_id\":\"")
			.append(hex(random)).append("\",\"span_id\":\"0123456789abcdef\"}},\"user\":{\"ip_address\":\"10.").append((n >> 16) & 255)
			.append('.').append((n >> 8) & 255).append('.').append(n & 255)
			.append("\"},\"exception\":{\"values\":[{\"type\":\"IllegalStateException\",\"value\":\"order has no customer")
			.append(bad ? "\\u0000" : "").append("\",\"module\":\"java.lang\",\"stacktrace\":{\"frames\":[");
		for (int i = 0; i < frames - 1; i++) {
			out.append("{\"module\":\"org.apache.catalina.core.StandardEngineValve\",\"function\":\"invoke\",\"in_app\":false,\"lineno\":").append(74 + i);
			if (frames > 2) {
				out.append(",\"filename\":\"StandardEngineValve.java\",\"context_line\":\"    chain.doFilter(request, response); // ").append(i).append("\",\"pre_context\":[");
				lines(out, context, i);
				out.append("],\"post_context\":[");
				lines(out, context, i + 7);
				out.append(']');
			}
			out.append("},");
		}
		long issue = fingerprints == 0 ? n : n % fingerprints;
		out.append("{\"module\":\"dev.bench.OrderService\",\"function\":\"load").append(fingerprints == 0 ? letters(run.hashCode() & 0xffff) : "")
			.append(letters(issue)).append("\",\"in_app\":true,\"lineno\":88}]}}]}");
		if (breadcrumbs > 0) {
			out.append(",\"tags\":{\"region\":\"eu-west\",\"pod\":\"orders-7f\"},\"request\":{\"url\":\"https://shop.example/api/orders\",\"method\":\"POST\",\"headers\":{\"User-Agent\":\"Mozilla/5.0 (X11; Linux x86_64)\",\"Accept\":\"application/json\"}},\"breadcrumbs\":{\"values\":[");
			for (int i = 0; i < breadcrumbs; i++) {
				out.append(i > 0 ? "," : "").append("{\"timestamp\":\"").append(Instant.now())
					.append("\",\"category\":\"http\",\"type\":\"http\",\"level\":\"info\",\"message\":\"GET /inventory/").append(random.nextInt())
					.append("\",\"data\":{\"status_code\":200,\"duration_ms\":").append(random.nextInt(900)).append("}}");
			}
			out.append("]}");
		}
		return out.append('}').toString();
	}

	private static void lines(StringBuilder out, int count, int seed) {
		for (int i = 0; i < count; i++) {
			out.append(i > 0 ? "," : "").append("\"        var result = repository.findById(order.customerId()).orElseThrow(); // ")
				.append(seed * 31 + i).append('"');
		}
	}

	private static String letters(long n) {
		StringBuilder out = new StringBuilder("X");
		do {
			out.append((char) ('a' + n % 26));
			n /= 26;
		}
		while (n > 0);
		return out.toString();
	}

	private static String hex(ThreadLocalRandom random) {
		byte[] id = new byte[16];
		random.nextBytes(id);
		return HEX.formatHex(id);
	}

	private static byte[] zipped(String body) {
		try {
			ByteArrayOutputStream out = new ByteArrayOutputStream(2048);
			try (GZIPOutputStream zip = new GZIPOutputStream(out)) {
				zip.write(body.getBytes(StandardCharsets.UTF_8));
			}
			return out.toByteArray();
		}
		catch (java.io.IOException e) {
			throw new java.io.UncheckedIOException(e);
		}
	}

	private static String text(String name, String fallback) {
		return System.getProperty(name, fallback);
	}

	private static int number(String name, int fallback) {
		return Integer.getInteger(name, fallback);
	}
}
