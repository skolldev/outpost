package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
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
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class LogAttributeFilterIntegrationTest {

	private static final String PUBLIC_KEY = "0123456789abcdef0123456789abcdef";

	private static final List<String> RECORDS = List.of(record("integer", """
			"amount":{"value":3,"type":"integer"},"enabled":{"value":true,"type":"boolean"},\
			"user.id":{"value":"42","type":"string"},"http.route":{"value":"/health","type":"string"}"""),
			record("double", """
					"amount":{"value":3.0,"type":"double"},"enabled":{"value":"true","type":"string"},\
					"user.id":{"value":42,"type":"integer"},"ctx":{"value":{"a":1},"type":"object"}"""),
			record("string", """
					"amount":{"value":"3","type":"string"},"enabled":{"value":"True","type":"string"},\
					"tags":{"value":["x"],"type":"array"},"nothing":{"value":null,"type":"string"}"""),
			record("other number", """
					"amount":{"value":30,"type":"integer"},"enabled":{"value":false,"type":"boolean"},\
					"user.id":{"value":"042","type":"string"}"""));

	private static final Pattern BODY = Pattern.compile("\"body\":\"([^\"]*)\"");

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	final HttpTestClient rest = new HttpTestClient();

	long projectId;

	String sessionCookie;

	record Case(List<String> attr, List<String> attrNot, List<String> bodies) {

		Case(List<String> attr, List<String> bodies) {
			this(attr, List.of(), bodies);
		}

		static Case none() {
			return new Case(List.of(), List.of(), List.of());
		}

		static Case excluding(List<String> attrNot, List<String> bodies) {
			return new Case(List.of(), attrNot, bodies);
		}

		@Override
		public String toString() {
			return String.join(" & ", Stream
				.concat(attr.stream(), attrNot.stream().map(filter -> filter.replaceFirst("=", " != ")))
				.toList());
		}
	}

	static List<Case> cases() {
		return List.of(new Case(List.of("amount=3"), List.of("integer", "double", "string")),
				new Case(List.of("enabled=true"), List.of("integer", "double")),
				new Case(List.of("user.id=42"), List.of("integer", "double")),
				new Case(List.of("amount=03"), List.of()), new Case(List.of("http.route=/health"), List.of("integer")),
				new Case(List.of("ctx={\"a\":1}"), List.of()), new Case(List.of("ctx={\"a\": 1}"), List.of()),
				new Case(List.of("tags=[\"x\"]"), List.of()), new Case(List.of("nothing=null"), List.of()),
				new Case(List.of("amount=1e200000"), List.of()), new Case(List.of("amount=1e9999999999"), List.of()),
				new Case(List.of("amount=3", "enabled=true"), List.of("integer", "double")),
				new Case(List.of("amount=3", "enabled=true", "user.id=42"), List.of("integer", "double")),
				Case.excluding(List.of("user.id=42"), List.of("string", "other number")),
				Case.excluding(List.of("enabled=true"), List.of("string", "other number")),
				Case.excluding(List.of("amount=3", "amount=30"), List.of()),
				Case.excluding(List.of("ctx={\"a\":1}"), List.of("integer", "double", "string", "other number")),
				new Case(List.of("amount=3"), List.of("user.id=42"), List.of("string")));
	}

	@BeforeAll
	void ingestOnceForTheTestsThatOnlyRead() {
		startWithAnEmptyProject();
		ingest();
	}

	private void startWithAnEmptyProject() {
		jdbc.sql("DELETE FROM log_record").update();
		jdbc.sql("DELETE FROM project").update();
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES ('demo', 'Demo') RETURNING id")
			.query(Long.class)
			.single();
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)")
			.param(projectId)
			.param(PUBLIC_KEY)
			.update();
		sessionCookie = login();
	}

	@ParameterizedTest(name = "{0}")
	@MethodSource("cases")
	void theHistoryQueryMatchesByText(Case filter) {
		assertThat(bodies(filter)).containsExactlyInAnyOrderElementsOf(filter.bodies());
	}

	@Test
	void theTimelineCountsWhatTheListReturns() {
		assertThat(counted(new Case(List.of("amount=3"), List.of()))).isEqualTo(3);
		assertThat(counted(Case.excluding(List.of("user.id=42"), List.of()))).isEqualTo(2);
	}

	private long counted(Case filter) {
		Map<String, Object> timeline = get(
				uri("/api/internal/logs/timeline", filter).queryParam("from", Instant.now().minus(Duration.ofHours(1))));
		List<Map<String, Map<String, Number>>> buckets = cast(timeline.get("buckets"));
		return buckets.stream()
			.flatMap(bucket -> bucket.get("counts").values().stream())
			.mapToLong(Number::longValue)
			.sum();
	}

	@Test
	void theLiveTailMatchesWhatTheHistoryQueryReturns() throws Exception {
		startWithAnEmptyProject();
		List<Case> cases = cases();
		List<List<String>> streamed = cases.stream().map(c -> (List<String>) new CopyOnWriteArrayList<String>()).toList();
		HttpClient client = HttpClient.newHttpClient();
		for (int i = 0; i < cases.size(); i++) {
			tail(client, cases.get(i), streamed.get(i));
		}

		ingest();

		Instant deadline = Instant.now().plus(Duration.ofSeconds(10));
		while (Instant.now().isBefore(deadline) && !allArrived(cases, streamed)) {
			Thread.sleep(50);
		}
		Thread.sleep(500);
		for (int i = 0; i < cases.size(); i++) {
			assertThat(streamed.get(i)).as("streamed under %s", cases.get(i))
				.containsExactlyInAnyOrderElementsOf(bodies(cases.get(i)));
		}
	}

	private static boolean allArrived(List<Case> cases, List<List<String>> streamed) {
		for (int i = 0; i < cases.size(); i++) {
			if (streamed.get(i).size() < cases.get(i).bodies().size()) {
				return false;
			}
		}
		return true;
	}

	private void tail(HttpClient client, Case filter, List<String> into) throws Exception {
		HttpRequest request = HttpRequest.newBuilder()
			.uri(uri("/api/internal/logs", filter).queryParam("live", "true").build().encode().toUri())
			.header("Cookie", sessionCookie)
			.header("Accept", "text/event-stream")
			.build();
		HttpResponse<InputStream> response = client.sendAsync(request, HttpResponse.BodyHandlers.ofInputStream())
			.get(10, TimeUnit.SECONDS);
		assertThat(response.statusCode()).isEqualTo(200);
		CompletableFuture<Void> subscribed = new CompletableFuture<>();
		Thread.ofVirtual().start(() -> {
			try (BufferedReader reader = new BufferedReader(
					new InputStreamReader(response.body(), StandardCharsets.UTF_8))) {
				String line;
				while ((line = reader.readLine()) != null) {
					subscribed.complete(null);
					Matcher body = BODY.matcher(line);
					if (line.startsWith("data:") && body.find()) {
						into.add(body.group(1));
					}
				}
			}
			catch (Exception e) {
				subscribed.completeExceptionally(e);
			}
		});
		subscribed.get(10, TimeUnit.SECONDS);
	}

	private static String record(String body, String attributes) {
		return """
				{"timestamp":%%s,"level":"info","body":"%s","attributes":{%s}}""".formatted(body, attributes);
	}

	private void ingest() {
		double now = System.currentTimeMillis() / 1000.0;
		String payload = "{\"items\":[" + String.join(",", RECORDS.stream().map(r -> r.formatted(now)).toList())
				+ "]}";
		String envelope = "{\"sent_at\":\"" + Instant.now() + "\"}\n"
				+ "{\"type\":\"log\",\"item_count\":" + RECORDS.size()
				+ ",\"content_type\":\"application/vnd.sentry.items.log+json\",\"length\":"
				+ payload.getBytes(StandardCharsets.UTF_8).length + "}\n" + payload + "\n";
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", "application/x-sentry-envelope");
		ResponseEntity<String> response = rest.exchange(
				url("/api/" + projectId + "/envelope/?sentry_key=" + PUBLIC_KEY), HttpMethod.POST,
				new HttpEntity<>(envelope.getBytes(StandardCharsets.UTF_8), headers), String.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);

		Instant deadline = Instant.now().plus(Duration.ofSeconds(10));
		while (bodies(Case.none()).size() < RECORDS.size() && Instant.now().isBefore(deadline)) {
			try {
				Thread.sleep(50);
			}
			catch (InterruptedException e) {
				Thread.currentThread().interrupt();
				return;
			}
		}
		assertThat(bodies(Case.none())).hasSize(RECORDS.size());
	}

	private List<String> bodies(Case filter) {
		List<Map<String, Object>> logs = cast(get(uri("/api/internal/logs", filter)).get("logs"));
		return logs.stream().map(row -> (String) row.get("body")).toList();
	}

	private UriComponentsBuilder uri(String path, Case filter) {
		UriComponentsBuilder uri = UriComponentsBuilder.fromUriString(url(path)).queryParam("project", projectId);
		filter.attr().forEach(attr -> uri.queryParam("attr", attr));
		filter.attrNot().forEach(attrNot -> uri.queryParam("attr_not", attrNot));
		return uri;
	}

	private Map<String, Object> get(UriComponentsBuilder uri) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<Map> response = rest.exchange(uri.build().encode().toUri(), HttpMethod.GET,
				new HttpEntity<>(headers), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return cast(response.getBody());
	}

	private String login() {
		return TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	@SuppressWarnings("unchecked")
	private <T> T cast(Object value) {
		return (T) value;
	}

	private String url(String path) {
		return "http://localhost:" + port + path;
	}
}
