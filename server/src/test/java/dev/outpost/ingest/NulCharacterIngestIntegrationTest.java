package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;

import com.google.protobuf.ByteString;
import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.HttpTestClient;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.LogRecord;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.logs.v1.ScopeLogs;
import io.opentelemetry.proto.resource.v1.Resource;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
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
class NulCharacterIngestIntegrationTest {

	private static final String TRACE_ID = "5b8efff798038103d269b633813fc60c";
	private static final String ROOT_SPAN_ID = "b0e6f15b45c36285";
	private static final String CHILD_SPAN_ID = "aaaa000011112222";

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	final HttpTestClient rest = new HttpTestClient();

	long projectId;
	String publicKey;

	@BeforeEach
	void setUp() {
		publicKey = UUID.randomUUID().toString().replace("-", "");
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param("nul-" + publicKey)
			.param("Nul " + publicKey)
			.query(Long.class)
			.single();
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)")
			.param(projectId)
			.param(publicKey)
			.update();
	}

	@Test
	void anEventIsStoredWithItsAttachment() {
		postEnvelope("""
				{}
				{"type":"attachment","filename":"a\\u0000.txt","content_type":"text/\\u0000plain","length":2}
				hi
				{"type":"event"}
				{"level":"er\\u0000ror","message":"a\\u0000b","environment":"pr\\u0000od","release":"shop\\u0000@1",\
				"user":{"id":"u\\u00001"},"tags":{"k\\u0000ey":"val\\u0000ue"}}
				""");

		Map<String, Object> event = awaitRow("""
				SELECT level, message, environment, release, user_ident, data->'tags'->>E'k\\uFFFDey' AS tag,
				       data->'_outpost_attachments'->0->>'filename' AS filename,
				       data->'_outpost_attachments'->0->>'content_type' AS content_type
				FROM event WHERE project_id = ?
				""");
		assertThat(event).containsEntry("level", "er\uFFFDror")
			.containsEntry("message", "a\uFFFDb")
			.containsEntry("environment", "pr\uFFFDod")
			.containsEntry("release", "shop\uFFFD@1")
			.containsEntry("user_ident", "u\uFFFD1")
			.containsEntry("tag", "val\uFFFDue")
			.containsEntry("filename", "a\uFFFD.txt")
			.containsEntry("content_type", "text/\uFFFDplain");
		assertThat(jdbc.sql("SELECT title FROM issue WHERE project_id = ?").param(projectId).query(String.class).single())
			.isEqualTo("a\uFFFDb");
	}

	@Test
	void aSentryLogRecordIsStored() {
		postEnvelope("""
				{}
				{"type":"log"}
				{"items":[{"level":"info","body":"a\\u0000b","attributes":{"k\\u0000ey":{"value":"val\\u0000ue","type":"string"}}}]}
				""");

		assertThatTheLogRecordIsStored();
	}

	@Test
	void anOtlpLogRecordIsStored() {
		LogRecord record = LogRecord.newBuilder()
			.setBody(text("a\0b"))
			.addAttributes(attribute("k\0ey", "val\0ue"))
			.build();
		postOtlp("logs", ExportLogsServiceRequest.newBuilder()
			.addResourceLogs(ResourceLogs.newBuilder().addScopeLogs(ScopeLogs.newBuilder().addLogRecords(record)))
			.build()
			.toByteArray(), "application/x-protobuf");

		assertThatTheLogRecordIsStored();
	}

	@Test
	void anOtlpJsonLogRecordIsStored() {
		postOtlp("logs", """
				{"resourceLogs":[{"scopeLogs":[{"logRecords":[{"body":{"stringValue":"a\\u0000b"},
				"attributes":[{"key":"k\\u0000ey","value":{"stringValue":"val\\u0000ue"}}]}]}]}]}
				""".getBytes(StandardCharsets.UTF_8), "application/json");

		assertThatTheLogRecordIsStored();
	}

	@Test
	void aSentryTransactionIsStoredWithItsSpans() {
		double now = Instant.now().toEpochMilli() / 1000.0;
		postEnvelope("""
				{}
				{"type":"transaction"}
				{"transaction":"a\\u0000b","start_timestamp":%s,"timestamp":%s,"tags":{"k\\u0000ey":"val\\u0000ue"},\
				"contexts":{"trace":{"trace_id":"%s","span_id":"%s"}},\
				"spans":[{"trace_id":"%s","span_id":"%s","description":"c\\u0000d","start_timestamp":%s,"timestamp":%s,\
				"data":{"k\\u0000ey":"val\\u0000ue"}}]}
				""".formatted(now, now, TRACE_ID, ROOT_SPAN_ID, TRACE_ID, CHILD_SPAN_ID, now, now));

		assertThat(awaitRow("SELECT name, data->'tags'->>E'k\\uFFFDey' AS tag FROM txn WHERE project_id = ?"))
			.containsEntry("name", "a\uFFFDb")
			.containsEntry("tag", "val\uFFFDue");
		assertThatTheSpanIsStored();
	}

	@Test
	void streamedSentrySpansAreStored() {
		double now = Instant.now().toEpochMilli() / 1000.0;
		postEnvelope("""
				{}
				{"type":"span"}
				{"version":2,"items":[\
				{"trace_id":"%s","span_id":"%s","name":"a\\u0000b","start_timestamp":%s,"end_timestamp":%s,"is_segment":true},\
				{"trace_id":"%s","span_id":"%s","parent_span_id":"%s","name":"c\\u0000d","start_timestamp":%s,"end_timestamp":%s,\
				"attributes":{"k\\u0000ey":{"value":"val\\u0000ue","type":"string"}}}]}
				""".formatted(TRACE_ID, ROOT_SPAN_ID, now, now, TRACE_ID, CHILD_SPAN_ID, ROOT_SPAN_ID, now, now));

		assertThat(awaitRow("SELECT name FROM txn WHERE project_id = ?")).containsEntry("name", "a\uFFFDb");
		assertThatTheSpanIsStored();
	}

	@Test
	void otlpSpansAreStored() {
		long now = Instant.now().toEpochMilli() * 1_000_000;
		Span root = Span.newBuilder()
			.setTraceId(bytes(TRACE_ID))
			.setSpanId(bytes(ROOT_SPAN_ID))
			.setName("a\0b")
			.setStartTimeUnixNano(now)
			.setEndTimeUnixNano(now)
			.build();
		Span child = Span.newBuilder()
			.setTraceId(bytes(TRACE_ID))
			.setSpanId(bytes(CHILD_SPAN_ID))
			.setParentSpanId(bytes(ROOT_SPAN_ID))
			.setName("c\0d")
			.setStartTimeUnixNano(now)
			.setEndTimeUnixNano(now)
			.addAttributes(attribute("k\0ey", "val\0ue"))
			.build();
		postOtlp("traces", ExportTraceServiceRequest.newBuilder()
			.addResourceSpans(ResourceSpans.newBuilder()
				.setResource(Resource.newBuilder().addAttributes(attribute("service.version", "shop\0@1")))
				.addScopeSpans(ScopeSpans.newBuilder().addSpans(root).addSpans(child)))
			.build()
			.toByteArray(), "application/x-protobuf");

		assertThat(awaitRow("SELECT name, release FROM txn WHERE project_id = ?")).containsEntry("name", "a\uFFFDb")
			.containsEntry("release", "shop\uFFFD@1");
		assertThatTheSpanIsStored();
	}

	private void assertThatTheLogRecordIsStored() {
		assertThat(awaitRow("SELECT body, attributes->>E'k\\uFFFDey' AS attribute FROM log_record WHERE project_id = ?"))
			.containsEntry("body", "a\uFFFDb")
			.containsEntry("attribute", "val\uFFFDue");
	}

	private void assertThatTheSpanIsStored() {
		assertThat(awaitRow("""
				SELECT description, data->'data'->>E'k\\uFFFDey' AS attribute FROM span WHERE project_id = ?
				""")).containsEntry("description", "c\uFFFDd").containsEntry("attribute", "val\uFFFDue");
	}

	private Map<String, Object> awaitRow(String sql) {
		Instant deadline = Instant.now().plus(Duration.ofSeconds(5));
		while (true) {
			List<Map<String, Object>> rows = jdbc.sql(sql).param(projectId).query().listOfRows();
			if (!rows.isEmpty() || Instant.now().isAfter(deadline)) {
				assertThat(rows).hasSize(1);
				return rows.getFirst();
			}
			sleep();
		}
	}

	private void postEnvelope(String envelope) {
		post("/api/" + projectId + "/envelope/?sentry_key=" + publicKey, envelope.getBytes(StandardCharsets.UTF_8),
				"application/x-sentry-envelope");
	}

	private void postOtlp(String signal, byte[] body, String contentType) {
		post("/api/" + projectId + "/integration/otlp/v1/" + signal, body, contentType);
	}

	private void post(String path, byte[] body, String contentType) {
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", contentType);
		headers.setBearerAuth(publicKey);
		ResponseEntity<byte[]> response = rest.exchange("http://localhost:" + port + path, HttpMethod.POST,
				new HttpEntity<>(body, headers), byte[].class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
	}

	private static KeyValue attribute(String key, String value) {
		return KeyValue.newBuilder().setKey(key).setValue(text(value)).build();
	}

	private static AnyValue text(String value) {
		return AnyValue.newBuilder().setStringValue(value).build();
	}

	private static ByteString bytes(String hex) {
		return ByteString.copyFrom(HexFormat.of().parseHex(hex));
	}

	private static void sleep() {
		try {
			Thread.sleep(50);
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			throw new AssertionError(e);
		}
	}

}
