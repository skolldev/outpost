package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.EnvelopeFactory;
import dev.outpost.support.HttpTestClient;
import io.micrometer.core.instrument.MeterRegistry;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password",
				"outpost.ingest.workers=0", "outpost.ingest.queue-capacity=" + IngestBackpressureIntegrationTest.CAPACITY,
				"outpost.ingest.shutdown-timeout=10ms",
				"outpost.ingest.spool-directory=build/test-spool/unworked-queue" })
@Import(TestcontainersConfiguration.class)
@ExtendWith(OutputCaptureExtension.class)
class IngestBackpressureIntegrationTest {

	static final int CAPACITY = 5;

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	IngestQueue queue;

	@Autowired
	IngestWorkers workers;

	@Autowired
	MeterRegistry meters;

	@Autowired
	ClientReportCounters clientReports;

	final HttpTestClient rest = new HttpTestClient();

	final EnvelopeFactory envelopes = new EnvelopeFactory();

	long projectId;

	String publicKey;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES ('bench', 'Bench') RETURNING id")
			.query(Long.class)
			.single();
		publicKey = "0123456789abcdef0123456789abcdef";
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)")
			.param(projectId)
			.param(publicKey)
			.update();
		drainQueue();
	}

	@AfterEach
	void tearDown() {
		drainQueue();
	}

	@Test
	void acceptsUpToCapacityThenRejectsWithSdkBackoffHeaders() {
		List<ResponseEntity<String>> accepted = new ArrayList<>();
		for (int i = 0; i < CAPACITY; i++) {
			accepted.add(post(envelopes.error("prod")));
		}
		assertThat(accepted).allSatisfy(response -> assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK));

		ResponseEntity<String> rejected = post(envelopes.error("prod"));
		assertThat(rejected.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
		assertThat(rejected.getBody()).contains("ingest buffer full");
		assertThat(rejected.getHeaders().getFirst("Retry-After")).isEqualTo("30");
		assertThat(rejected.getHeaders().getFirst("X-Sentry-Rate-Limits")).isEqualTo("30:all:organization");
	}

	@ParameterizedTest
	@CsvSource(delimiter = '|', value = { "logs|log|{\"resourceLogs\":[]}", "traces|span|{\"resourceSpans\":[]}" })
	void aFullQueueRejectsOtlpRequestsWithRetryAfter(String path, String signal, String body) throws IOException {
		for (int i = 0; i < CAPACITY; i++) {
			post(envelopes.error("prod"));
		}
		double rejectedBefore = itemCount(signal, "rejected");
		double otlpRejectedBefore = meters.get("outpost.ingest.otlp.requests").tag("signal", signal)
			.tag("outcome", "rejected").counter().count();
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", "application/json");
		headers.set("Authorization", "Bearer " + publicKey);

		ResponseEntity<String> rejected = rest.exchange(
				"http://localhost:" + port + "/api/" + projectId + "/integration/otlp/v1/" + path, HttpMethod.POST,
				new HttpEntity<>(body.getBytes(StandardCharsets.UTF_8), headers), String.class);

		assertThat(rejected.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
		assertThat(rejected.getHeaders().getFirst("Retry-After")).isEqualTo("30");
		assertThat(rejected.getBody()).contains("ingest buffer full");
		assertThat(itemCount(signal, "rejected") - rejectedBefore).isEqualTo(1);
		assertThat(meters.get("outpost.ingest.otlp.requests").tag("signal", signal).tag("outcome", "rejected")
			.counter().count() - otlpRejectedBefore).isEqualTo(1);
		assertThat(SpoolTestFiles.count(Path.of("build/test-spool/unworked-queue"))).isEqualTo(CAPACITY);
	}

	@Test
	void queueDepthIsObservableWhileTheBufferFills() {
		assertThat(gauge("outpost.ingest.queue.capacity")).isEqualTo(CAPACITY);
		assertThat(gauge("outpost.ingest.queue.depth")).isZero();

		post(envelopes.error("prod"));
		post(envelopes.error("prod"));

		assertThat(queue.size()).isEqualTo(2);
		assertThat(gauge("outpost.ingest.queue.depth")).isEqualTo(2);
	}

	@Test
	void everyEnvelopeOutcomeIsCounted() {
		double acceptedBefore = envelopeCount("accepted");
		double rejectedBefore = envelopeCount("rejected");
		double forbiddenBefore = envelopeCount("forbidden");
		double malformedBefore = envelopeCount("malformed");
		double itemsRejectedBefore = itemCount("error", "rejected");

		for (int i = 0; i < CAPACITY; i++) {
			post(envelopes.error("prod"));
		}
		post(envelopes.error("prod"));
		postRaw(envelopes.error("prod").getBytes(StandardCharsets.UTF_8), "ffffffffffffffffffffffffffffffff");
		postRaw("not json\n{}".getBytes(StandardCharsets.UTF_8), publicKey);

		assertThat(envelopeCount("accepted") - acceptedBefore).isEqualTo(CAPACITY);
		assertThat(envelopeCount("rejected") - rejectedBefore).isEqualTo(1);
		assertThat(envelopeCount("forbidden") - forbiddenBefore).isEqualTo(1);
		assertThat(envelopeCount("malformed") - malformedBefore).isEqualTo(1);
		assertThat(itemCount("error", "rejected") - itemsRejectedBefore).isEqualTo(1);
	}

	@Test
	void shutdownTimeoutLogsTheNumberOfOutstandingItems(CapturedOutput output) throws IOException {
		assertThat(post(envelopes.error("prod")).getStatusCode()).isEqualTo(HttpStatus.OK);

		workers.stop();

		assertThat(output).contains("ingest shutdown timed out, discarding 1 envelope still queued or in flight");
		assertThat(SpoolTestFiles.count(Path.of("build/test-spool/unworked-queue"))).isZero();
	}

	@Test
	void rejectedEnvelopeStillRecordsItsClientReport() {
		for (int i = 0; i < CAPACITY; i++) {
			post(envelopes.error("prod"));
		}
		String key = projectId + ":queue_overflow:error";
		long before = clientReports.snapshot().getOrDefault(key, 0L);
		String report = """
				{}
				{"type":"client_report"}
				{"discarded_events":[{"reason":"queue_overflow","category":"error","quantity":3}]}
				{"type":"event"}
				{"event_id":"0123456789abcdef0123456789abcdef"}
				""";

		ResponseEntity<String> response = post(report);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
		assertThat(clientReports.snapshot().getOrDefault(key, 0L) - before).isEqualTo(3);
	}

	@Test
	void clientReportOnlyEnvelopeDoesNotUseTheQueue() {
		String key = projectId + ":queue_overflow:error";
		long before = clientReports.snapshot().getOrDefault(key, 0L);
		String report = """
				{}
				{"type":"client_report"}
				{"discarded_events":[{"reason":"queue_overflow","category":"error","quantity":3}]}
				""";

		ResponseEntity<String> response = post(report);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(queue.size()).isZero();
		assertThat(clientReports.snapshot().getOrDefault(key, 0L) - before).isEqualTo(3);
	}

	@Test
	void ignoredEnvelopeDoesNotUseTheQueue() {
		String session = """
				{}
				{"type":"session"}
				{}
				""";

		ResponseEntity<String> response = post(session);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(queue.size()).isZero();
	}

	private ResponseEntity<String> post(String envelope) {
		return postRaw(envelope.getBytes(StandardCharsets.UTF_8), publicKey);
	}

	private ResponseEntity<String> postRaw(byte[] body, String key) {
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", "application/x-sentry-envelope");
		return rest.exchange("http://localhost:" + port + "/api/" + projectId + "/envelope/?sentry_key=" + key,
				HttpMethod.POST, new HttpEntity<>(body, headers), String.class);
	}

	private double gauge(String name) {
		return meters.get(name).gauge().value();
	}

	private double envelopeCount(String outcome) {
		return meters.get("outpost.ingest.envelopes").tag("outcome", outcome).counter().count();
	}

	private double itemCount(String signal, String outcome) {
		return meters.get("outpost.ingest.items").tag("signal", signal).tag("outcome", outcome).counter().count();
	}

	private void drainQueue() {
		try {
			List<QueuedEnvelope> batch;
			while (!(batch = queue.nextBatch(CAPACITY, 0)).isEmpty()) {
				queue.release(batch);
			}
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
		}
	}

}
