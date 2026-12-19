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
class MutedIssueIntegrationTest {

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
			.param("muted-" + suffix)
			.param("Muted " + suffix)
			.query(Long.class)
			.single();
		String email = "member-" + suffix + "@test.local";
		users.create(email, "member-password", "member");
		sessionCookie = TestSessions.login(rest, port, email, "member-password");
	}

	@Test
	void aMutedIssueKeepsStoringEventsWithoutReopening() {
		store.store(List.of(event("noise", "alice", null, SEEN)));
		long issueId = issueId("noise");

		ResponseEntity<String> muting = patch(issueId, "{\"status\":\"muted\"}");
		assertThat(muting.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(muting.getBody()).contains("\"status\":\"muted\"", "\"drops_new_events\":false");
		store.store(List.of(event("noise", "bob", null, SEEN.plusSeconds(60))));

		assertThat(eventCount(issueId)).isEqualTo(2);
		assertThat(getJson("/api/internal/issues/" + issueId)).containsEntry("status", "muted")
			.containsEntry("event_count", 2)
			.containsEntry("dropped_event_count", 0)
			.containsEntry("last_dropped_at", null);
	}

	@Test
	void anIssueThatDropsNewEventsCountsThemUntilItIsUnmuted() {
		store.store(List.of(event("noise", "alice", "shop@1.0.0", SEEN)));
		long issueId = issueId("noise");
		Map<String, Object> before = issueRow(issueId);

		ResponseEntity<String> dropping = patch(issueId, "{\"status\":\"muted\",\"drops_new_events\":true}");
		assertThat(dropping.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(dropping.getBody()).contains("\"status\":\"muted\"", "\"drops_new_events\":true",
				"\"dropped_event_count\":0", "\"last_dropped_at\":null");
		Instant dropped = SEEN.plusSeconds(60);
		store.store(List.of(event("noise", "bob", "shop@2.0.0", dropped),
				event("noise", "carol", "shop@2.0.0", dropped.minusSeconds(5))));

		assertThat(eventCount(issueId)).isEqualTo(1);
		assertThat(issueRow(issueId)).isEqualTo(before);
		assertThat(statsRows(issueId)).containsExactlyInAnyOrder("env:prod:1", "release:shop@1.0.0:1");
		assertThat(getJson("/api/internal/issues/" + issueId)).containsEntry("status", "muted")
			.containsEntry("drops_new_events", true)
			.containsEntry("dropped_event_count", 2)
			.containsEntry("last_dropped_at", dropped.toString());
		assertThat(issueCount()).isEqualTo(1);

		assertThat(status(issueId, "unresolved").getStatusCode()).isEqualTo(HttpStatus.OK);
		store.store(List.of(event("noise", "dave", "shop@1.0.0", SEEN.plusSeconds(120))));

		assertThat(eventCount(issueId)).isEqualTo(2);
		assertThat(getJson("/api/internal/issues/" + issueId)).containsEntry("status", "unresolved")
			.containsEntry("drops_new_events", false)
			.containsEntry("event_count", 2)
			.containsEntry("users_affected", 2)
			.containsEntry("dropped_event_count", 2);
	}

	@Test
	void mutingADroppingIssueAgainStoresItsEventsOnceMore() {
		store.store(List.of(event("noise", null, null, SEEN)));
		long issueId = issueId("noise");
		patch(issueId, "{\"status\":\"muted\",\"drops_new_events\":true}");

		assertThat(status(issueId, "muted").getBody()).as("status alone leaves the flag as it was")
			.contains("\"drops_new_events\":true");
		assertThat(patch(issueId, "{\"drops_new_events\":false}").getBody()).contains("\"status\":\"muted\"",
				"\"drops_new_events\":false");
		store.store(List.of(event("noise", null, null, SEEN.plusSeconds(1))));

		assertThat(eventCount(issueId)).isEqualTo(2);
	}

	@Test
	void dropsNewEventsAloneChangesOnlyTheFlagOfAMutedIssue() {
		store.store(List.of(event("noise", null, null, SEEN)));
		long issueId = issueId("noise");
		status(issueId, "muted");

		ResponseEntity<String> response = patch(issueId, "{\"drops_new_events\":true}");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getBody()).contains("\"status\":\"muted\"", "\"drops_new_events\":true");
	}

	@Test
	void dropsNewEventsIsRefusedForAnIssueThatIsNotMuted() {
		store.store(List.of(event("noise", null, null, SEEN)));
		long issueId = issueId("noise");

		ResponseEntity<String> alone = patch(issueId, "{\"drops_new_events\":true}");
		ResponseEntity<String> resolving = patch(issueId, "{\"status\":\"resolved\",\"drops_new_events\":true}");

		assertThat(alone.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(alone.getBody()).contains("only to a muted Issue");
		assertThat(resolving.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(jdbc.sql("SELECT status FROM issue WHERE id = ?").param(issueId).query(String.class).single())
			.isEqualTo("unresolved");
	}

	@Test
	void leavingMutedClearsDropsNewEvents() {
		store.store(List.of(event("noise", null, null, SEEN)));
		long issueId = issueId("noise");
		patch(issueId, "{\"status\":\"muted\",\"drops_new_events\":true}");

		assertThat(status(issueId, "resolved").getBody()).contains("\"status\":\"resolved\"",
				"\"drops_new_events\":false");
	}

	@Test
	void aMixedBatchStoresExactlyTheEventsOfIssuesThatDoNotDropThem() {
		store.store(List.of(event("noise", null, null, SEEN), event("signal", null, null, SEEN),
				event("muted", null, null, SEEN)));
		long noise = issueId("noise");
		long signal = issueId("signal");
		long muted = issueId("muted");
		patch(noise, "{\"status\":\"muted\",\"drops_new_events\":true}");
		status(muted, "muted");

		store.store(List.of(event("noise", null, null, SEEN.plusSeconds(1)),
				event("signal", null, null, SEEN.plusSeconds(2)), event("fresh", null, null, SEEN.plusSeconds(3)),
				event("noise", null, null, SEEN.plusSeconds(4)), event("muted", null, null, SEEN.plusSeconds(5))));

		assertThat(eventCount(noise)).isEqualTo(1);
		assertThat(eventCount(signal)).isEqualTo(2);
		assertThat(eventCount(muted)).isEqualTo(2);
		assertThat(eventCount(issueId("fresh"))).isEqualTo(1);
		assertThat(droppedCount(noise)).isEqualTo(2);
		assertThat(droppedCount(signal)).isZero();
		assertThat(droppedCount(muted)).isZero();
	}

	@Test
	void theStatusFilterReturnsMutedIssuesAndTheUnresolvedFilterDoesNot() {
		store.store(List.of(event("noise", null, null, SEEN), event("signal", null, null, SEEN)));
		status(issueId("noise"), "muted");

		assertThat(titles("&status=muted")).containsExactly("noise");
		assertThat(titles("&status=unresolved")).containsExactly("signal");
	}

	@Test
	void theMutedFilterReturnsEveryMutedIssueWhateverTheTimeRange() {
		Instant windowStart = Instant.now().minus(14, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS);
		Instant beforeWindow = windowStart.minus(6, ChronoUnit.DAYS);
		store.store(List.of(event("quiet-dropping", null, null, beforeWindow),
				event("quiet-muted", null, null, beforeWindow), event("signal", null, null, beforeWindow)));
		patch(issueId("quiet-dropping"), "{\"status\":\"muted\",\"drops_new_events\":true}");
		status(issueId("quiet-muted"), "muted");

		String window = "&from=" + windowStart + "&to=" + windowStart.plus(1, ChronoUnit.DAYS);

		assertThat(titles("&status=muted" + window)).containsExactlyInAnyOrder("quiet-dropping", "quiet-muted");
		assertThat(titles("&status=unresolved" + window)).isEmpty();
	}

	@Test
	void anIssueThatDropsEventsIsInTheAllWindowForAsLongAsItKeepsDroppingThem() {
		Instant windowStart = Instant.now().minus(14, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS);
		Instant beforeWindow = windowStart.minus(6, ChronoUnit.DAYS);
		store.store(List.of(event("dropping", null, null, beforeWindow), event("quiet", null, null, beforeWindow),
				event("signal", null, null, SEEN)));
		patch(issueId("dropping"), "{\"status\":\"muted\",\"drops_new_events\":true}");
		patch(issueId("quiet"), "{\"status\":\"muted\",\"drops_new_events\":true}");
		store.store(List.of(event("dropping", null, null, SEEN),
				event("quiet", null, null, beforeWindow.plusSeconds(60))));

		assertThat(titles("&from=" + windowStart)).containsExactly("signal", "dropping");
	}

	@Test
	void rejectsAnUnknownStatus() {
		store.store(List.of(event("noise", null, null, SEEN)));

		ResponseEntity<String> response = status(issueId("noise"), "ignored");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(response.getBody()).contains("unresolved, resolved or muted");
	}

	@Test
	void rejectsABodyWithNeitherField() {
		store.store(List.of(event("noise", null, null, SEEN)));

		ResponseEntity<String> response = patch(issueId("noise"), "{}");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
	}

	@Test
	void rejectsANonBooleanDropsNewEvents() {
		store.store(List.of(event("noise", null, null, SEEN)));

		ResponseEntity<String> response = patch(issueId("noise"), "{\"status\":\"muted\",\"drops_new_events\":\"yes\"}");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(response.getBody()).contains("true or false");
	}

	@Test
	void answers404ForAnUnknownIssue() {
		assertThat(status(Long.MAX_VALUE, "muted").getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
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
				SELECT 'release:' || release || ':' || event_count FROM issue_release_env_stats WHERE issue_id = ?
				""").param(issueId).param(issueId).query(String.class).list();
	}

	private List<String> titles(String filter) {
		Map<String, Object> body = getJson("/api/internal/issues?project=" + projectId + filter);
		List<Map<String, Object>> rows = cast(body.get("issues"));
		return rows.stream().map(row -> (String) row.get("title")).toList();
	}

	private long droppedCount(long issueId) {
		return jdbc.sql("SELECT dropped_event_count FROM issue WHERE id = ?").param(issueId).query(Long.class).single();
	}

	private ResponseEntity<String> status(long issueId, String status) {
		return patch(issueId, "{\"status\":\"" + status + "\"}");
	}

	private ResponseEntity<String> patch(long issueId, String json) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		headers.set("Content-Type", "application/json");
		return rest.exchange(url("/api/internal/issues/" + issueId), HttpMethod.PATCH,
				new HttpEntity<>(json, headers), String.class);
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
