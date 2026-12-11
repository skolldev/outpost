package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.EnvelopeFactory;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import io.micrometer.core.instrument.MeterRegistry;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.zip.GZIPOutputStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.util.UriComponentsBuilder;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class OtlpTraceIngestIntegrationTest {

	private static final String PROTOBUF = "application/x-protobuf";
	private static final String PYTHON_SDK_FIXTURE = "/otlp/python-sdk-1.46.1-traces.binpb";
	private static final String COLLECTOR_FIXTURE = "/otlp/collector-contrib-0.167.0-otlphttp-traces.binpb.gz";
	private static final String SDK_REQUEST_TRACE = "08b489e95ce9cb9484de1ca5d054f61e";
	private static final String SDK_MESSAGE_TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";
	private static final String COLLECTOR_TRACE = "5b8efff798038103d269b633813fc60c";

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	MeterRegistry meters;

	final HttpTestClient rest = new HttpTestClient();

	long projectId;
	String publicKey;
	String sessionCookie;

	@BeforeEach
	void setUp() {
		publicKey = UUID.randomUUID().toString().replace("-", "");
		projectId = project("otel-traces-" + publicKey, publicKey);
		sessionCookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	@Test
	void aRealSdkExportDeliversItsSpansToTracesAndPerformance() {
		ResponseEntity<byte[]> response = post(fixture(PYTHON_SDK_FIXTURE), PROTOBUF, false);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getHeaders().getContentType()).hasToString(PROTOBUF);
		assertThat(response.getBody()).isNullOrEmpty();

		Map<String, Object> request = awaitTrace(SDK_REQUEST_TRACE,
				trace -> rows(trace, "transactions").size() == 1 && rows(trace, "spans").size() == 2);
		Map<String, Object> txn = single(rows(request, "transactions"));
		assertThat(txn).containsEntry("name", "GET /orders/{id}")
			.containsEntry("op", "server")
			.containsEntry("status", "unset")
			.containsEntry("environment", "staging")
			.containsEntry("release", "1.4.2");
		assertThat(rows(request, "spans")).allSatisfy(span -> assertThat(span).containsEntry("txn_id", txn.get("id")));
		Map<String, Object> select = rows(request, "spans").stream()
			.filter(span -> "SELECT orders".equals(span.get("description")))
			.findFirst()
			.orElseThrow();
		assertThat(select).containsEntry("op", "client").containsEntry("status", "error");
		Map<String, Object> data = cast(select.get("data"));
		Map<String, Object> attributes = cast(data.get("data"));
		assertThat(attributes).containsEntry("otel.status_description", "connection reset")
			.containsEntry("db.system.name", "postgresql")
			.containsEntry("service.name", "checkout");
		assertThat((List<?>) data.get("events")).hasSize(1);
		assertThat((List<?>) data.get("links")).hasSize(1);

		Map<String, Object> message = awaitTrace(SDK_MESSAGE_TRACE,
				trace -> rows(trace, "transactions").size() == 1 && rows(trace, "spans").size() == 1);
		assertThat(single(rows(message, "transactions"))).containsEntry("name", "process order-created")
			.containsEntry("op", "consumer")
			.containsEntry("parent_span_id", "00f067aa0ba902b7");

		assertThat(groupAround(txn, "GET /orders/{id}", "server")).containsEntry("count", 1);
		assertThat(jdbc.sql("SELECT name FROM environment WHERE project_id = ?").param(projectId).query(String.class)
			.list()).containsExactly("staging");
	}

	@Test
	void aCollectorOtlphttpExportIsAccepted() {
		ResponseEntity<byte[]> response = post(fixture(COLLECTOR_FIXTURE), PROTOBUF, true);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		Map<String, Object> trace = awaitTrace(COLLECTOR_TRACE,
				t -> rows(t, "transactions").size() == 1 && rows(t, "spans").size() == 1);
		assertThat(single(rows(trace, "transactions"))).containsEntry("name", "POST /reserve")
			.containsEntry("status", "ok")
			.containsEntry("environment", "qa");
		assertThat(single(rows(trace, "spans"))).containsEntry("description", "redis SET");
	}

	@ParameterizedTest
	@CsvSource({ "application/x-protobuf, false", "application/x-protobuf, true", "application/json, false",
			"application/json, true" })
	void bothEncodingsAreAcceptedWithAndWithoutGzip(String contentType, boolean gzip) {
		String traceId = traceId();
		byte[] request = contentType.equals(PROTOBUF) ? protobufRoot(traceId, "encoded root")
				: jsonRoot(traceId, "encoded root", 2);
		double acceptedBefore = outcome("accepted");
		double queuedBefore = queuedSpanItems();

		ResponseEntity<byte[]> response = post(gzip ? gzip(request) : request, contentType, gzip);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		if (contentType.equals(PROTOBUF)) {
			assertThat(response.getBody()).isNullOrEmpty();
		}
		else {
			assertThat(new String(response.getBody(), StandardCharsets.UTF_8)).isEqualTo("{}");
		}
		Map<String, Object> trace = awaitTrace(traceId, t -> !rows(t, "transactions").isEmpty());
		assertThat(single(rows(trace, "transactions"))).containsEntry("name", "encoded root");
		assertThat(outcome("accepted")).isEqualTo(acceptedBefore + 1);
		assertThat(queuedSpanItems()).isEqualTo(queuedBefore + 1);
	}

	@Test
	void aWrongProjectKeyIsForbiddenBeforeTheBodyIsRead() {
		double forbiddenBefore = outcome("forbidden");
		byte[] brokenGzip = { 0x1f, (byte) 0x8b, 0x08, 0x00 };

		ResponseEntity<byte[]> response = post(brokenGzip, PROTOBUF, true, "Bearer 00000000000000000000000000000000");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(outcome("forbidden")).isEqualTo(forbiddenBefore + 1);
	}

	@Test
	void aMissingProjectKeyIsForbidden() {
		ResponseEntity<byte[]> response = post(jsonRoot(traceId(), "x", 2), "application/json", false, null);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(new String(response.getBody(), StandardCharsets.UTF_8))
			.isEqualTo("{\"message\":\"invalid or inactive project key\"}");
	}

	@Test
	void aBodyThatOnlyFailsToDecodeInTheWorkerIsCountedMalformedForSpans() {
		double malformedBefore = outcome("malformed");
		String traceId = traceId();

		post("{\"resourceSpans\":7}".getBytes(StandardCharsets.UTF_8), "application/json", false);
		post(jsonRoot(traceId, "decodable", 2), "application/json", false);

		awaitTrace(traceId, t -> !rows(t, "transactions").isEmpty());
		assertThat(outcome("malformed")).isEqualTo(malformedBefore + 1);
	}

	@Test
	void postingTheSameRequestTwiceStoresEachSpanOnce() {
		byte[] request = fixture(PYTHON_SDK_FIXTURE);

		post(request, PROTOBUF, false);
		awaitTrace(SDK_MESSAGE_TRACE, trace -> rows(trace, "spans").size() == 1);
		post(request, PROTOBUF, false);
		String sentinel = traceId();
		post(jsonRoot(sentinel, "after the retry", 2), "application/json", false);
		awaitTrace(sentinel, trace -> !rows(trace, "transactions").isEmpty());

		assertThat(count("txn")).isEqualTo(3);
		assertThat(count("span")).isEqualTo(3);
	}

	@Test
	void aChildExportedBeforeItsTransactionStillHangsUnderItsParentInTheTrace() {
		String traceId = traceId();
		Instant now = Instant.now();
		post(json("""
				{"traceId":"%s","spanId":"000000000000000b","parentSpanId":"000000000000000a","name":"load cart",
				 "kind":1,"startTimeUnixNano":"%d","endTimeUnixNano":"%d"}""".formatted(traceId, nanos(now.minusMillis(80)),
				nanos(now.minusMillis(20)))), "application/json", false);
		post(jsonRoot(traceId, "GET /cart", 2), "application/json", false);

		Map<String, Object> trace = awaitTrace(traceId,
				t -> !rows(t, "transactions").isEmpty() && !rows(t, "spans").isEmpty());

		Map<String, Object> txn = single(rows(trace, "transactions"));
		assertThat(single(rows(trace, "spans"))).containsEntry("description", "load cart")
			.containsEntry("parent_span_id", txn.get("span_id"))
			.containsEntry("id", single(rows(trace, "spans")).get("txn_id"));
	}

	@Test
	void aTraceAcrossASentryProjectAndAnOtlpProjectIsOneTrace() {
		String sentryKey = UUID.randomUUID().toString().replace("-", "");
		long sentryProject = project("sentry-side-" + sentryKey, sentryKey);
		String traceId = traceId();
		Instant now = Instant.now();
		postEnvelope(sentryProject, sentryKey, EnvelopeFactory.streamedSpanEnvelope(traceId, 1,
				EnvelopeFactory.streamedSpan(traceId, "00000000000000aa", null, "00000000000000aa", "GET /checkout",
						"http.server", true, now.minusMillis(200), now, "production")));
		post(json("""
				{"traceId":"%s","spanId":"00000000000000bb","parentSpanId":"00000000000000aa","name":"POST /charge",
				 "kind":2,"flags":768,"startTimeUnixNano":"%d","endTimeUnixNano":"%d"}"""
			.formatted(traceId, nanos(now.minusMillis(150)), nanos(now.minusMillis(50)))), "application/json", false);

		Map<String, Object> trace = awaitTrace(traceId, t -> allRows(t, "transactions").size() == 2);

		assertThat(allRows(trace, "transactions"))
			.extracting(row -> row.get("name") + "|" + row.get("project_id") + "|" + row.get("parent_span_id"))
			.containsExactlyInAnyOrder("GET /checkout|" + sentryProject + "|null",
					"POST /charge|" + projectId + "|00000000000000aa");
	}

	@Test
	void performanceListsATransactionGroupWithNoOp() {
		for (int i = 0; i < 5; i++) {
			String traceId = traceId();
			post(jsonRoot(traceId, "nightly export", 0), "application/json", false);
			awaitTrace(traceId, t -> !rows(t, "transactions").isEmpty());
		}

		assertThat(groups()).filteredOn(group -> "nightly export".equals(group.get("name")))
			.singleElement()
			.satisfies(group -> assertThat(group.get("op")).isNull());
		assertThat(groupDetail(UriComponentsBuilder.fromUriString(url("/api/internal/transaction-groups/detail"))
			.queryParam("name", "nightly export"))).containsEntry("count", 5);
	}

	private long project(String slug, String key) {
		long id = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param(slug)
			.param(slug)
			.query(Long.class)
			.single();
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)").param(id).param(key).update();
		return id;
	}

	private static String traceId() {
		return UUID.randomUUID().toString().replace("-", "");
	}

	private static long nanos(Instant instant) {
		return instant.getEpochSecond() * 1_000_000_000L + instant.getNano();
	}

	private static byte[] json(String span) {
		return ("{\"resourceSpans\":[{\"scopeSpans\":[{\"spans\":[" + span + "]}]}]}")
			.getBytes(StandardCharsets.UTF_8);
	}

	private static byte[] jsonRoot(String traceId, String name, int kind) {
		Instant now = Instant.now();
		return json("""
				{"traceId":"%s","spanId":"000000000000000a","name":"%s","kind":%d,
				 "startTimeUnixNano":"%d","endTimeUnixNano":"%d"}"""
			.formatted(traceId, name, kind, nanos(now.minusMillis(100)), nanos(now)));
	}

	private static byte[] protobufRoot(String traceId, String name) {
		Instant now = Instant.now();
		return ExportTraceServiceRequest.newBuilder()
			.addResourceSpans(ResourceSpans.newBuilder()
				.addScopeSpans(ScopeSpans.newBuilder()
					.addSpans(Span.newBuilder()
						.setTraceId(com.google.protobuf.ByteString.copyFrom(HexFormat.of().parseHex(traceId)))
						.setSpanId(com.google.protobuf.ByteString.copyFrom(HexFormat.of().parseHex("000000000000000a")))
						.setName(name)
						.setKind(Span.SpanKind.SPAN_KIND_SERVER)
						.setStartTimeUnixNano(nanos(now.minusMillis(100)))
						.setEndTimeUnixNano(nanos(now)))))
			.build()
			.toByteArray();
	}

	private long count(String table) {
		return jdbc.sql("SELECT count(*) FROM " + table + " WHERE project_id = ?").param(projectId).query(Long.class)
			.single();
	}

	private double outcome(String outcome) {
		return meters.get("outpost.ingest.otlp.requests").tag("signal", "span").tag("outcome", outcome).counter()
			.count();
	}

	private double queuedSpanItems() {
		return meters.get("outpost.ingest.items").tag("signal", "span").tag("outcome", "accepted").counter().count();
	}

	private List<Map<String, Object>> groups() {
		return rows(getJson("/api/internal/transaction-groups?project=" + projectId), "groups");
	}

	private Map<String, Object> groupAround(Map<String, Object> txn, String name, String op) {
		Instant start = Instant.parse((String) txn.get("start_ts"));
		return groupDetail(UriComponentsBuilder.fromUriString(url("/api/internal/transaction-groups/detail"))
			.queryParam("name", name)
			.queryParam("op", op)
			.queryParam("from", start.minus(Duration.ofHours(1)))
			.queryParam("to", start.plus(Duration.ofHours(1))));
	}

	private Map<String, Object> groupDetail(UriComponentsBuilder uri) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<Map> response = rest.exchange(uri.queryParam("project", projectId).build().encode().toUri(),
				HttpMethod.GET, new HttpEntity<>(headers), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		Map<String, Object> body = cast(response.getBody());
		return cast(body.get("group"));
	}

	private Map<String, Object> awaitTrace(String traceId, Predicate<Map<String, Object>> done) {
		Instant deadline = Instant.now().plus(Duration.ofSeconds(10));
		Map<String, Object> trace = getTrace(traceId);
		while (!done.test(trace) && Instant.now().isBefore(deadline)) {
			sleep();
			trace = getTrace(traceId);
		}
		assertThat(done.test(trace)).as("trace %s reached the expected shape: %s", traceId, trace).isTrue();
		return trace;
	}

	private Map<String, Object> getTrace(String traceId) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<Map> response = rest.exchange(url("/api/internal/traces/" + traceId), HttpMethod.GET,
				new HttpEntity<>(headers), Map.class);
		if (response.getStatusCode() == HttpStatus.NOT_FOUND) {
			return Map.of("transactions", List.of(), "spans", List.of());
		}
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return cast(response.getBody());
	}

	private List<Map<String, Object>> rows(Map<String, Object> body, String key) {
		return allRows(body, key).stream()
			.filter(row -> !row.containsKey("project_id") || ((Number) row.get("project_id")).longValue() == projectId)
			.toList();
	}

	private List<Map<String, Object>> allRows(Map<String, Object> body, String key) {
		return cast(body.get(key));
	}

	private static <T> T single(List<T> rows) {
		assertThat(rows).hasSize(1);
		return rows.get(0);
	}

	private void postEnvelope(long project, String key, String envelope) {
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", "application/x-sentry-envelope");
		ResponseEntity<String> response = rest.exchange(url("/api/" + project + "/envelope/?sentry_key=" + key),
				HttpMethod.POST, new HttpEntity<>(envelope.getBytes(StandardCharsets.UTF_8), headers), String.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
	}

	private static byte[] gzip(byte[] body) {
		ByteArrayOutputStream out = new ByteArrayOutputStream();
		try (GZIPOutputStream gzip = new GZIPOutputStream(out)) {
			gzip.write(body);
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
		return out.toByteArray();
	}

	private static void sleep() {
		try {
			Thread.sleep(100);
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
		}
	}

	private ResponseEntity<byte[]> post(byte[] body, String contentType, boolean gzip) {
		return post(body, contentType, gzip, "Bearer " + publicKey);
	}

	private ResponseEntity<byte[]> post(byte[] body, String contentType, boolean gzip, String authorization) {
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", contentType);
		if (gzip) {
			headers.set("Content-Encoding", "gzip");
		}
		if (authorization != null) {
			headers.set("Authorization", authorization);
		}
		return rest.exchange(url("/api/" + projectId + "/integration/otlp/v1/traces"), HttpMethod.POST,
				new HttpEntity<>(body, headers), byte[].class);
	}

	private static byte[] fixture(String name) {
		try (InputStream in = OtlpTraceIngestIntegrationTest.class.getResourceAsStream(name)) {
			return in.readAllBytes();
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}

	private Map<String, Object> getJson(String path) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<Map> response = rest.exchange(url(path), HttpMethod.GET, new HttpEntity<>(headers), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return cast(response.getBody());
	}

	@SuppressWarnings("unchecked")
	private <T> T cast(Object value) {
		return (T) value;
	}

	private String url(String path) {
		return "http://localhost:" + port + path;
	}
}
