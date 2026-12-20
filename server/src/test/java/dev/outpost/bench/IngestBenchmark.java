package dev.outpost.bench;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.ingest.IngestQueue;
import dev.outpost.support.EnvelopeFactory;
import dev.outpost.support.IngestDrain;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.Statement;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import({ TestcontainersConfiguration.class, StoreLatencyProbe.Registries.class })
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@Tag("benchmark")
@Tag("ingest")
class IngestBenchmark {

	private static final int[] ERROR_RATES = { 200, 400, 800, 1600, 3200 };

	private static final int[] LOG_RATES = { 40, 80, 160, 320, 640 };

	private static final int[] TRANSACTION_RATES = { 100, 200, 400, 800, 1600 };

	private static final Duration STEP_DURATION = Duration.ofSeconds(15);

	private static final int BURST_RATE = 3200;

	private static final int BURST_QUEUE_MULTIPLE = 3;

	private static final int LOG_RECORDS_PER_ITEM = 100;

	private static final int SPANS_PER_TRANSACTION = 5;

	private static final int PROJECTS = 4;

	private static final BenchReport REPORT = new BenchReport("Outpost ingest benchmark");

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	DataSource dataSource;

	@Autowired
	IngestQueue queue;

	@Autowired
	MeterRegistry meters;

	final EnvelopeFactory envelopes = new EnvelopeFactory();

	final LoadDriver driver = new LoadDriver();

	final AllocationProbe allocation = new AllocationProbe();

	StoreLatencyProbe storeLatency;

	List<Long> projectIds = new ArrayList<>();

	List<String> keys = new ArrayList<>();

	@BeforeEach
	void seedProjects() throws InterruptedException {
		storeLatency = new StoreLatencyProbe(meters);
		awaitDrain(Duration.ofMinutes(2));
		clearTelemetry();
		jdbc.sql("DELETE FROM project").update();
		projectIds = new ArrayList<>();
		keys = new ArrayList<>();
		for (int i = 0; i < PROJECTS; i++) {
			long id = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
				.param("bench-" + i)
				.param("Bench " + i)
				.query(Long.class)
				.single();
			String key = String.format("%032x", i + 1);
			jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)").param(id).param(key).update();
			projectIds.add(id);
			keys.add(key);
		}
		REPORT.condition("queue_capacity", queue.capacity());
		REPORT.condition("step_seconds", STEP_DURATION.toSeconds());
	}

	@Test
	void errorEnvelopeStepLoad() throws Exception {
		warmUp(() -> envelopes.error("prod"), 0);
		stepLoad("error", "event", ERROR_RATES, () -> envelopes.error("prod"), 0);
	}

	@Test
	void logEnvelopeStepLoad() throws Exception {
		warmUp(() -> envelopes.log("prod", LOG_RECORDS_PER_ITEM), 0);
		stepLoad("log x" + LOG_RECORDS_PER_ITEM, "log_record", LOG_RATES,
				() -> envelopes.log("prod", LOG_RECORDS_PER_ITEM), 0);
	}

	@Test
	void transactionEnvelopeStepLoad() throws Exception {
		warmUp(() -> envelopes.transaction("prod", SPANS_PER_TRANSACTION), 0);
		stepLoad("transaction", "txn", TRANSACTION_RATES, () -> envelopes.transaction("prod", SPANS_PER_TRANSACTION), 0);
	}

	@Test
	void errorBurstThroughDrain() throws Exception {
		measureBurst("explicit length", () -> envelopes.error("prod"));
	}

	@Test
	void newlineDelimitedErrorBurstThroughDrain() throws Exception {
		measureBurst("newline", () -> envelopes.error("prod").replaceFirst(",\"length\":[0-9]+", ""));
	}

	@Test
	void logBurstThroughDrain() throws Exception {
		int clients = 32;
		int perClient = 375;
		List<HttpRequest> requests = new ArrayList<>();
		for (int i = 0; i < clients * perClient; i++) {
			requests.add(post(envelopeUri(0), envelopes.log("prod", LOG_RECORDS_PER_ITEM)));
		}
		for (int run = 0; run <= 3; run++) {
			awaitDrain(Duration.ofMinutes(2));
			jdbc.sql("TRUNCATE log_record, log_attribute_key").update();
			int count = run == 0 ? 38 : perClient;
			AtomicInteger next = new AtomicInteger();
			double seconds = burst(clients, count, () -> requests.get(next.getAndIncrement()));
			long stored = rowCount("log_record");
			assertThat(stored).isEqualTo((long) clients * count * LOG_RECORDS_PER_ITEM);
			assertThat(jdbc.sql("SELECT sum(record_count) FROM log_attribute_key").query(Long.class).single())
				.isEqualTo(stored * 3);
			System.out.printf("log burst %d: %d stored in %.3f s, %.1f rows/s through drain%n",
					run, stored, seconds, stored / seconds);
			if (run > 0) {
				REPORT.condition("log burst " + run + " rows/s through drain", stored / seconds);
			}
		}
	}

	private double burst(int clients, int count, Supplier<HttpRequest> requests) throws Exception {
		try (HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
				var executor = Executors.newVirtualThreadPerTaskExecutor()) {
			List<Future<?>> senders = new ArrayList<>();
			long start = System.nanoTime();
			for (int client = 0; client < clients; client++) {
				senders.add(executor.submit(() -> {
					for (int i = 0; i < count; i++) {
						assertThat(http.send(requests.get(), HttpResponse.BodyHandlers.discarding()).statusCode())
							.isEqualTo(200);
					}
					return null;
				}));
			}
			for (Future<?> sender : senders) {
				sender.get();
			}
			awaitDrain(Duration.ofMinutes(2));
			return (System.nanoTime() - start) / 1e9;
		}
	}

	private void measureBurst(String framing, Supplier<String> envelope) throws Exception {
		int clients = 32;
		Supplier<HttpRequest> requests = request(0, envelope);
		for (int run = 0; run <= 3; run++) {
			drainAndClear();
			int count = run == 0 ? 100 : 1125;
			double seconds = burst(clients, count, requests);
			long stored = rowCount("event");
			assertThat(stored).isEqualTo(clients * count);
			assertThat(jdbc.sql("SELECT sum(event_count) FROM issue").query(Long.class).single()).isEqualTo(stored);
			System.out.printf("%s error burst %d: %d stored in %.3f s, %.1f rows/s through drain%n",
					framing, run, stored, seconds, stored / seconds);
			if (run > 0) {
				REPORT.condition(framing + " burst " + run + " rows/s through drain", stored / seconds);
			}
		}
	}

	@Test
	void singleVersusMultiProjectThroughput() throws Exception {
		int rate = contendedRate();
		warmUp(() -> envelopes.error("prod"), 0);

		drainAndClear();
		REPORT.add(measure("1 project", "event", rate, request(0, () -> envelopes.error("prod"))));

		drainAndClear();
		REPORT.add(measure(PROJECTS + " projects", "event", rate, roundRobinRequest(() -> envelopes.error("prod"))));
	}

	@Test
	void singleVersusMultiProjectLogThroughput() throws Exception {
		int rate = LOG_RATES[LOG_RATES.length - 1];
		Supplier<String> envelope = () -> envelopes.log("prod", LOG_RECORDS_PER_ITEM);
		warmUp(envelope, 0);

		drainAndClear();
		REPORT.add(measure("log x" + LOG_RECORDS_PER_ITEM + ", 1 project", "log_record", rate, request(0, envelope)));

		drainAndClear();
		REPORT.add(measure("log x" + LOG_RECORDS_PER_ITEM + ", " + PROJECTS + " projects", "log_record", rate,
				roundRobinRequest(envelope)));
	}

	@Test
	void burstBeyondQueueCapacity() throws Exception {
		warmUp(() -> envelopes.error("prod"), 0);
		drainAndClear();

		LoadDriver.Step step = burstStep(queue.capacity());
		QueueWaitMark waitBefore = queueWaitMark("error");
		allocation.start();
		storeLatency.start();
		LoadDriver.Result result;
		int readiness;
		long depth;
		try (Connection drainHold = dataSource.getConnection(); Statement statement = drainHold.createStatement()) {
			drainHold.setAutoCommit(false);
			statement.execute("LOCK TABLE issue IN ACCESS EXCLUSIVE MODE");
			result = driver.run(step, request(0, () -> envelopes.error("prod")));
			allocation.finishAcceptPhase();
			readiness = readyz();
			depth = queue.size();
			drainHold.rollback();
		}
		System.out.printf("burst of %d envelopes at %d/s: %d accepted, %d rejected, %d failed, %d shed%n",
				result.offered(), step.ratePerSecond(), result.status(200), result.status(429), result.failures(),
				result.shed());
		result.failureCounts().forEach((cause, count) -> System.out.printf("  %6d × %s%n", count, cause));

		awaitDrain(Duration.ofMinutes(2));
		double waitAverage = queueWaitAverageMillis("error", waitBefore);
		REPORT.add(new BenchReport.Row("burst", step.ratePerSecond() + "/s for " + step.duration().toSeconds() + "s",
				result, Double.NaN, depth, waitAverage, allocation.stop(), storeLatency.stop("error")));

		long serverErrors = result.statusCounts()
			.entrySet()
			.stream()
			.filter(entry -> entry.getKey() >= 500)
			.mapToLong(Map.Entry::getValue)
			.sum();
		assertDriverHealthy(result, "burst");
		assertThat(serverErrors).as("server errors under burst").isZero();
		assertThat(result.status(200) + result.status(429)).isEqualTo(result.offered());
		assertThat(result.status(429)).as("429s: the buffer must shed once full").isPositive();
		assertThat(readiness).as("readiness under a full buffer").isEqualTo(200);
		assertThat(rowCount("event")).as("stored after drain").isEqualTo(result.status(200));
	}

	@AfterAll
	void writeReport() {
		driver.close();
		REPORT.write();
	}

	private void stepLoad(String scenario, String table, int[] rates, Supplier<String> envelope, int projectIndex)
			throws Exception {
		for (int rate : rates) {
			drainAndClear();
			REPORT.add(measure(scenario, table, rate, request(projectIndex, envelope)));
		}
	}

	private BenchReport.Row measure(String scenario, String table, int rate, Supplier<HttpRequest> requests)
			throws InterruptedException {
		long rowsBefore = rowCount(table);
		Instant startedAt = Instant.now();
		QueueWaitMark waitBefore = queueWaitMark(signalOf(table));
		double storeDropsBefore = storeDrops();
		allocation.start();
		storeLatency.start();
		LoadDriver.Result result = driver.run(new LoadDriver.Step(rate, STEP_DURATION), requests);
		allocation.finishAcceptPhase();
		double elapsedSeconds = Duration.between(startedAt, Instant.now()).toMillis() / 1000.0;
		long depth = queue.size();
		double stored = (rowCount(table) - rowsBefore) / elapsedSeconds;
		awaitDrain(Duration.ofMinutes(2));
		double waitAverage = queueWaitAverageMillis(signalOf(table), waitBefore);
		long allocated = allocation.stop();
		StoreLatencyProbe.Window store = storeLatency.stop(signalOf(table));
		System.out.printf(
				"%-14s %5d/s offered → %6d ok, %6d 429, depth %5d, %.0f rows/s, %.0f MB allocated, "
						+ "%d store calls (p99 %.0f ms)%n",
				scenario, rate, result.status(200), result.status(429), depth, stored, allocated / (1024.0 * 1024.0),
				store.calls(), store.p99Millis());
		assertDriverHealthy(result, scenario + " @ " + rate + "/s");
		assertThat(storeDrops() - storeDropsBefore).as("rows dropped by failed store calls during " + scenario)
			.isZero();
		return new BenchReport.Row(scenario, rate + "/s", result, stored, depth, waitAverage, allocated, store);
	}

	private int contendedRate() {
		return ERROR_RATES[ERROR_RATES.length - 1];
	}

	static LoadDriver.Step burstStep(int queueCapacity) {
		long offered = Math.multiplyExact((long) queueCapacity, BURST_QUEUE_MULTIPLE);
		long seconds = Math.ceilDiv(offered, BURST_RATE);
		return new LoadDriver.Step(BURST_RATE, Duration.ofSeconds(seconds));
	}

	private Supplier<HttpRequest> request(int projectIndex, Supplier<String> envelope) {
		URI uri = envelopeUri(projectIndex);
		return () -> post(uri, envelope.get());
	}

	private Supplier<HttpRequest> roundRobinRequest(Supplier<String> envelope) {
		List<URI> uris = new ArrayList<>();
		for (int i = 0; i < PROJECTS; i++) {
			uris.add(envelopeUri(i));
		}
		AtomicInteger next = new AtomicInteger();
		return () -> post(uris.get(Math.floorMod(next.getAndIncrement(), uris.size())), envelope.get());
	}

	private URI envelopeUri(int projectIndex) {
		return URI.create("http://localhost:" + port + "/api/" + projectIds.get(projectIndex) + "/envelope/?sentry_key="
				+ keys.get(projectIndex));
	}

	private static HttpRequest post(URI uri, String envelope) {
		return HttpRequest.newBuilder(uri)
			.timeout(LoadDriver.REQUEST_TIMEOUT)
			.header("Content-Type", "application/x-sentry-envelope")
			.POST(HttpRequest.BodyPublishers.ofByteArray(envelope.getBytes(StandardCharsets.UTF_8)))
			.build();
	}

	private void warmUp(Supplier<String> envelope, int projectIndex) throws InterruptedException {
		LoadDriver.Result result = driver.run(new LoadDriver.Step(50, Duration.ofSeconds(5)),
				request(projectIndex, envelope));
		awaitDrain(Duration.ofSeconds(60));
		assertDriverHealthy(result, "warm-up");
	}

	private void drainAndClear() throws InterruptedException {
		awaitDrain(Duration.ofMinutes(2));
		clearTelemetry();
	}

	private void awaitDrain(Duration timeout) throws InterruptedException {
		IngestDrain.awaitIdle(queue::outstanding, timeout);
	}

	private void clearTelemetry() {
		jdbc.sql("DELETE FROM span").update();
		jdbc.sql("DELETE FROM txn").update();
		jdbc.sql("DELETE FROM log_record").update();
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
	}

	private long rowCount(String table) {
		return jdbc.sql("SELECT count(*) FROM " + table).query(Long.class).single();
	}

	private static String signalOf(String table) {
		return switch (table) {
			case "log_record" -> "log";
			case "txn" -> "transaction";
			default -> "error";
		};
	}

	private QueueWaitMark queueWaitMark(String signal) {
		Timer timer = meters.get("outpost.ingest.queue.wait")
			.tag("signal", signal)
			.timer();
		return new QueueWaitMark(timer.count(), timer.totalTime(TimeUnit.MILLISECONDS));
	}

	private double queueWaitAverageMillis(String signal, QueueWaitMark before) {
		QueueWaitMark after = queueWaitMark(signal);
		long count = after.count() - before.count();
		return count == 0 ? Double.NaN : (after.totalMillis() - before.totalMillis()) / count;
	}

	private double storeDrops() {
		Counter dropped = meters.find("outpost.ingest.dropped").tag("stage", "store").counter();
		return dropped == null ? 0 : dropped.count();
	}

	private static void assertDriverHealthy(LoadDriver.Result result, String scenario) {
		assertThat(result.failures()).as("driver/socket failures during " + scenario).isZero();
		assertThat(result.shed()).as("requests shed by the load driver during " + scenario).isZero();
	}

	private record QueueWaitMark(long count, double totalMillis) {
	}

	private int readyz() throws Exception {
		try (HttpClient http = HttpClient.newHttpClient()) {
			return http
				.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/readyz")).build(),
						HttpResponse.BodyHandlers.discarding())
				.statusCode();
		}
	}

}
