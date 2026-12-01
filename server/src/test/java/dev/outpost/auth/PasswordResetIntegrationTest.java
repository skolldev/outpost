package dev.outpost.auth;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.HttpTestClient;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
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

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class PasswordResetIntegrationTest {

	private static final String USERS = "/api/internal/users";
	private static final String LOOKUP = "/api/internal/auth/reset";
	private static final String REDEEM = "/api/internal/auth/reset/redeem";
	private static final String NOTICE = "/api/internal/auth/password-reset-notice";
	private static final String RESET_PAGE = "https://errors.example.test/outpost/reset/";

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	UserService users;

	final HttpTestClient rest = new HttpTestClient();

	String adminCookie;
	long bobId;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM app_user WHERE email <> 'admin@test.local'").update();
		jdbc.sql("DELETE FROM password_reset").update();
		jdbc.sql("UPDATE app_user SET password_reset_at = NULL, password_reset_by = NULL").update();
		adminCookie = login("admin@test.local", "test-password");
		bobId = users.create("bob@test.local", "forgotten-password", "member").id();
	}

	@Test
	void redeemingAResetSetsThePasswordAndSignsIn() {
		String secret = secretOf(mint(bobId, adminCookie));

		ResponseEntity<Map> response = redeem(secret, "brand-new-password");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getBody()).containsEntry("email", "bob@test.local").containsEntry("role", "member");
		assertThat(get("/api/internal/auth/me", cookieOf(response)).getBody()).containsEntry("email",
				"bob@test.local");
		assertThat(login("bob@test.local", "brand-new-password")).isNotBlank();
		assertThat(loginStatus("bob@test.local", "forgotten-password")).isEqualTo(HttpStatus.UNAUTHORIZED);
	}

	@Test
	void aResetCanBeRedeemedOnlyOnce() {
		String secret = secretOf(mint(bobId, adminCookie));
		redeem(secret, "brand-new-password");

		ResponseEntity<Map> second = redeem(secret, "another-password");

		assertThat(second.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(second.getBody()).containsEntry("detail", "This password reset link is no longer valid.");
		assertThat(lookup(secret).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void lookupRevealsOnlyTheEmail() {
		ResponseEntity<Map> response = lookup(secretOf(mint(bobId, adminCookie)));

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getBody()).containsExactlyEntriesOf(Map.of("email", "bob@test.local"));
	}

	@Test
	void aShortPasswordIsRejectedAndLeavesTheResetUsable() {
		String secret = secretOf(mint(bobId, adminCookie));

		assertThat(redeem(secret, "short").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(redeem(secret, "brand-new-password").getStatusCode()).isEqualTo(HttpStatus.OK);
	}

	@Test
	void anUnknownSecretIsNoLongerValid() {
		assertThat(lookup("not-a-real-secret").getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(redeem("not-a-real-secret", "brand-new-password").getStatusCode())
			.isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void expiresTwentyFourHoursAfterMinting() {
		Instant before = Instant.now();

		Instant expiresAt = Instant.parse((String) mint(bobId, adminCookie).getBody().get("expires_at"));

		assertThat(Duration.between(before, expiresAt)).isBetween(Duration.ofHours(24).minusMinutes(1),
				Duration.ofHours(24).plusMinutes(1));
	}

	@Test
	void anExpiredResetIsNoLongerValid() {
		String secret = secretOf(mint(bobId, adminCookie));
		jdbc.sql("UPDATE password_reset SET expires_at = now() - interval '1 second'").update();

		assertThat(lookup(secret).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(redeem(secret, "brand-new-password").getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(listed("bob@test.local")).containsEntry("password_reset_expires_at", null);
	}

	@Test
	void mintingAgainReplacesTheOutstandingReset() {
		String first = secretOf(mint(bobId, adminCookie));
		String second = secretOf(mint(bobId, adminCookie));

		assertThat(lookup(first).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(lookup(second).getStatusCode()).isEqualTo(HttpStatus.OK);
	}

	@Test
	void aRevokedResetIsNoLongerValid() {
		String secret = secretOf(mint(bobId, adminCookie));

		assertThat(delete(USERS + "/" + bobId + "/password-reset", adminCookie).getStatusCode())
			.isEqualTo(HttpStatus.NO_CONTENT);
		assertThat(lookup(secret).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void anAdminCanResetAnotherAdminButNotThemselves() {
		long secondAdminId = users.create("second@test.local", "second-password", "admin").id();
		long adminId = users.findByEmail("admin@test.local").orElseThrow().id();

		assertThat(post(USERS + "/" + secondAdminId + "/password-reset", Map.of(), adminCookie).getStatusCode())
			.isEqualTo(HttpStatus.CREATED);
		assertThat(post(USERS + "/" + adminId + "/password-reset", Map.of(), adminCookie).getStatusCode())
			.isEqualTo(HttpStatus.CONFLICT);
	}

	@Test
	void membersCannotMintResets() {
		users.create("member@test.local", "member-password", "member");
		String memberCookie = login("member@test.local", "member-password");

		assertThat(post(USERS + "/" + bobId + "/password-reset", Map.of(), memberCookie).getStatusCode())
			.isEqualTo(HttpStatus.FORBIDDEN);
	}

	@Test
	void deletingTheTargetOrTheMintingAdminRevokesTheReset() {
		long secondAdminId = users.create("second@test.local", "second-password", "admin").id();
		String fromSecondAdmin = secretOf(mint(bobId, login("second@test.local", "second-password")));
		long carolId = users.create("carol@test.local", "carol-password", "member").id();
		String forCarol = secretOf(mint(carolId, adminCookie));

		delete(USERS + "/" + secondAdminId, adminCookie);
		delete(USERS + "/" + carolId, adminCookie);

		assertThat(lookup(fromSecondAdmin).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(lookup(forCarol).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void changingThePasswordWhileSignedInConsumesTheReset() {
		String secret = secretOf(mint(bobId, adminCookie));
		String bobCookie = login("bob@test.local", "forgotten-password");

		ResponseEntity<Map> change = post("/api/internal/auth/password",
				Map.of("current_password", "forgotten-password", "new_password", "remembered-password"), bobCookie);

		assertThat(change.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
		assertThat(lookup(secret).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void theUserListShowsTheOutstandingResetAndWhoLastReset() {
		Instant expiresAt = Instant.parse((String) mint(bobId, adminCookie).getBody().get("expires_at"));

		assertThat(Instant.parse((String) listed("bob@test.local").get("password_reset_expires_at")))
			.isEqualTo(expiresAt);
		assertThat(listed("bob@test.local")).containsEntry("password_reset_at", null)
			.containsEntry("password_reset_by", null);

		redeem(secretOf(mint(bobId, adminCookie)), "brand-new-password");

		assertThat(listed("bob@test.local")).containsEntry("password_reset_expires_at", null)
			.containsEntry("password_reset_by", "admin@test.local")
			.containsKey("password_reset_at");
		assertThat(listed("bob@test.local").get("password_reset_at")).isNotNull();
	}

	@Test
	void aSessionThatBeganBeforeTheResetIsToldWhoResetThePassword() throws InterruptedException {
		String earlierSession = login("bob@test.local", "forgotten-password");
		Thread.sleep(1100);

		String laterSession = cookieOf(redeem(secretOf(mint(bobId, adminCookie)), "brand-new-password"));

		ResponseEntity<Map> earlier = get(NOTICE, earlierSession);
		assertThat(earlier.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(earlier.getBody()).containsEntry("reset_by", "admin@test.local")
			.containsEntry("after_session_began", true)
			.containsKey("reset_at");
		assertThat(get(NOTICE, laterSession).getBody()).containsEntry("after_session_began", false);
	}

	@Test
	void anAccountNeverResetHasNoNotice() {
		assertThat(get(NOTICE, login("bob@test.local", "forgotten-password")).getStatusCode())
			.isEqualTo(HttpStatus.NO_CONTENT);
	}

	private ResponseEntity<Map> mint(long userId, String cookie) {
		ResponseEntity<Map> response = post(USERS + "/" + userId + "/password-reset", Map.of(), cookie);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
		return response;
	}

	private String secretOf(ResponseEntity<Map> minted) {
		String url = (String) minted.getBody().get("url");
		assertThat(url).startsWith(RESET_PAGE);
		return url.substring(RESET_PAGE.length());
	}

	private ResponseEntity<Map> lookup(String secret) {
		return post(LOOKUP, Map.of("secret", secret), null);
	}

	private ResponseEntity<Map> redeem(String secret, String password) {
		return post(REDEEM, Map.of("secret", secret, "password", password), null);
	}

	private ResponseEntity<List> listUsers() {
		return rest.exchange(url(USERS), HttpMethod.GET, new HttpEntity<>(headers(adminCookie)), List.class);
	}

	private Map<String, Object> listed(String email) {
		List<Map<String, Object>> listed = listUsers().getBody();
		return listed.stream().filter(user -> email.equals(user.get("email"))).findFirst().orElseThrow();
	}

	private ResponseEntity<Map> post(String path, Object body, String cookie) {
		return rest.exchange(url(path), HttpMethod.POST, new HttpEntity<>(body, headers(cookie)), Map.class);
	}

	private ResponseEntity<Map> delete(String path, String cookie) {
		return rest.exchange(url(path), HttpMethod.DELETE, new HttpEntity<>(headers(cookie)), Map.class);
	}

	private ResponseEntity<Map> get(String path, String cookie) {
		return rest.exchange(url(path), HttpMethod.GET, new HttpEntity<>(headers(cookie)), Map.class);
	}

	private HttpStatus loginStatus(String email, String password) {
		return (HttpStatus) rest.postForEntity(url("/api/internal/auth/login"),
				Map.of("email", email, "password", password), Map.class).getStatusCode();
	}

	private String login(String email, String password) {
		ResponseEntity<Map> response = rest.postForEntity(url("/api/internal/auth/login"),
				Map.of("email", email, "password", password), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return cookieOf(response);
	}

	private static String cookieOf(ResponseEntity<?> response) {
		return response.getHeaders().getFirst(HttpHeaders.SET_COOKIE).split(";")[0];
	}

	private static HttpHeaders headers(String cookie) {
		HttpHeaders headers = new HttpHeaders();
		if (cookie != null) {
			headers.set(HttpHeaders.COOKIE, cookie);
		}
		headers.setContentType(MediaType.APPLICATION_JSON);
		return headers;
	}

	private String url(String path) {
		return "http://localhost:" + port + path;
	}
}
