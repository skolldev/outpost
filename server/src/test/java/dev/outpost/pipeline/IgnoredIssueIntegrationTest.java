package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.UserService;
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
class IgnoredIssueIntegrationTest {

	private static final Instant SEEN = Instant.now().minus(1, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS);

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	EventStore store;

	@Autowired
	UserService users;

	@Autowired
	ObjectMapper mapper;

	final HttpTestClient rest = new HttpTestClient();

	long projectId;
	String sessionCookie;

	@BeforeEach
	void setUp() {
		String suffix = UUID.randomUUID().toString().substring(0, 8);
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param("ignored-" + suffix)
			.param("Ignored " + suffix)
			.query(Long.class)
			.single();
		String email = "member-" + suffix + "@test.local";
		users.create(email, "member-password", "member");
		sessionCookie = TestSessions.login(rest, port, email, "member-password");
	}

	@Test
	void anIgnoredIssueDropsAndCountsEventsUntilItIsUnignored() {
		store.store(List.of(event("noise", "alice", "shop@1.0.0", SEEN)));
		long issueId = issueId("noise");
		Map<String, Object> before = issueRow(issueId);

		ResponseEntity<String> ignoring = patch(issueId, "ignored");
		assertThat(ignoring.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(ignoring.getBody()).contains("\"status\":\"ignored\"", "\"ignored_event_count\":0",
				"\"last_ignored_at\":null");
		Instant dropped = SEEN.plusSeconds(60);
		store.store(List.of(event("noise", "bob", "shop@2.0.0", dropped),
				event("noise", "carol", "shop@2.0.0", dropped.minusSeconds(5))));

		assertThat(eventCount(issueId)).isEqualTo(1);
		assertThat(issueRow(issueId)).isEqualTo(before);
		assertThat(statsRows(issueId)).containsExactlyInAnyOrder("env:prod:1", "release:shop@1.0.0:1");
		Map<String, Object> ignored = getJson("/api/internal/issues/" + issueId);
		assertThat(ignored).containsEntry("status", "ignored")
			.containsEntry("ignored_event_count", 2)
			.containsEntry("last_ignored_at", dropped.toString());
		assertThat(issueCount()).isEqualTo(1);

		assertThat(patch(issueId, "unresolved").getStatusCode()).isEqualTo(HttpStatus.OK);
		store.store(List.of(event("noise", "dave", "shop@1.0.0", SEEN.plusSeconds(120))));

		assertThat(eventCount(issueId)).isEqualTo(2);
		Map<String, Object> reopened = getJson("/api/internal/issues/" + issueId);
		assertThat(reopened).containsEntry("status", "unresolved")
			.containsEntry("event_count", 2)
			.containsEntry("users_affected", 2)
			.containsEntry("ignored_event_count", 2);
	}

	@Test
	void aMixedBatchStoresExactlyTheEventsOfIssuesThatAreNotIgnored() {
		store.store(List.of(event("noise", null, null, SEEN), event("signal", null, null, SEEN)));
		long noise = issueId("noise");
		long signal = issueId("signal");
		patch(noise, "ignored");

		store.store(List.of(event("noise", null, null, SEEN.plusSeconds(1)),
				event("signal", null, null, SEEN.plusSeconds(2)), event("fresh", null, null, SEEN.plusSeconds(3)),
				event("noise", null, null, SEEN.plusSeconds(4))));

		assertThat(eventCount(noise)).isEqualTo(1);
		assertThat(eventCount(signal)).isEqualTo(2);
		assertThat(eventCount(issueId("fresh"))).isEqualTo(1);
		assertThat(jdbc.sql("SELECT ignored_event_count FROM issue WHERE id = ?").param(noise).query(Long.class).single())
			.isEqualTo(2);
		assertThat(jdbc.sql("SELECT ignored_event_count FROM issue WHERE id = ?").param(signal).query(Long.class).single())
			.isZero();
	}

	@Test
	void anIgnoredIssueStaysIgnoredInsteadOfReopening() {
		store.store(List.of(event("noise", null, null, SEEN)));
		long issueId = issueId("noise");
		patch(issueId, "ignored");

		store.store(List.of(event("noise", null, null, SEEN.plusSeconds(1))));

		assertThat(jdbc.sql("SELECT status FROM issue WHERE id = ?").param(issueId).query(String.class).single())
			.isEqualTo("ignored");
	}

	@Test
	void theStatusFilterReturnsIgnoredIssuesAndTheUnresolvedFilterDoesNot() {
		store.store(List.of(event("noise", null, null, SEEN), event("signal", null, null, SEEN)));
		patch(issueId("noise"), "ignored");

		assertThat(titles("&status=ignored")).containsExactly("noise");
		assertThat(titles("&status=unresolved")).containsExactly("signal");
	}

	@Test
	void anIgnoredIssueIsInTheWindowForAsLongAsItKeepsDroppingEvents() {
		Instant windowStart = Instant.now().minus(14, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS);
		Instant beforeWindow = windowStart.minus(6, ChronoUnit.DAYS);
		store.store(List.of(event("dropping", null, null, beforeWindow), event("quiet", null, null, beforeWindow),
				event("unignored", null, null, beforeWindow), event("signal", null, null, SEEN)));
		patch(issueId("dropping"), "ignored");
		patch(issueId("quiet"), "ignored");
		patch(issueId("unignored"), "ignored");
		store.store(List.of(event("dropping", null, null, SEEN),
				event("quiet", null, null, beforeWindow.plusSeconds(60)), event("unignored", null, null, SEEN)));
		patch(issueId("unignored"), "unresolved");

		String window = "&from=" + windowStart;

		assertThat(titles("&status=ignored" + window)).containsExactly("dropping");
		assertThat(titles(window)).containsExactly("signal", "dropping");
		assertThat(titles("&status=unresolved" + window)).containsExactly("signal");
	}

	@Test
	void rejectsAnUnknownStatus() {
		store.store(List.of(event("noise", null, null, SEEN)));

		ResponseEntity<String> response = patch(issueId("noise"), "snoozed");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(response.getBody()).contains("ignored");
	}

	private ProcessedEvent event(String fingerprint, String userIdent, String release, Instant timestamp) {
		return new ProcessedEvent(UUID.randomUUID(), projectId, "prod", release, timestamp, null, "error", "boom",
				"RuntimeException", fingerprint, "app.main", fingerprint, userIdent, mapper.createObjectNode(), null,
				null);
	}

	private long issueId(String fingerprint) {
		return jdbc.sql("SELECT id FROM issue WHERE project_id = ? AND fingerprint = ?")
			.param(projectId)
			.param(fingerprint)
			.query(Long.class)
			.single();
	}

	private long issueCount() {
		return jdbc.sql("SELECT count(*) FROM issue WHERE project_id = ?").param(projectId).query(Long.class).single();
	}

	private long eventCount(long issueId) {
		return jdbc.sql("SELECT count(*) FROM event WHERE issue_id = ?").param(issueId).query(Long.class).single();
	}

	private Map<String, Object> issueRow(long issueId) {
		return jdbc.sql("""
				SELECT title, culprit, level, first_seen, last_seen, event_count, users_affected FROM issue WHERE id = ?
				""").param(issueId).query().singleRow();
	}

	private List<String> statsRows(long issueId) {
		return jdbc.sql("""
				SELECT 'env:' || environment || ':' || event_count FROM issue_env_stats WHERE issue_id = ?
				UNION ALL
				SELECT 'release:' || release || ':' || event_count FROM issue_release_stats WHERE issue_id = ?
				""").param(issueId).param(issueId).query(String.class).list();
	}

	private List<String> titles(String filter) {
		Map<String, Object> body = getJson("/api/internal/issues?project=" + projectId + filter);
		List<Map<String, Object>> rows = cast(body.get("issues"));
		return rows.stream().map(row -> (String) row.get("title")).toList();
	}

	private ResponseEntity<String> patch(long issueId, String status) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		headers.set("Content-Type", "application/json");
		return rest.exchange(url("/api/internal/issues/" + issueId), HttpMethod.PATCH,
				new HttpEntity<>("{\"status\":\"" + status + "\"}", headers), String.class);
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
