package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.UserService;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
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
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class ApiTokenIntegrationTest {

	private static final String TOKENS = "/api/internal/tokens";

	private static final String USERS = "/api/internal/users";

	private static final String CLI_PROBE = "/api/0/organizations/outpost/chunk-upload/";

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	UserService users;

	final HttpTestClient rest = new HttpTestClient();

	String adminCookie;

	String memberCookie;

	long memberId;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM api_token").update();
		jdbc.sql("DELETE FROM app_user WHERE email <> 'admin@test.local'").update();
		adminCookie = login("admin@test.local", "test-password");
		memberId = createUser("member@test.local", "member-password", "member");
		memberCookie = login("member@test.local", "member-password");
	}

	@Test
	void deletingAnOutpostUserRevokesTheirPersonalTokensAndSparesInstallationTokens() {
		String personal = create(memberCookie,
				Map.of("name", "agent", "scopes", List.of(ApiTokenService.SCOPE_TELEMETRY_READ), "personal", true));
		String installation = create(adminCookie, Map.of("name", "ci", "scopes",
				List.of(ApiTokenService.SCOPE_ARTIFACTS_WRITE), "personal", false));
		assertThat(bearerStatus(CLI_PROBE, installation)).isEqualTo(HttpStatus.OK);

		assertThat(delete(USERS + "/" + memberId, adminCookie)).isEqualTo(HttpStatus.NO_CONTENT);

		assertThat(tokenNames(list(adminCookie))).containsExactly("ci");
		assertThat(bearerStatus("/mcp", personal)).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(bearerStatus(CLI_PROBE, installation)).isEqualTo(HttpStatus.OK);
	}

	@Test
	void aTokenCreatedBeforeOwnershipExistedStillAuthenticates() {
		String secret = "outpost_" + java.util.UUID.randomUUID().toString().replace("-", "");
		jdbc.sql("INSERT INTO api_token (name, token_hash, scopes) VALUES ('legacy', ?, string_to_array(?, ','))")
			.param(sha256(secret))
			.param(ApiTokenService.SCOPE_ARTIFACTS_WRITE)
			.update();

		assertThat(bearerStatus(CLI_PROBE, secret)).isEqualTo(HttpStatus.OK);
		assertThat(list(adminCookie).get(0).get("owner_user_id")).isNull();
		assertThat(list(adminCookie).get(0)).containsEntry("expires_at", null);
	}

	@Test
	void aMemberCannotGrantArtifactsWrite() {
		ResponseEntity<Map> response = post(TOKENS, memberCookie,
				Map.of("name", "sneaky", "scopes", List.of(ApiTokenService.SCOPE_ARTIFACTS_WRITE)));

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat((String) response.getBody().get("detail")).contains(ApiTokenService.SCOPE_ARTIFACTS_WRITE);
		assertThat(list(adminCookie)).isEmpty();
	}

	@Test
	void membersAndAdminsCanBothGrantIssuesWrite() {
		List<String> scopes = List.of(ApiTokenService.SCOPE_TELEMETRY_READ, "issues:write");

		create(memberCookie, Map.of("name", "members", "scopes", scopes));
		create(adminCookie, Map.of("name", "admins", "scopes", scopes, "personal", false));

		assertThat(list(adminCookie)).hasSize(2)
			.allSatisfy(token -> assertThat(token.get("scopes")).isEqualTo(scopes));
	}

	@Test
	void aMemberCannotCreateAnInstallationToken() {
		ResponseEntity<Map> response = post(TOKENS, memberCookie, Map.of("name", "shared", "scopes",
				List.of(ApiTokenService.SCOPE_TELEMETRY_READ), "personal", false));

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(list(adminCookie)).isEmpty();
	}

	@Test
	void rejectsAnEmptyOrUnknownScopeList() {
		assertThat(post(TOKENS, adminCookie, Map.of("name", "none", "scopes", List.of())).getStatusCode())
			.isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(post(TOKENS, adminCookie, Map.of("name", "typo", "scopes", List.of("telemetry:write")))
			.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(list(adminCookie)).isEmpty();
	}

	@Test
	void anAdminChoosesBetweenPersonalAndInstallation() {
		create(adminCookie, Map.of("name", "my-agent", "scopes", List.of(ApiTokenService.SCOPE_TELEMETRY_READ),
				"personal", true));
		create(adminCookie,
				Map.of("name", "ci", "scopes", List.of(ApiTokenService.SCOPE_ARTIFACTS_WRITE), "personal", false));

		List<Map<String, Object>> tokens = list(adminCookie);

		assertThat(tokens).anySatisfy(token -> {
			assertThat(token.get("name")).isEqualTo("my-agent");
			assertThat(token.get("owner_email")).isEqualTo("admin@test.local");
		});
		assertThat(tokens).anySatisfy(token -> {
			assertThat(token.get("name")).isEqualTo("ci");
			assertThat(token.get("owner_user_id")).isNull();
			assertThat(token.get("owner_email")).isNull();
		});
	}

	@Test
	void theCreationResponseCarriesTheMcpUrl() {
		ResponseEntity<Map> response = post(TOKENS, memberCookie,
				Map.of("name", "agent", "scopes", List.of(ApiTokenService.SCOPE_TELEMETRY_READ)));

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
		assertThat(response.getBody().get("mcp_url")).isEqualTo("https://errors.example.test/outpost/mcp");
		assertThat(response.getBody().get("owner_email")).isEqualTo("member@test.local");
		assertThat(response.getBody()).containsOnlyKeys(withSecret(list(memberCookie).get(0).keySet()));
	}

	private static Set<String> withSecret(Set<String> listedFields) {
		Set<String> fields = new HashSet<>(listedFields);
		fields.addAll(List.of("token", "mcp_url"));
		return fields;
	}

	@Test
	void aMemberSeesAndRevokesOnlyTheirOwnTokens() {
		createUser("other@test.local", "other-password", "member");
		String otherCookie = login("other@test.local", "other-password");
		create(memberCookie, Map.of("name", "mine", "scopes", List.of(ApiTokenService.SCOPE_TELEMETRY_READ)));
		create(otherCookie, Map.of("name", "theirs", "scopes", List.of(ApiTokenService.SCOPE_TELEMETRY_READ)));
		create(adminCookie, Map.of("name", "ci", "scopes", List.of(ApiTokenService.SCOPE_ARTIFACTS_WRITE)));

		assertThat(tokenNames(list(memberCookie))).containsExactly("mine");
		assertThat(tokenNames(list(adminCookie))).containsExactlyInAnyOrder("mine", "theirs", "ci");

		List<Map<String, Object>> all = list(adminCookie);
		assertThat(delete(TOKENS + "/" + idOf(all, "theirs"), memberCookie)).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(delete(TOKENS + "/" + idOf(all, "ci"), memberCookie)).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(tokenNames(list(adminCookie))).contains("theirs", "ci");

		assertThat(delete(TOKENS + "/" + idOf(list(memberCookie), "mine"), memberCookie))
			.isEqualTo(HttpStatus.NO_CONTENT);
		assertThat(list(memberCookie)).isEmpty();
	}

	@Test
	void anAdminRevokesAnyToken() {
		create(memberCookie, Map.of("name", "mine", "scopes", List.of(ApiTokenService.SCOPE_TELEMETRY_READ)));

		assertThat(delete(TOKENS + "/" + idOf(list(adminCookie), "mine"), adminCookie))
			.isEqualTo(HttpStatus.NO_CONTENT);
		assertThat(list(adminCookie)).isEmpty();
	}

	@Test
	void aTokenExpiresTheChosenNumberOfDaysAfterItIsCreated() {
		ResponseEntity<Map> response = post(TOKENS, memberCookie, Map.of("name", "agent", "scopes",
				List.of(ApiTokenService.SCOPE_TELEMETRY_READ), "expires_in_days", 30));

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
		Instant created = Instant.parse((String) response.getBody().get("created_at"));
		Instant expires = Instant.parse((String) response.getBody().get("expires_at"));
		assertThat(Duration.between(created, expires)).isEqualTo(Duration.ofDays(30));
		assertThat(list(memberCookie).get(0).get("expires_at")).isEqualTo(response.getBody().get("expires_at"));
	}

	@Test
	void aTokenCreatedWithoutAnExpiryNeverExpires() {
		ResponseEntity<Map> response = post(TOKENS, adminCookie,
				Map.of("name", "ci", "scopes", List.of(ApiTokenService.SCOPE_ARTIFACTS_WRITE), "personal", false));

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
		assertThat(response.getBody()).containsEntry("expires_at", null);
	}

	@Test
	void rejectsAnExpiryOutsideThePresets() {
		ResponseEntity<Map> response = post(TOKENS, memberCookie, Map.of("name", "agent", "scopes",
				List.of(ApiTokenService.SCOPE_TELEMETRY_READ), "expires_in_days", 45));

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(response.getBody()).containsEntry("field", "expires_in_days")
			.containsEntry("detail", "A token expires after 7, 30, 90 or 365 days, or never.");
		assertThat(list(adminCookie)).isEmpty();
	}

	@Test
	void anExpiredTokenIsRefusedOnEveryBearerSurfaceButStaysListed() {
		String secret = create(adminCookie,
				Map.of("name", "both", "scopes",
						List.of(ApiTokenService.SCOPE_TELEMETRY_READ, ApiTokenService.SCOPE_ARTIFACTS_WRITE), "personal",
						false, "expires_in_days", 7));
		assertThat(bearerStatus(CLI_PROBE, secret)).isEqualTo(HttpStatus.OK);
		assertThat(bearerStatus("/api/agent", secret)).isEqualTo(HttpStatus.OK);

		jdbc.sql("UPDATE api_token SET expires_at = now() - interval '1 second' WHERE name = 'both'").update();

		assertThat(bearerStatus(CLI_PROBE, secret)).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(bearerStatus("/api/agent", secret)).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(bearerStatus("/mcp", secret)).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(tokenNames(list(adminCookie))).containsExactly("both");
	}

	@Test
	void theListShowsWhenATokenWasLastUsed() {
		String secret = create(memberCookie,
				Map.of("name", "agent", "scopes", List.of(ApiTokenService.SCOPE_TELEMETRY_READ)));
		assertThat(list(memberCookie).get(0)).containsEntry("last_used_at", null);

		assertThat(bearerStatus("/api/agent", secret)).isEqualTo(HttpStatus.OK);

		assertThat(list(memberCookie).get(0).get("last_used_at")).isNotNull();
	}

	@Test
	void lastUseIsRecordedAtMostOnceEveryFiveMinutes() {
		String secret = create(memberCookie,
				Map.of("name", "agent", "scopes", List.of(ApiTokenService.SCOPE_TELEMETRY_READ)));
		jdbc.sql("UPDATE api_token SET last_used_at = now() - interval '1 minute'").update();
		Object oneMinuteAgo = list(memberCookie).get(0).get("last_used_at");

		bearerStatus("/api/agent", secret);
		assertThat(list(memberCookie).get(0).get("last_used_at")).isEqualTo(oneMinuteAgo);

		jdbc.sql("UPDATE api_token SET last_used_at = now() - interval '10 minutes'").update();
		Instant tenMinutesAgo = Instant
			.parse((String) list(memberCookie).get(0).get("last_used_at"));

		bearerStatus("/api/agent", secret);
		assertThat(Instant.parse((String) list(memberCookie).get(0).get("last_used_at")))
			.isAfter(tenMinutesAgo.plus(Duration.ofMinutes(9)));
	}

	@Test
	void revokingATokenThatDoesNotExistAnswersNotFound() {
		assertThat(delete(TOKENS + "/999999", adminCookie)).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void rejectsABlankName() {
		ResponseEntity<Map> response = post(TOKENS, memberCookie,
				Map.of("name", "   ", "scopes", List.of(ApiTokenService.SCOPE_TELEMETRY_READ)));

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(list(adminCookie)).isEmpty();
	}

	@Test
	void aSessionWhoseAccountIsGoneCannotMintAPersonalToken() {
		assertThat(delete(USERS + "/" + memberId, adminCookie)).isEqualTo(HttpStatus.NO_CONTENT);

		ResponseEntity<Map> response = post(TOKENS, memberCookie,
				Map.of("name", "ghost", "scopes", List.of(ApiTokenService.SCOPE_TELEMETRY_READ)));

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(list(adminCookie)).isEmpty();
	}

	private String create(String cookie, Map<String, Object> body) {
		ResponseEntity<Map> response = post(TOKENS, cookie, body);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
		return (String) response.getBody().get("token");
	}

	@SuppressWarnings("rawtypes")
	private ResponseEntity<Map> post(String path, String cookie, Map<String, Object> body) {
		return rest.exchange(url(path), HttpMethod.POST, new HttpEntity<>(body, authHeaders(cookie)), Map.class);
	}

	@SuppressWarnings("unchecked")
	private List<Map<String, Object>> list(String cookie) {
		ResponseEntity<List> response = rest.exchange(url(TOKENS), HttpMethod.GET,
				new HttpEntity<>(authHeaders(cookie)), List.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return response.getBody();
	}

	private List<String> tokenNames(List<Map<String, Object>> tokens) {
		return tokens.stream().map(token -> (String) token.get("name")).toList();
	}

	private long idOf(List<Map<String, Object>> tokens, String name) {
		return tokens.stream()
			.filter(token -> name.equals(token.get("name")))
			.map(token -> ((Number) token.get("id")).longValue())
			.findFirst()
			.orElseThrow();
	}

	private HttpStatusCode delete(String path, String cookie) {
		return rest.exchange(url(path), HttpMethod.DELETE, new HttpEntity<>(authHeaders(cookie)), Void.class)
			.getStatusCode();
	}

	private HttpStatusCode bearerStatus(String path, String token) {
		HttpHeaders headers = new HttpHeaders();
		headers.setBearerAuth(token);
		headers.setAccept(List.of(MediaType.APPLICATION_JSON, MediaType.TEXT_EVENT_STREAM));
		return rest.exchange(url(path), HttpMethod.GET, new HttpEntity<>(headers), String.class).getStatusCode();
	}

	private long createUser(String email, String password, String role) {
		return users.create(email, password, role).id();
	}

	private String login(String email, String password) {
		return TestSessions.login(rest, port, email, password);
	}

	private HttpHeaders authHeaders(String cookie) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, cookie);
		headers.setContentType(MediaType.APPLICATION_JSON);
		return headers;
	}

	private String url(String path) {
		return "http://localhost:" + port + path;
	}

	private static String sha256(String value) {
		try {
			return java.util.HexFormat.of()
				.formatHex(java.security.MessageDigest.getInstance("SHA-256")
					.digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
		}
		catch (java.security.NoSuchAlgorithmException e) {
			throw new IllegalStateException(e);
		}
	}
}
