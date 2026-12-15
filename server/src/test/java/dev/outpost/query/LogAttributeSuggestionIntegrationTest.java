package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.util.UriComponentsBuilder;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class LogAttributeSuggestionIntegrationTest {

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	final HttpTestClient rest = new HttpTestClient();

	String sessionCookie;

	long shop;

	long billing;

	@BeforeAll
	void ingestIntoTwoProjects() {
		sessionCookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
		shop = project("shop");
		billing = project("billing");
		Instant now = Instant.now();
		ingest(shop, record(now, "checkout", "error", """
				"logger.name":{"value":"Checkout","type":"string"},"user.id":{"value":42,"type":"integer"},\
				"sentry.sdk.name":{"value":"sentry.java","type":"string"},\
				"sentry.environment":{"value":"production","type":"string"},\
				"ctx":{"value":{"a":1},"type":"object"},"a=b":{"value":"x","type":"string"}"""),
				record(now, "cart", "info", """
						"logger.name":{"value":"Cart","type":"string"},"user.id":{"value":"42","type":"string"}"""),
				record(now, "cart again", "info", """
						"logger.name":{"value":"Cart","type":"string"},"user.id":{"value":7,"type":"integer"}"""),
				record(now, "health", "info", """
						"logger.name":{"value":"Health","type":"string"},"enabled":{"value":true,"type":"boolean"}"""),
				record(now.minus(Duration.ofDays(3)), "long ago", "info", """
						"retired.flag":{"value":"yes","type":"string"}"""));
		ingest(billing, record(now, "invoice", "info", """
				"invoice.id":{"value":"inv-1","type":"string"},"enabled":{"value":false,"type":"boolean"}"""),
				record(now, "invoice again", "info", """
						"invoice.id":{"value":"inv-2","type":"string"},"enabled":{"value":"false","type":"string"}"""),
				record(now, "invoice third", "info", """
						"invoice.id":{"value":"inv-3","type":"string"}"""));
	}

	@Test
	void keysAreTheProjectsOwnByCountThenTheSdksLeavingOutWhatCannotBeFiltered() {
		assertThat(keys(List.of(shop), Instant.now().minus(Duration.ofHours(1)))).containsExactly(
				Map.entry("logger.name", 4), Map.entry("user.id", 3), Map.entry("enabled", 1),
				Map.entry("sentry.sdk.name", 1));
	}

	@Test
	void aKeyLastSeenBeforeTheRangeStartsIsNotSuggested() {
		assertThat(keys(List.of(shop), Instant.now().minus(Duration.ofHours(1))))
			.extracting(Map.Entry::getKey)
			.doesNotContain("retired.flag");
		assertThat(keys(List.of(shop), Instant.now().minus(Duration.ofDays(4)))).contains(Map.entry("retired.flag", 1));
	}

	@Test
	void theKeysOfSeveralProjectsAreCombined() {
		assertThat(keys(List.of(shop, billing), Instant.now().minus(Duration.ofHours(1)))).containsExactly(
				Map.entry("logger.name", 4), Map.entry("enabled", 3), Map.entry("invoice.id", 3),
				Map.entry("user.id", 3), Map.entry("sentry.sdk.name", 1));
	}

	@Test
	void aLateRecordCountsButDoesNotMoveLastSeenBack() {
		long late = project("late");
		Instant now = Instant.now();
		ingest(late, record(now, "fresh", "info", """
				"job.id":{"value":"j-1","type":"string"}"""));
		ingest(late, record(now.minus(Duration.ofDays(5)), "late", "info", """
				"job.id":{"value":"j-2","type":"string"}"""));

		assertThat(keys(List.of(late), now.minus(Duration.ofHours(1)))).containsExactly(Map.entry("job.id", 2));
	}

	@Test
	void valuesAreRankedByHowManySampledRecordsHoldThemReadAsText() {
		assertThat(values(UriComponentsBuilder.newInstance().queryParam("key", "logger.name")))
			.containsExactly(Map.entry("Cart", 2), Map.entry("Checkout", 1), Map.entry("Health", 1));
		assertThat(values(UriComponentsBuilder.newInstance().queryParam("key", "user.id")))
			.containsExactly(Map.entry("42", 2), Map.entry("7", 1));
	}

	@Test
	void onlyScalarValuesAreSuggested() {
		assertThat(values(UriComponentsBuilder.newInstance().queryParam("key", "ctx"))).isEmpty();
	}

	@Test
	void valuesFollowThePagesFiltersExceptThoseOnTheKeyBeingEdited() {
		assertThat(values(UriComponentsBuilder.newInstance().queryParam("key", "logger.name").queryParam("level",
				"error"))).containsExactly(Map.entry("Checkout", 1));
		assertThat(values(UriComponentsBuilder.newInstance()
			.queryParam("key", "logger.name")
			.queryParam("attr", "logger.name=Cart")
			.queryParam("attr_not", "logger.name=Health")))
			.containsExactly(Map.entry("Cart", 2), Map.entry("Checkout", 1), Map.entry("Health", 1));
		assertThat(values(UriComponentsBuilder.newInstance()
			.queryParam("key", "logger.name")
			.queryParam("attr_not", "user.id=42"))).containsExactly(Map.entry("Cart", 1), Map.entry("Health", 1));
		assertThat(values(UriComponentsBuilder.newInstance().queryParam("key", "logger.name").queryParam("query",
				"health"))).containsExactly(Map.entry("Health", 1));
	}

	@Test
	void onlyTheFiftyMostCommonValuesAreSuggestedAndTheToolSaysSo() {
		long busy = projectWithDistinctValues("busy", LogAttributeSuggestions.MAX_VALUES + 1);

		List<Map<String, Object>> values = cast(get(UriComponentsBuilder
			.fromUriString(url("/api/internal/logs/attribute-values"))
			.queryParam("key", "request.id")
			.queryParam("project", busy)).get("values"));

		assertThat(values).hasSize(LogAttributeSuggestions.MAX_VALUES);
		assertThat(values.getFirst()).containsEntry("value", "r-01").containsEntry("count", 2);
		assertThat(caveats(tool(busy, "request.id"))).anySatisfy(caveat -> assertThat(caveat)
			.contains("More distinct values were found than the " + LogAttributeSuggestions.MAX_VALUES + " returned"));
	}

	@Test
	void fiftyDistinctValuesAreAllReturnedWithoutSayingMoreWereFound() {
		long fifty = projectWithDistinctValues("fifty", LogAttributeSuggestions.MAX_VALUES);

		Map<String, Object> result = tool(fifty, "request.id");

		assertThat((List<?>) result.get("values")).hasSize(LogAttributeSuggestions.MAX_VALUES);
		assertThat(caveats(result)).noneSatisfy(caveat -> assertThat(caveat).contains("distinct values were found"));
	}

	@Test
	void aSampleThatReachesItsSizeIsCalledTheNewestRecordsNotTheWholeWindow() {
		long full = project("full");
		jdbc.sql("""
				INSERT INTO log_record (id, project_id, environment, "timestamp", level, body, attributes)
				SELECT gen_random_uuid(), ?, 'prod', now() - make_interval(secs => g), 'info', 'tick',
				       '{"tick.kind": "heartbeat"}'::jsonb
				FROM generate_series(1, ?) g
				""").param(full).param(LogAttributeSuggestions.SAMPLE_SIZE).update();

		Map<String, Object> result = tool(full, "tick.kind");

		assertThat(((Number) result.get("sampled_records")).intValue()).isEqualTo(LogAttributeSuggestions.SAMPLE_SIZE);
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat)
			.contains("the newest " + LogAttributeSuggestions.SAMPLE_SIZE + " Log Records"));
	}

	@Test
	void oneBatchCataloguesEachScalarKeyOnceWithItsCountAndNewestLastSeen() {
		long batched = project("batched");
		Instant now = Instant.now();
		ingest(batched, record(now, "fresh", "info", """
				"job.id":{"value":"j-1","type":"string"},"attempt":{"value":1,"type":"integer"},\
				"ok":{"value":true,"type":"boolean"},"ctx":{"value":{"a":1},"type":"object"}"""),
				record(now.minus(Duration.ofDays(5)), "late", "info", """
						"job.id":{"value":"j-2","type":"string"},"attempt":{"value":2,"type":"integer"}"""));

		assertThat(keys(List.of(batched), now.minus(Duration.ofHours(1)))).containsExactly(Map.entry("attempt", 2),
				Map.entry("job.id", 2), Map.entry("ok", 1));
	}

	private long projectWithDistinctValues(String name, int distinct) {
		long project = project(name);
		Instant now = Instant.now();
		String[] records = new String[distinct + 1];
		for (int i = 0; i < records.length; i++) {
			records[i] = record(now, "request " + i, "info", """
					"request.id":{"value":"r-%02d","type":"string"}""".formatted(Math.max(i, 1)));
		}
		ingest(project, records);
		return project;
	}

	private Map<String, Object> tool(long project, String key) {
		String slug = jdbc.sql("SELECT slug FROM project WHERE id = ?").param(project).query(String.class).single();
		HttpHeaders headers = new HttpHeaders();
		headers.setContentType(MediaType.APPLICATION_JSON);
		headers.setBearerAuth(ApiTokenRows.insert(jdbc, "agent-" + slug, ApiTokenService.SCOPE_TELEMETRY_READ));
		ResponseEntity<Map> response = rest.exchange(url("/api/agent/tools/list_log_attribute_values"), HttpMethod.POST,
				new HttpEntity<>(Map.of("key", key, "project_slugs", List.of(slug)), headers), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return cast(response.getBody());
	}

	private List<String> caveats(Map<String, Object> result) {
		return cast(result.get("caveats"));
	}

	@Test
	void theResponseSaysHowManyRecordsWereSampled() {
		Map<String, Object> body = get(valuesUri(UriComponentsBuilder.newInstance().queryParam("key", "ctx")));

		assertThat(body.get("sampled_records")).isEqualTo(4);
	}

	private List<Map.Entry<String, Integer>> values(UriComponentsBuilder query) {
		List<Map<String, Object>> values = cast(get(valuesUri(query)).get("values"));
		return values.stream()
			.map(value -> Map.entry((String) value.get("value"), ((Number) value.get("count")).intValue()))
			.toList();
	}

	private UriComponentsBuilder valuesUri(UriComponentsBuilder query) {
		return UriComponentsBuilder.fromUriString(url("/api/internal/logs/attribute-values"))
			.query(query.build().getQuery())
			.queryParam("project", shop)
			.queryParam("from", Instant.now().minus(Duration.ofHours(1)));
	}

	private List<Map.Entry<String, Integer>> keys(List<Long> projects, Instant from) {
		UriComponentsBuilder uri = UriComponentsBuilder.fromUriString(url("/api/internal/logs/attribute-keys"));
		projects.forEach(project -> uri.queryParam("project", project));
		if (from != null) {
			uri.queryParam("from", from);
		}
		List<Map<String, Object>> keys = cast(get(uri).get("keys"));
		return keys.stream()
			.map(key -> Map.entry((String) key.get("key"), ((Number) key.get("count")).intValue()))
			.toList();
	}

	private long project(String name) {
		String slug = name + "-" + UUID.randomUUID().toString().substring(0, 8);
		long id = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param(slug)
			.param(slug)
			.query(Long.class)
			.single();
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)")
			.param(id)
			.param(UUID.randomUUID().toString().replace("-", ""))
			.update();
		return id;
	}

	private static String record(Instant at, String body, String level, String attributes) {
		return """
				{"timestamp":%s,"level":"%s","body":"%s","attributes":{%s}}""".formatted(at.toEpochMilli() / 1000.0,
				level, body, attributes);
	}

	private void ingest(long project, String... records) {
		String key = jdbc.sql("SELECT public_key FROM project_key WHERE project_id = ?")
			.param(project)
			.query(String.class)
			.single();
		long expected = stored(project) + records.length;
		String payload = "{\"items\":[" + String.join(",", records) + "]}";
		String envelope = "{\"sent_at\":\"" + Instant.now() + "\"}\n" + "{\"type\":\"log\",\"item_count\":"
				+ records.length + ",\"content_type\":\"application/vnd.sentry.items.log+json\",\"length\":"
				+ payload.getBytes(StandardCharsets.UTF_8).length + "}\n" + payload + "\n";
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", "application/x-sentry-envelope");
		ResponseEntity<String> response = rest.exchange(url("/api/" + project + "/envelope/?sentry_key=" + key),
				HttpMethod.POST, new HttpEntity<>(envelope.getBytes(StandardCharsets.UTF_8), headers), String.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);

		Instant deadline = Instant.now().plus(Duration.ofSeconds(10));
		while (stored(project) < expected && Instant.now().isBefore(deadline)) {
			try {
				Thread.sleep(50);
			}
			catch (InterruptedException e) {
				Thread.currentThread().interrupt();
				return;
			}
		}
		assertThat(stored(project)).isEqualTo(expected);
	}

	private long stored(long project) {
		return jdbc.sql("SELECT count(*) FROM log_record WHERE project_id = ?")
			.param(project)
			.query(Long.class)
			.single();
	}

	private Map<String, Object> get(UriComponentsBuilder uri) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<Map> response = rest.exchange(uri.build().encode().toUri(), HttpMethod.GET,
				new HttpEntity<>(headers), Map.class);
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
