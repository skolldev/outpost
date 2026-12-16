package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.sql.Timestamp;
import java.time.Instant;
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

	final HttpTestClient rest = new HttpTestClient();

	String readToken;

	long shop;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		jdbc.sql("DELETE FROM api_token").update();
		shop = project("shop", "Shop");
		readToken = ApiTokenRows.insert(jdbc, "tui", ApiTokenService.SCOPE_TELEMETRY_READ);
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
				 "has_more": false}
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
