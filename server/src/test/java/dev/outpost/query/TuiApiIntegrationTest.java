package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.db.PartitionManager;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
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
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class TuiApiIntegrationTest {

	private static final List<String> ENDPOINTS = List.of("/api/tui/outpost-version", "/api/tui/projects",
			"/api/tui/issues");

	private static final Instant NOON = Instant.parse("2026-03-04T12:00:00Z");

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	@Autowired
	PartitionManager partitions;

	final HttpTestClient rest = new HttpTestClient();

	String readToken;

	String triageToken;

	long shop;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		jdbc.sql("DELETE FROM api_token").update();
		shop = project("shop", "Shop");
		readToken = ApiTokenRows.insert(jdbc, "tui", ApiTokenService.SCOPE_TELEMETRY_READ);
		triageToken = ApiTokenRows.insert(jdbc, "triage", "telemetry:read,issues:write");
	}

	@Test
	void aTokenWithTelemetryReadOpensEveryEndpoint() {
		for (String endpoint : ENDPOINTS) {
			assertThat(get(endpoint, readToken).getStatusCode()).as(endpoint).isEqualTo(HttpStatus.OK);
		}
	}

	@Test
	void aTokenWithoutTelemetryReadIsForbidden() {
		String uploadToken = ApiTokenRows.insert(jdbc, "ci", ApiTokenService.SCOPE_ARTIFACTS_WRITE);

		for (String endpoint : ENDPOINTS) {
			ResponseEntity<String> refused = get(endpoint, uploadToken);
			assertThat(refused.getStatusCode()).as(endpoint).isEqualTo(HttpStatus.FORBIDDEN);
			assertThat(challenge(refused)).as(endpoint)
				.isEqualTo("Bearer error=\"insufficient_scope\", scope=\"telemetry:read\"");
		}
	}

	@Test
	void aSessionIsRefused() {
		HttpHeaders session = new HttpHeaders();
		session.set(HttpHeaders.COOKIE, TestSessions.login(rest, port, "admin@test.local", "test-password"));

		assertThat(get("/api/internal/issues", session).getStatusCode()).isEqualTo(HttpStatus.OK);
		for (String endpoint : ENDPOINTS) {
			assertThat(get(endpoint, session).getStatusCode()).as(endpoint).isEqualTo(HttpStatus.FORBIDDEN);
		}
	}

	@Test
	void theSameTokenIsStillRefusedOnTheInternalApi() {
		for (String endpoint : List.of("/api/internal/outpost-version", "/api/internal/projects",
				"/api/internal/issues")) {
			assertThat(get(endpoint, readToken).getStatusCode()).as(endpoint).isEqualTo(HttpStatus.UNAUTHORIZED);
		}
	}

	@Test
	void anExpiredTokenIsToldApartFromAnUnknownOne() {
		String expired = ApiTokenRows.insert(jdbc, "old", ApiTokenService.SCOPE_TELEMETRY_READ);
		jdbc.sql("UPDATE api_token SET expires_at = now() - interval '1 minute' WHERE name = 'old'").update();

		ResponseEntity<String> refusedAsExpired = get("/api/tui/issues", expired);
		ResponseEntity<String> refusedAsUnknown = get("/api/tui/issues", "outpost_deadbeef");
		ResponseEntity<String> withoutToken = get("/api/tui/issues", new HttpHeaders());

		assertThat(refusedAsExpired.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(challenge(refusedAsExpired))
			.isEqualTo("Bearer error=\"invalid_token\", error_description=\"The access token expired\"");
		assertThat(refusedAsUnknown.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(challenge(refusedAsUnknown)).isEqualTo("Bearer error=\"invalid_token\"");
		assertThat(withoutToken.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(challenge(withoutToken)).isEqualTo("Bearer");
	}

	@Test
	void theInternalApiSendsNoBearerChallenge() {
		ResponseEntity<String> refused = get("/api/internal/issues", readToken);

		assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(challenge(refused)).isNull();
	}

	@Test
	void servesTheOutpostVersion() {
		assertThat(json("/api/tui/outpost-version").path("outpost_version").asString())
			.matches("\\d+\\.\\d+\\.\\d+\\+dev");
	}

	@Test
	void servesProjectsByName() {
		long admin = project("admin-web", "admin");

		assertThat(json("/api/tui/projects")).isEqualTo(mapper.readTree("""
				[{"id": %d, "slug": "admin-web", "name": "admin"}, {"id": %d, "slug": "shop", "name": "Shop"}]
				""".formatted(admin, shop)));
	}

	@Test
	void servesTheMostRecentlySeenIssuesOfOneStatus() {
		long older = issue("older", "unresolved", NOON.minusSeconds(60));
		long newer = issue("newer", "unresolved", NOON);
		issue("done", "resolved", NOON.plusSeconds(60));

		JsonNode page = json("/api/tui/issues?status=unresolved");

		assertThat(page).isEqualTo(mapper.readTree("""
				{"issues": [
				  {"id": %d, "project_id": %d, "title": "newer", "level": "error", "event_count": 3,
				   "last_seen": "2026-03-04T12:00:00Z"},
				  {"id": %d, "project_id": %d, "title": "older", "level": "error", "event_count": 3,
				   "last_seen": "2026-03-04T11:59:00Z"}],
				 "has_more": false, "can_change_status": false}
				""".formatted(newer, shop, older, shop)));
	}

	@Test
	void saysWhenThereAreMoreIssuesThanItServes() {
		for (int i = 0; i < IssueController.PAGE_SIZE; i++) {
			issue("issue " + i, "unresolved", NOON.minusSeconds(i));
		}
		JsonNode full = json("/api/tui/issues?status=unresolved");
		issue("one too many", "unresolved", NOON.minusSeconds(IssueController.PAGE_SIZE));
		JsonNode overfull = json("/api/tui/issues?status=unresolved");

		assertThat(full.path("issues")).hasSize(IssueController.PAGE_SIZE);
		assertThat(full.path("has_more").asBoolean()).isFalse();
		assertThat(overfull.path("issues")).isEqualTo(full.path("issues"));
		assertThat(overfull.path("has_more").asBoolean()).isTrue();
	}

	@Test
	void peeksAtAnIssueThroughItsLatestEvent() {
		long id = issue("IllegalStateException: no stock", "unresolved", NOON);
		jdbc.sql("UPDATE issue SET culprit = 'CartService.add', first_seen = ?, users_affected = 2 WHERE id = ?")
			.params(Timestamp.from(NOON.minusSeconds(3600)), id)
			.update();
		seenIn(id, "staging");
		seenIn(id, "production");
		event(id, NOON.minusSeconds(60), "shop@1", "0af7651916cd43dd8448eb211c80319c", "{}");
		event(id, NOON, "shop@2", "4bf92f3577b34da6a3ce929d0e0e4736", """
				{"exception": {"values": [
				  {"type": "SQLException", "value": "deadlock",
				   "stacktrace": {"frames": [{"filename": "Pool.java", "lineno": 9, "in_app": true}]}},
				  {"type": "IllegalStateException", "value": "no stock\\nfor sku 7", "stacktrace": {"frames": [
				    {"filename": "Main.java", "lineno": 1, "in_app": true},
				    {"filename": "Controller.java", "lineno": 2, "in_app": true},
				    {"abs_path": "/srv/app/cart.py", "lineno": 3, "in_app": true},
				    {"filename": "Proxy.java", "lineno": 4, "in_app": false},
				    {"filename": "Native.java", "in_app": true},
				    {"filename": "Objects.java", "lineno": 5}]}}]}}
				""");

		assertThat(json("/api/tui/issues/" + id)).isEqualTo(mapper.readTree("""
				{"id": %d, "message": "IllegalStateException: no stock\\nfor sku 7", "culprit": "CartService.add",
				 "event_count": 3, "users_affected": 2,
				 "first_seen": "2026-03-04T11:00:00Z", "last_seen": "2026-03-04T12:00:00Z",
				 "environments": ["production", "staging"], "release": "shop@2",
				 "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",
				 "in_app_frames": [{"file": "Native.java", "line": null}, {"file": "/srv/app/cart.py", "line": 3},
				   {"file": "Controller.java", "line": 2}]}
				""".formatted(id)));
	}

	@Test
	void peeksAtTheCauseWhenOnlyTheCauseHasInAppFrames() {
		long id = issue("wrapped", "unresolved", NOON);
		event(id, NOON, null, null, """
				{"exception": {"values": [
				  {"type": "Cause", "stacktrace": {"frames": [{"filename": "src/pay.ts", "lineno": 12, "in_app": true}]}},
				  {"type": "Wrapper", "stacktrace": {"frames": [{"filename": "lib.js", "lineno": 1, "in_app": false}]}}]}}
				""");

		JsonNode peek = json("/api/tui/issues/" + id);

		assertThat(peek.path("message").asString()).isEqualTo("Wrapper");
		assertThat(peek.path("in_app_frames")).isEqualTo(mapper.readTree("[{\"file\": \"src/pay.ts\", \"line\": 12}]"));
	}

	@Test
	void peeksAtAnIssueWithoutAnException() {
		long id = issue("Payment prov…", "unresolved", NOON);
		event(id, NOON, " ", " ", "{}");
		jdbc.sql("UPDATE event SET message = 'Payment provider is slow' WHERE issue_id = ?").param(id).update();

		JsonNode peek = json("/api/tui/issues/" + id);

		assertThat(peek.path("message").asString()).isEqualTo("Payment provider is slow");
		assertThat(peek.path("in_app_frames")).isEmpty();
		assertThat(peek.path("release").isNull()).isTrue();
		assertThat(peek.path("trace_id").isNull()).isTrue();
	}

	@Test
	void peeksAtAMutedIssueWhoseEventsAreGone() {
		long id = issue("noise", "muted", NOON);

		JsonNode peek = json("/api/tui/issues/" + id);

		assertThat(peek.path("message").asString()).isEqualTo("noise");
		assertThat(peek.path("in_app_frames").isArray()).isTrue();
		assertThat(peek.path("in_app_frames")).isEmpty();
	}

	@Test
	void hasNoPeekOfAnUnknownIssue() {
		assertThat(get("/api/tui/issues/999999999", readToken).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void saysWhetherTheTokenMayChangeIssueStatus() {
		assertThat(json("/api/tui/issues").path("can_change_status").booleanValue()).isFalse();
		assertThat(mapper.readTree(get("/api/tui/issues", triageToken).getBody())
			.path("can_change_status")
			.booleanValue()).isTrue();
	}

	@Test
	void changesTheStatusAndSaysWhatItWasBefore() {
		long id = issue("boom", "unresolved", NOON);

		ResponseEntity<String> muted = patch(id, triageToken, "{\"status\": \"muted\"}");
		ResponseEntity<String> resolved = patch(id, triageToken, "{\"status\": \"resolved\"}");

		assertThat(muted.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(mapper.readTree(muted.getBody())).isEqualTo(mapper.readTree("""
				{"status": "muted", "previous_status": "unresolved"}
				"""));
		assertThat(mapper.readTree(resolved.getBody()).path("previous_status").asString()).isEqualTo("muted");
		assertThat(statusOf(id)).isEqualTo("resolved");
	}

	@Test
	void changingStatusNeedsBothScopes() {
		long id = issue("boom", "unresolved", NOON);
		String writeOnly = ApiTokenRows.insert(jdbc, "write-only", "issues:write");

		for (String token : List.of(readToken, writeOnly)) {
			ResponseEntity<String> refused = patch(id, token, "{\"status\": \"resolved\"}");
			assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
			assertThat(challenge(refused))
				.isEqualTo("Bearer error=\"insufficient_scope\", scope=\"telemetry:read issues:write\"");
		}
		assertThat(get("/api/tui/issues", writeOnly).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(statusOf(id)).isEqualTo("unresolved");
	}

	@Test
	void refusesToTouchDroppingNewEvents() {
		long id = issue("boom", "muted", NOON);

		for (String body : List.of("{\"status\": \"muted\", \"drops_new_events\": true}",
				"{\"drops_new_events\": true}", "{\"status\": \"muted\", \"drops_new_events\": null}")) {
			ResponseEntity<String> refused = patch(id, triageToken, body);
			assertThat(refused.getStatusCode()).as(body).isEqualTo(HttpStatus.BAD_REQUEST);
			assertThat(refused.getBody()).as(body).contains("drops_new_events");
		}
		assertThat(jdbc.sql("SELECT drops_new_events FROM issue WHERE id = ?").param(id).query(Boolean.class).single())
			.isFalse();
	}

	@Test
	void refusesAnUnknownStatusAndAnUnknownIssue() {
		long id = issue("boom", "unresolved", NOON);

		for (String body : List.of("{\"status\": \"gone\"}", "{\"status\": 1}", "{}")) {
			assertThat(patch(id, triageToken, body).getStatusCode()).as(body).isEqualTo(HttpStatus.BAD_REQUEST);
		}
		assertThat(patch(999999999, triageToken, "{\"status\": \"resolved\"}").getStatusCode())
			.isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(statusOf(id)).isEqualTo("unresolved");
	}

	@Test
	void issuesWriteChangesNothingOnAnyOtherSurface() {
		long id = issue("boom", "unresolved", NOON);
		String body = "{\"status\": \"resolved\"}";

		assertThat(patch("/api/internal/issues/" + id, triageToken, body).getStatusCode())
			.isEqualTo(HttpStatus.UNAUTHORIZED);
		for (String path : List.of("/api/agent/issues/" + id, "/mcp/issues/" + id)) {
			assertThat(patch(path, triageToken, body).getStatusCode().is4xxClientError()).as(path).isTrue();
		}
		assertThat(statusOf(id)).isEqualTo("unresolved");
	}

	@Test
	void issuesWriteAloneOpensNeitherTheAgentApiNorMcp() {
		String writeOnly = ApiTokenRows.insert(jdbc, "write-only", "issues:write");

		assertThat(get("/api/agent", triageToken).getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(get("/api/agent", writeOnly).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(get("/mcp", writeOnly).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
	}

	private String statusOf(long issueId) {
		return jdbc.sql("SELECT status FROM issue WHERE id = ?").param(issueId).query(String.class).single();
	}

	private ResponseEntity<String> patch(long issueId, String token, String body) {
		return patch("/api/tui/issues/" + issueId, token, body);
	}

	private ResponseEntity<String> patch(String path, String token, String body) {
		HttpHeaders headers = new HttpHeaders();
		headers.setBearerAuth(token);
		headers.setContentType(MediaType.APPLICATION_JSON);
		return rest.exchange("http://localhost:" + port + path, HttpMethod.PATCH, new HttpEntity<>(body, headers),
				String.class);
	}

	private void seenIn(long issueId, String environment) {
		jdbc.sql("""
				INSERT INTO issue_env_stats (issue_id, environment, event_count, last_seen) VALUES (?, ?, 1, ?)
				""").params(issueId, environment, Timestamp.from(NOON)).update();
	}

	private void event(long issueId, Instant timestamp, String release, String traceId, String data) {
		partitions.ensurePartition(PartitionManager.EVENT, timestamp);
		jdbc.sql("""
				INSERT INTO event (id, project_id, issue_id, environment, release, "timestamp", trace_id, level, data,
				                   symbolication_status)
				VALUES (gen_random_uuid(), ?, ?, 'production', ?, ?, ?, 'error', ?::jsonb, 'none')
				""").params(Arrays.asList(shop, issueId, release, Timestamp.from(timestamp), traceId, data)).update();
	}

	private long project(String slug, String name) {
		return jdbc.sql("INSERT INTO project (slug, name, platform) VALUES (?, ?, 'java') RETURNING id")
			.params(slug, name)
			.query(Long.class)
			.single();
	}

	private long issue(String title, String status, Instant lastSeen) {
		return jdbc.sql("""
				INSERT INTO issue (project_id, fingerprint, title, level, status, first_seen, last_seen, event_count)
				VALUES (?, ?, ?, 'error', ?, ?, ?, 3) RETURNING id
				""")
			.params(shop, title, title, status, Timestamp.from(lastSeen), Timestamp.from(lastSeen))
			.query(Long.class)
			.single();
	}

	private JsonNode json(String path) {
		ResponseEntity<String> response = get(path, readToken);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return mapper.readTree(response.getBody());
	}

	private ResponseEntity<String> get(String path, String token) {
		HttpHeaders headers = new HttpHeaders();
		headers.setBearerAuth(token);
		return get(path, headers);
	}

	private ResponseEntity<String> get(String path, HttpHeaders headers) {
		return rest.exchange("http://localhost:" + port + path, HttpMethod.GET, new HttpEntity<>(headers),
				String.class);
	}

	private static String challenge(ResponseEntity<String> response) {
		return response.getHeaders().getFirst(HttpHeaders.WWW_AUTHENTICATE);
	}

}
