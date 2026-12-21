package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;

import com.google.protobuf.CodedInputStream;
import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.EnvelopeFactory;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import io.micrometer.core.instrument.MeterRegistry;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.zip.GZIPOutputStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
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

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class OtlpLogIngestIntegrationTest {

	private static final String PROTOBUF = "application/x-protobuf";
	private static final String PYTHON_SDK_FIXTURE = "/otlp/python-sdk-1.45.3-logs.binpb";
	private static final String COLLECTOR_FIXTURE = "/otlp/collector-contrib-0.140.1-otlphttp-logs.binpb.gz";
	private static final int ROW_BUDGET = 5000;

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	MeterRegistry meters;

	@Autowired
	IngestMetrics metrics;

	final HttpTestClient rest = new HttpTestClient();

	long projectId;
	String publicKey;
	String sessionCookie;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM log_record").update();
		jdbc.sql("DELETE FROM project").update();
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES ('otel', 'OTel') RETURNING id")
			.query(Long.class)
			.single();
		publicKey = "fedcba9876543210fedcba9876543210";
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)")
			.param(projectId)
			.param(publicKey)
			.update();
		sessionCookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	@Test
	void aRealSdkExportDeliversItsLogRecords() {
		ResponseEntity<byte[]> response = post(fixture(PYTHON_SDK_FIXTURE), PROTOBUF, false);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getHeaders().getContentType()).hasToString(PROTOBUF);
		assertThat(response.getBody()).isNullOrEmpty();
		List<Map<String, Object>> logs = awaitLogs("", 3);
		assertThat(logs).extracting(row -> row.get("body"))
			.containsExactlyInAnyOrder("charging card for order ord-1001", "payment provider slow", "payment declined");
		assertThat(logs).extracting(row -> row.get("level")).containsExactlyInAnyOrder("info", "warn", "error");
		assertThat(getLogs("&level=error")).extracting(row -> row.get("body")).containsExactly("payment declined");
		assertThat(logs).allSatisfy(row -> {
			assertThat(row.get("environment")).isEqualTo("staging");
			assertThat(row.get("release")).isEqualTo("1.4.2");
			Map<String, Object> attributes = cast(row.get("attributes"));
			assertThat(attributes).containsEntry("service.name", "checkout");
		});
		assertThat(jdbc.sql("SELECT name FROM environment WHERE project_id = ?").param(projectId).query(String.class)
			.list()).containsExactly("staging");
		assertThat(jdbc.sql("SELECT version FROM release WHERE project_id = ?").param(projectId).query(String.class)
			.list()).containsExactly("1.4.2");
	}

	@Test
	void aCollectorOtlphttpExportIsAccepted() {
		byte[] gzipped = fixture(COLLECTOR_FIXTURE);

		ResponseEntity<byte[]> response = post(gzipped, PROTOBUF, true);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		List<Map<String, Object>> logs = awaitLogs("", 3);
		assertThat(logs).hasSize(3).allSatisfy(row -> {
			assertThat(row.get("environment")).isEqualTo("qa");
			Map<String, Object> attributes = cast(row.get("attributes"));
			assertThat(attributes).containsEntry("service.name", "inventory");
		});
	}

	@ParameterizedTest
	@CsvSource({ "application/x-protobuf, false", "application/x-protobuf, true", "application/json, false",
			"application/json, true", "application/json; charset=utf-8, false" })
	void bothEncodingsAreAcceptedWithAndWithoutGzip(String contentType, boolean gzip) {
		String body = "encoded as " + contentType + (gzip ? " gzipped" : "");
		byte[] request = contentType.startsWith(PROTOBUF) ? protobufRequest(body) : jsonRequest(body);
		double acceptedBefore = outcome("accepted");

		ResponseEntity<byte[]> response = post(gzip ? gzip(request) : request, contentType, gzip);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		if (contentType.startsWith(PROTOBUF)) {
			assertThat(response.getHeaders().getContentType()).hasToString(PROTOBUF);
			assertThat(response.getBody()).isNullOrEmpty();
		}
		else {
			assertThat(response.getHeaders().getContentType()).hasToString("application/json");
			assertThat(new String(response.getBody(), StandardCharsets.UTF_8)).isEqualTo("{}");
		}
		assertThat(awaitLogs("", 1)).extracting(row -> row.get("body")).containsExactly(body);
		assertThat(outcome("accepted")).isEqualTo(acceptedBefore + 1);
	}

	@ParameterizedTest
	@NullSource
	@ValueSource(strings = { "Bearer 00000000000000000000000000000000", "Bearer", "Basic ZmVkY2Jh",
			"fedcba9876543210fedcba9876543210" })
	void aMissingOrWrongProjectKeyIsForbiddenBeforeTheBodyIsRead(String authorization) throws IOException {
		double malformedBefore = outcome("malformed");
		double forbiddenBefore = outcome("forbidden");
		double envelopesForbiddenBefore = envelopeOutcome("forbidden");
		byte[] brokenGzip = { 0x1f, (byte) 0x8b, 0x08, 0x00 };

		ResponseEntity<byte[]> response = post(brokenGzip, PROTOBUF, true, authorization);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(response.getHeaders().getContentType()).hasToString(PROTOBUF);
		assertThat(statusMessage(response.getBody())).isEqualTo("invalid or inactive project key");
		assertThat(outcome("malformed")).isEqualTo(malformedBefore);
		assertThat(outcome("forbidden")).isEqualTo(forbiddenBefore + 1);
		assertThat(envelopeOutcome("forbidden")).isEqualTo(envelopesForbiddenBefore);
	}

	@Test
	void theBearerSchemeIsCaseInsensitive() {
		ResponseEntity<byte[]> response = post(jsonRequest("lowercase scheme"), "application/json", false,
				"bearer " + publicKey);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(awaitLogs("", 1)).extracting(row -> row.get("body")).containsExactly("lowercase scheme");
	}

	@Test
	void aProjectKeyInTheSentryAuthHeaderIsNotAccepted() {
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", "application/json");
		headers.set("x-sentry-auth", "sentry sentry_key=" + publicKey);

		ResponseEntity<byte[]> response = rest.exchange(url("/api/" + projectId + "/integration/otlp/v1/logs"),
				HttpMethod.POST, new HttpEntity<>(jsonRequest("x"), headers), byte[].class);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
	}

	@Test
	void aJsonRequestGetsItsErrorStatusAsJson() {
		ResponseEntity<byte[]> response = post(jsonRequest("x"), "application/json", false, "Bearer token");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(response.getHeaders().getContentType()).hasToString("application/json");
		assertThat(new String(response.getBody(), StandardCharsets.UTF_8))
			.isEqualTo("{\"message\":\"invalid or inactive project key\"}");
	}

	@ParameterizedTest
	@NullSource
	@ValueSource(strings = { "application/x-sentry-envelope", "text/plain", "application/grpc" })
	void anUnsupportedContentTypeIsABadRequest(String contentType) throws IOException {
		HttpHeaders headers = new HttpHeaders();
		if (contentType != null) {
			headers.set("Content-Type", contentType);
		}
		headers.set("Authorization", "Bearer " + publicKey);
		double malformedBefore = outcome("malformed");

		ResponseEntity<byte[]> response = rest.exchange(url("/api/" + projectId + "/integration/otlp/v1/logs"),
				HttpMethod.POST, new HttpEntity<>(jsonRequest("x"), headers), byte[].class);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(response.getHeaders().getContentType()).hasToString(PROTOBUF);
		assertThat(statusMessage(response.getBody())).startsWith("unsupported content type");
		assertThat(outcome("malformed")).isEqualTo(malformedBefore + 1);
	}

	@Test
	void aBrokenGzipStreamIsABadRequest() {
		byte[] gzip = gzip(jsonRequest("truncated"));
		double malformedBefore = outcome("malformed");

		ResponseEntity<byte[]> response = post(Arrays.copyOf(gzip, gzip.length - 6), "application/json", true);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(new String(response.getBody(), StandardCharsets.UTF_8))
			.isEqualTo("{\"message\":\"invalid gzip body\"}");
		assertThat(outcome("malformed")).isEqualTo(malformedBefore + 1);
	}

	@Test
	void aBodyThatOnlyFailsToDecodeInTheWorkerIsCountedMalformedAndStoresNothing() {
		double malformedBefore = outcome("malformed");
		long droppedBefore = metrics.totals().dropped().get(IngestMetrics.DropStage.PIPELINE);

		ResponseEntity<byte[]> undecodable = post("{\"resourceLogs\":7}".getBytes(StandardCharsets.UTF_8),
				"application/json", false);
		post(jsonRequest("decodable"), "application/json", false);

		assertThat(undecodable.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(awaitLogs("", 1)).extracting(row -> row.get("body")).containsExactly("decodable");
		assertThat(outcome("malformed")).isEqualTo(malformedBefore + 1);
		assertThat(metrics.totals().dropped()).containsEntry(IngestMetrics.DropStage.PIPELINE, droppedBefore + 1);
	}

	@Test
	void attributeFiltersMatchOtlpAttributesOfEveryScalarType() {
		post("""
				{"resourceLogs":[{"scopeLogs":[{"logRecords":[{
				  "body":{"stringValue":"typed attributes"},
				  "attributes":[
				    {"key":"user.id","value":{"stringValue":"u-17"}},
				    {"key":"cart.gift","value":{"boolValue":true}},
				    {"key":"cart.size","value":{"intValue":"3"}},
				    {"key":"cart.total","value":{"doubleValue":59.9}}
				  ]
				}]}]}]}""".getBytes(StandardCharsets.UTF_8), "application/json", false);
		awaitLogs("", 1);

		assertThat(getLogs("&attr=user.id=u-17")).hasSize(1);
		assertThat(getLogs("&attr=cart.gift=true")).hasSize(1);
		assertThat(getLogs("&attr=cart.size=3")).hasSize(1);
		assertThat(getLogs("&attr=cart.total=59.9")).hasSize(1);
		assertThat(getLogs("&attr=cart.size=4")).isEmpty();
	}

	@Test
	void anOtlpLogRecordAppearsInItsTraceNextToSentryTelemetry() {
		String traceId = UUID.randomUUID().toString().replace("-", "");
		Instant now = Instant.now();
		postEnvelope(EnvelopeFactory.streamedSpanEnvelope(traceId, 1, EnvelopeFactory.streamedSpan(traceId,
				"00f067aa0ba902b7", null, "00f067aa0ba902b7", "GET /cart", "http.server", true, now.minusMillis(50),
				now, "production")));
		post(("""
				{"resourceLogs":[{"scopeLogs":[{"logRecords":[{
				  "body":{"stringValue":"cart loaded"},
				  "traceId":"%s","spanId":"00f067aa0ba902b7"
				}]}]}]}""").formatted(traceId).getBytes(StandardCharsets.UTF_8), "application/json", false);
		awaitLogs("&trace_id=" + traceId, 1);

		Map<String, Object> trace = awaitTrace(traceId);

		List<Map<String, Object>> logs = cast(trace.get("logs"));
		assertThat(logs).singleElement().satisfies(row -> {
			assertThat(row.get("body")).isEqualTo("cart loaded");
			assertThat(row.get("span_id")).isEqualTo("00f067aa0ba902b7");
		});
		List<Map<String, Object>> transactions = cast(trace.get("transactions"));
		assertThat(transactions).extracting(row -> row.get("name")).containsExactly("GET /cart");
	}

	@Test
	void otlpLogRecordsAppearInTheLiveTail() throws Exception {
		HttpRequest request = HttpRequest.newBuilder()
			.uri(URI.create(url("/api/internal/logs?live=true&project=" + projectId)))
			.header("Cookie", sessionCookie)
			.header("Accept", "text/event-stream")
			.build();
		HttpResponse<InputStream> response = HttpClient.newHttpClient()
			.sendAsync(request, HttpResponse.BodyHandlers.ofInputStream())
			.get(10, TimeUnit.SECONDS);
		assertThat(response.statusCode()).isEqualTo(200);
		CompletableFuture<String> firstData = CompletableFuture.supplyAsync(() -> {
			try (BufferedReader reader = new BufferedReader(
					new InputStreamReader(response.body(), StandardCharsets.UTF_8))) {
				String line;
				while ((line = reader.readLine()) != null) {
					if (line.startsWith("data:")) {
						return line;
					}
				}
				return null;
			}
			catch (IOException e) {
				throw new UncheckedIOException(e);
			}
		});

		post(jsonRequest("tailed over OTLP"), "application/json", false);

		assertThat(firstData.get(15, TimeUnit.SECONDS)).contains("tailed over OTLP");
	}

	@Test
	void aRequestLargerThanTheRowBudgetIsStoredCompletelyInBudgetSizedSlices() {
		int records = ROW_BUDGET * 2 + 1;
		StringBuilder logRecords = new StringBuilder();
		for (int i = 0; i < records; i++) {
			logRecords.append(i == 0 ? "" : ",").append("{\"body\":{\"stringValue\":\"r").append(i).append("\"}}");
		}
		long largestFlushBefore = (long) meters.get("outpost.ingest.flush.rows").summary().max();

		ResponseEntity<byte[]> response = post(gzip(("{\"resourceLogs\":[{\"scopeLogs\":[{\"logRecords\":["
				+ logRecords + "]}]}]}").getBytes(StandardCharsets.UTF_8)), "application/json", true);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);

		Instant deadline = Instant.now().plus(Duration.ofSeconds(20));
		while (storedLogs() < records && Instant.now().isBefore(deadline)) {
			sleep();
		}
		assertThat(storedLogs()).isEqualTo(records);
		assertThat(meters.get("outpost.ingest.flush.rows").summary().max())
			.isLessThanOrEqualTo(Math.max(ROW_BUDGET, largestFlushBefore));
	}

	private long storedLogs() {
		return jdbc.sql("SELECT count(*) FROM log_record WHERE project_id = ?").param(projectId).query(Long.class)
			.single();
	}

	private double outcome(String outcome) {
		return meters.get("outpost.ingest.otlp.requests").tag("signal", "log").tag("outcome", outcome).counter().count();
	}

	private double envelopeOutcome(String outcome) {
		return meters.get("outpost.ingest.envelopes").tag("outcome", outcome).counter().count();
	}

	private static String statusMessage(byte[] status) throws IOException {
		CodedInputStream in = CodedInputStream.newInstance(status);
		String message = null;
		for (int tag = in.readTag(); tag != 0; tag = in.readTag()) {
			if (tag == ((2 << 3) | 2)) {
				message = in.readString();
			}
			else {
				in.skipField(tag);
			}
		}
		return message;
	}

	private Map<String, Object> awaitTrace(String traceId) {
		Instant deadline = Instant.now().plus(Duration.ofSeconds(10));
		Map<String, Object> trace = getJson("/api/internal/traces/" + traceId);
		while (((List<?>) trace.get("transactions")).isEmpty() && Instant.now().isBefore(deadline)) {
			sleep();
			trace = getJson("/api/internal/traces/" + traceId);
		}
		return trace;
	}

	private void postEnvelope(String envelope) {
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", "application/x-sentry-envelope");
		ResponseEntity<String> response = rest.exchange(url("/api/" + projectId + "/envelope/?sentry_key=" + publicKey),
				HttpMethod.POST, new HttpEntity<>(envelope.getBytes(StandardCharsets.UTF_8), headers), String.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
	}

	private static byte[] jsonRequest(String body) {
		return ("{\"resourceLogs\":[{\"scopeLogs\":[{\"logRecords\":[{\"body\":{\"stringValue\":\"" + body
				+ "\"}}]}]}]}").getBytes(StandardCharsets.UTF_8);
	}

	private static byte[] protobufRequest(String body) {
		return ExportLogsServiceRequest.newBuilder()
			.addResourceLogs(ResourceLogs.newBuilder()
				.addScopeLogs(ScopeLogs.newBuilder()
					.addLogRecords(LogRecord.newBuilder().setBody(AnyValue.newBuilder().setStringValue(body)))))
			.build()
			.toByteArray();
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
		return rest.exchange(url("/api/" + projectId + "/integration/otlp/v1/logs"), HttpMethod.POST,
				new HttpEntity<>(body, headers), byte[].class);
	}

	private static byte[] fixture(String name) {
		try (InputStream in = OtlpLogIngestIntegrationTest.class.getResourceAsStream(name)) {
			return in.readAllBytes();
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}

	private List<Map<String, Object>> awaitLogs(String filter, int expected) {
		Instant deadline = Instant.now().plus(Duration.ofSeconds(10));
		while (Instant.now().isBefore(deadline)) {
			List<Map<String, Object>> logs = getLogs(filter);
			if (logs.size() >= expected) {
				return logs;
			}
			try {
				Thread.sleep(100);
			}
			catch (InterruptedException e) {
				Thread.currentThread().interrupt();
			}
		}
		return getLogs(filter);
	}

	private List<Map<String, Object>> getLogs(String filter) {
		Map<String, Object> body = getJson("/api/internal/logs?project=" + projectId + filter);
		return cast(body.get("logs"));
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
