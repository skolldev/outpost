package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.ingest.IngestItem;
import dev.outpost.pipeline.ErrorPipeline;
import dev.outpost.pipeline.EventStore;
import dev.outpost.pipeline.LogStore;
import dev.outpost.pipeline.ProcessedLog;
import dev.outpost.pipeline.ProcessedTransaction;
import dev.outpost.pipeline.TransactionStore;
import dev.outpost.retention.DataRetentionService;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.McpTestClient;
import dev.outpost.support.TestSessions;
import java.net.URI;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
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
import org.springframework.web.util.UriComponentsBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class ReleaseFirstSeenIntegrationTest {

	private static final String RELEASE = "shop@1.0.0";

	private static final Instant NOON = Instant.now().truncatedTo(ChronoUnit.DAYS).minus(2, ChronoUnit.DAYS)
		.plus(12, ChronoUnit.HOURS);

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	@Autowired
	ErrorPipeline errors;

	@Autowired
	EventStore events;

	@Autowired
	TransactionStore transactions;

	@Autowired
	LogStore logs;

	@Autowired
	DataRetentionService retention;

	final HttpTestClient rest = new HttpTestClient();

	long projectId;
	String sessionCookie;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM txn").update();
		jdbc.sql("DELETE FROM log_record").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		jdbc.sql("DELETE FROM api_token").update();
		projectId = newProject("shop");
		sessionCookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	@Test
	void aReleaseIsFirstSeenAtItsEarliestEventInEachEnvironment() {
		storeEvent(RELEASE, "production", NOON);

		assertThat(firstSeen(RELEASE)).containsExactly(Map.entry("production", NOON));
	}

	@Test
	void lateTelemetryMovesFirstSeenBackAndNewerTelemetryLeavesIt() {
		storeEvent(RELEASE, "production", NOON);
		storeEvent(RELEASE, "production", NOON.minusSeconds(240));
		storeEvent(RELEASE, "production", NOON.plusSeconds(3600));

		assertThat(firstSeen(RELEASE)).containsExactly(Map.entry("production", NOON.minusSeconds(240)));
	}

	@Test
	void eachEnvironmentHasItsOwnFirstSeenListedEarliestFirst() {
		storeEvent(RELEASE, "production", NOON);
		storeEvent(RELEASE, "staging", NOON.minus(20, ChronoUnit.HOURS));
		storeEvent("shop@0.9.0", "production", NOON.minus(30, ChronoUnit.HOURS));

		assertThat(firstSeen(RELEASE)).containsExactly(Map.entry("staging", NOON.minus(20, ChronoUnit.HOURS)),
				Map.entry("production", NOON));
	}

	@Test
	void aTransactionOrALogRecordCanBeTheFirstTelemetryOfARelease() {
		storeEvent(RELEASE, "production", NOON);
		storeTransaction(RELEASE, "production", NOON.minusSeconds(600));
		storeLog(RELEASE, "staging", NOON.minusSeconds(900));

		assertThat(firstSeen(RELEASE)).containsExactly(Map.entry("staging", NOON.minusSeconds(900)),
				Map.entry("production", NOON.minusSeconds(600)));
	}

	@Test
	void aReleaseKnownOnlyFromAnUploadHasNoFirstSeen() {
		jdbc.sql("INSERT INTO release (project_id, version) VALUES (?, ?)").param(projectId).param(RELEASE).update();

		assertThat(firstSeen(RELEASE)).isEmpty();
	}

	@Test
	void firstSeenStaysAfterRetentionDeletesTheTelemetryBehindIt() {
		storeEvent(RELEASE, "production", NOON);
		storeTransaction(RELEASE, "production", NOON.plusSeconds(60));
		storeLog(RELEASE, "production", NOON.plusSeconds(60));

		retention.cleanup(Instant.now());

		assertThat(jdbc.sql("SELECT (SELECT count(*) FROM event) + (SELECT count(*) FROM txn) + "
				+ "(SELECT count(*) FROM log_record)").query(Long.class).single()).isZero();
		assertThat(firstSeen(RELEASE)).containsExactly(Map.entry("production", NOON));
	}

	@Test
	void aReleaseWhoseEarliestTelemetryWasGoneBeforeTheUpgradeNeverGetsAFirstSeen() {
		jdbc.sql("INSERT INTO release (project_id, version, first_seen_not_retained) VALUES (?, ?, true)")
			.param(projectId)
			.param(RELEASE)
			.update();

		storeEvent(RELEASE, "production", NOON);
		storeTransaction(RELEASE, "staging", NOON);
		storeLog(RELEASE, "production", NOON.minusSeconds(60));
		storeEvent("shop@1.1.0", "production", NOON);

		assertThat(firstSeen(RELEASE)).isEmpty();
		assertThat(release(RELEASE).get("first_seen_not_retained")).isEqualTo(true);
		assertThat(firstSeen("shop@1.1.0")).containsExactly(Map.entry("production", NOON));
		assertThat(release("shop@1.1.0").get("first_seen_not_retained")).isEqualTo(false);
		String token = ApiTokenRows.insert(jdbc, "agent", ApiTokenService.SCOPE_TELEMETRY_READ);
		JsonNode releases = new McpTestClient(port, mapper).connect(token)
			.callTool(token, "list_projects", Map.of())
			.path("projects")
			.get(0)
			.path("recent_releases");
		assertThat(releases.valueStream().filter(release -> release.path("version").asString().equals(RELEASE)))
			.singleElement()
			.satisfies(release -> {
				assertThat(release.propertyNames()).containsExactly("version", "first_seen_not_retained");
				assertThat(release.path("first_seen_not_retained").asBoolean()).isTrue();
			});
		assertThat(releases.valueStream().filter(release -> release.path("version").asString().equals("shop@1.1.0")))
			.singleElement()
			.satisfies(release -> assertThat(release.propertyNames()).containsExactly("version",
					"first_seen_by_environment"));
	}

	@Test
	void theReleasesListCarriesFirstSeenForEachRelease() {
		storeEvent(RELEASE, "production", NOON);
		storeEvent("shop@1.1.0", "staging", NOON.plusSeconds(60));

		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<List> response = rest.exchange(
				URI.create("http://localhost:" + port + "/api/internal/releases?project=" + projectId), HttpMethod.GET,
				new HttpEntity<>(headers), List.class);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		@SuppressWarnings("unchecked")
		List<Map<String, Object>> rows = response.getBody();
		assertThat(rows).extracting(row -> row.get("version"), row -> row.get("first_seen_by_environment"))
			.containsExactlyInAnyOrder(org.assertj.core.groups.Tuple.tuple(RELEASE, Map.of("production", NOON.toString())),
					org.assertj.core.groups.Tuple.tuple("shop@1.1.0",
							Map.of("staging", NOON.plusSeconds(60).toString())));
	}

	@Test
	void listProjectsGivesEachRecentReleaseItsFirstSeenPerEnvironment() {
		storeEvent(RELEASE, "production", NOON);
		storeLog(RELEASE, "staging", NOON.minus(20, ChronoUnit.HOURS));
		jdbc.sql("INSERT INTO release (project_id, version, created_at) VALUES (?, 'uploaded-only', now() - interval '1 day')")
			.param(projectId)
			.update();
		String token = ApiTokenRows.insert(jdbc, "agent", ApiTokenService.SCOPE_TELEMETRY_READ);
		McpTestClient client = new McpTestClient(port, mapper).connect(token);

		JsonNode releases = client.callTool(token, "list_projects", Map.of()).path("projects").get(0)
			.path("recent_releases");

		assertThat(releases).hasSize(2);
		assertThat(releases.get(0).path("version").asString()).isEqualTo(RELEASE);
		assertThat(releases.get(0).path("first_seen_by_environment").properties())
			.extracting(Map.Entry::getKey, entry -> entry.getValue().asString())
			.containsExactly(org.assertj.core.groups.Tuple.tuple("staging", NOON.minus(20, ChronoUnit.HOURS).toString()),
					org.assertj.core.groups.Tuple.tuple("production", NOON.toString()));
		assertThat(releases.get(1).propertyNames()).containsExactly("version");
		assertThat(releases.get(1).path("version").asString()).isEqualTo("uploaded-only");
	}

	private Map<String, Instant> firstSeen(String version) {
		@SuppressWarnings("unchecked")
		Map<String, String> byEnvironment = (Map<String, String>) release(version).get("first_seen_by_environment");
		assertThat(byEnvironment).isNotNull();
		Map<String, Instant> parsed = new LinkedHashMap<>();
		byEnvironment.forEach((environment, time) -> parsed.put(environment, Instant.parse(time)));
		return parsed;
	}

	@SuppressWarnings("unchecked")
	private Map<String, Object> release(String version) {
		URI uri = UriComponentsBuilder.fromUriString("http://localhost:" + port + "/api/internal/releases/release")
			.queryParam("project", projectId)
			.queryParam("version", "{version}")
			.encode()
			.buildAndExpand(version)
			.toUri();
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<Map> response = rest.exchange(uri, HttpMethod.GET, new HttpEntity<>(headers), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return response.getBody();
	}

	private void storeEvent(String release, String environment, Instant timestamp) {
		String json = """
				{"event_id":"%s","timestamp":"%s","platform":"javascript","level":"error",\
				"environment":"%s","release":"%s",\
				"exception":{"values":[{"type":"Boom","value":"boom","stacktrace":{"frames":[\
				{"filename":"http://localhost:4200/main.js","function":"handleClick","in_app":true,"lineno":13}\
				]}}]}}""".formatted(UUID.randomUUID().toString().replace("-", ""), timestamp, environment, release);
		events.store(List.of(
				errors.process(new IngestItem.ErrorEvent(projectId, Instant.now(), mapper.readTree(json), List.of()))));
	}

	private void storeTransaction(String release, String environment, Instant start) {
		transactions.store(List.of(new ProcessedTransaction(UUID.randomUUID(), projectId, environment, release, "trace",
				"span", null, "GET /", "http", start, start.plusMillis(10), 10.0, "ok", mapper.createObjectNode(),
				List.of())));
	}

	private void storeLog(String release, String environment, Instant timestamp) {
		logs.store(List.of(new ProcessedLog(UUID.randomUUID(), projectId, environment, release, timestamp, null, null,
				"info", null, "hello", mapper.createObjectNode())));
	}

	private long newProject(String slug) {
		return jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param(slug)
			.param(slug)
			.query(Long.class)
			.single();
	}

}
