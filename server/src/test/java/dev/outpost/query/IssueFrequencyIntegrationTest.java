package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.pipeline.EventStore;
import dev.outpost.pipeline.ProcessedEvent;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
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
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
		"outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class IssueFrequencyIntegrationTest {

	private static final Instant HOUR = Instant.now().minus(2, ChronoUnit.DAYS).truncatedTo(ChronoUnit.HOURS);

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	EventStore store;

	@Autowired
	ObjectMapper mapper;

	final HttpTestClient rest = new HttpTestClient();

	long projectId;
	String sessionCookie;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES ('freq', 'Frequency') RETURNING id")
			.query(Long.class)
			.single();
		sessionCookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	@Test
	void theIssueNamesTheReleaseOfItsFirstAndLastEvent() {
		store.store(List.of(event("prod", "1.0.0", HOUR.plusSeconds(60)), event("prod", "1.1.0", HOUR.plusSeconds(120)),
				event("prod", "1.2.0", HOUR.plusSeconds(180))));

		Map<String, Object> issue = getJson("/api/internal/issues/" + issueId());

		assertThat(issue).containsEntry("first_release", "1.0.0").containsEntry("last_release", "1.2.0");
	}

	@Test
	void anEdgeEventWithoutAReleaseLeavesThatReleaseUnknown() {
		store.store(List.of(event("prod", null, HOUR), event("prod", "1.1.0", HOUR.plusSeconds(60))));

		Map<String, Object> issue = getJson("/api/internal/issues/" + issueId());

		assertThat(issue).containsEntry("first_release", null).containsEntry("last_release", "1.1.0");
	}

	@Test
	void aReleaseAtTheEdgeWinsOverATiedEventWithoutOne() {
		store.store(List.of(event("prod", null, HOUR), event("prod", "1.0.0", HOUR), event("prod", null, HOUR)));

		Map<String, Object> issue = getJson("/api/internal/issues/" + issueId());

		assertThat(issue).containsEntry("first_release", "1.0.0").containsEntry("last_release", "1.0.0");
	}

	@Test
	void theFirstBucketCountsOnlyEventsInsideTheWindow() {
		store.store(List.of(event("prod", null, HOUR.plusSeconds(30)), event("prod", null, HOUR.plusSeconds(200))));
		Instant from = HOUR.plusSeconds(120);

		Map<String, Object> body = getJson("/api/internal/issues/" + issueId() + "/frequency?from=" + from + "&to="
				+ HOUR.plus(6, ChronoUnit.HOURS));

		assertThat(body).containsEntry("from", from.toString());
		assertThat(firstBucketStart(body)).isEqualTo(HOUR.toString());
		assertThat(counts(body).get(0)).isEqualTo(1L);
	}

	@Test
	void frequencyCountsEveryBucketOfTheWindowIncludingEmptyOnes() {
		store.store(List.of(event("prod", null, HOUR.plusSeconds(60)), event("prod", null, HOUR.plusSeconds(120)),
				event("prod", null, HOUR.plus(3, ChronoUnit.HOURS))));

		Map<String, Object> body = getJson("/api/internal/issues/" + issueId() + "/frequency?from=" + HOUR + "&to="
				+ HOUR.plus(6, ChronoUnit.HOURS));

		assertThat(body).containsEntry("bucket_seconds", 300).containsEntry("from", HOUR.toString());
		assertThat(counts(body)).hasSize(72);
		assertThat(counts(body).get(0)).isEqualTo(2L);
		assertThat(counts(body).get(36)).isEqualTo(1L);
		assertThat(counts(body).stream().mapToLong(Long::longValue).sum()).isEqualTo(3L);
	}

	@Test
	void frequencyScopesToTheRequestedEnvironments() {
		store.store(List.of(event("prod", null, HOUR.plusSeconds(60)), event("staging", null, HOUR.plusSeconds(120))));

		Map<String, Object> body = getJson("/api/internal/issues/" + issueId() + "/frequency?environment=staging&from="
				+ HOUR + "&to=" + HOUR.plus(1, ChronoUnit.HOURS));

		assertThat(counts(body).stream().mapToLong(Long::longValue).sum()).isEqualTo(1L);
	}

	@Test
	void frequencyWithoutAStartReadsFromTheIssuesFirstEvent() {
		store.store(List.of(event("prod", null, HOUR.plusSeconds(90))));

		Map<String, Object> body = getJson("/api/internal/issues/" + issueId() + "/frequency");

		assertThat(Instant.parse((String) body.get("from"))).isBeforeOrEqualTo(HOUR.plusSeconds(90))
			.isAfter(HOUR.minus(1, ChronoUnit.DAYS));
		assertThat(counts(body).stream().mapToLong(Long::longValue).sum()).isEqualTo(1L);
	}

	@Test
	void frequencyOfAnUnknownIssueIsNotFound() {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<String> response = rest.exchange(url("/api/internal/issues/999999999/frequency"),
				HttpMethod.GET, new HttpEntity<>(headers), String.class);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
	}

	private long issueId() {
		return jdbc.sql("SELECT id FROM issue WHERE project_id = ?").param(projectId).query(Long.class).single();
	}

	private String firstBucketStart(Map<String, Object> body) {
		List<Map<String, Object>> buckets = cast(body.get("buckets"));
		return (String) buckets.get(0).get("start");
	}

	private List<Long> counts(Map<String, Object> body) {
		List<Map<String, Object>> buckets = cast(body.get("buckets"));
		return buckets.stream().map(bucket -> ((Number) bucket.get("count")).longValue()).toList();
	}

	private ProcessedEvent event(String environment, String release, Instant timestamp) {
		return new ProcessedEvent(UUID.randomUUID(), projectId, environment, release, timestamp, null, "error", "boom",
				"RuntimeException", "checkout", "app.main", "checkout", null, mapper.createObjectNode(), null, null);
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
