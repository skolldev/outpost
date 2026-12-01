package dev.outpost.auth;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.HttpTestClient;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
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
class InvitationIntegrationTest {

	private static final String INVITATIONS = "/api/internal/invitations";
	private static final String LOOKUP = "/api/internal/auth/invitation";
	private static final String REDEEM = "/api/internal/auth/invitation/redeem";
	private static final String INVITE_PAGE = "https://errors.example.test/outpost/invite/";

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	UserService users;

	final HttpTestClient rest = new HttpTestClient();

	String adminCookie;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM invitation").update();
		jdbc.sql("DELETE FROM app_user WHERE email <> 'admin@test.local'").update();
		adminCookie = login("admin@test.local", "test-password");
	}

	@Test
	void redeemingAnInvitationCreatesTheAccountAndSignsItIn() {
		String secret = secretOf(createInvitation("member", null));

		ResponseEntity<Map> response = redeem(secret, "new@test.local", "new-password");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getBody()).containsEntry("email", "new@test.local").containsEntry("role", "member");
		ResponseEntity<Map> me = get("/api/internal/auth/me", cookieOf(response));
		assertThat(me.getBody()).containsEntry("email", "new@test.local").containsEntry("role", "member");
		assertThat(login("new@test.local", "new-password")).isNotBlank();
	}

	@Test
	void anInvitationCanBeRedeemedOnlyOnce() {
		String secret = secretOf(createInvitation("member", null));
		redeem(secret, "first@test.local", "first-password");

		ResponseEntity<Map> second = redeem(secret, "second@test.local", "second-password");

		assertThat(second.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(second.getBody()).containsEntry("detail", "This invitation is no longer valid.");
		assertThat(lookup(secret).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void aTakenEmailLeavesTheInvitationUsable() {
		String secret = secretOf(createInvitation("member", null));

		ResponseEntity<Map> taken = redeem(secret, "ADMIN@test.local", "another-password");

		assertThat(taken.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
		assertThat(taken.getHeaders().get(HttpHeaders.SET_COOKIE)).isNull();
		assertThat(redeem(secret, "fresh@test.local", "fresh-password").getStatusCode()).isEqualTo(HttpStatus.OK);
	}

	@Test
	void lookupRevealsOnlyTheRole() {
		String secret = secretOf(createInvitation("admin", "for Sam"));

		ResponseEntity<Map> response = lookup(secret);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getBody()).containsExactlyEntriesOf(Map.of("role", "admin"));
	}

	@Test
	void anUnknownSecretIsNoLongerValid() {
		ResponseEntity<Map> response = lookup("not-a-real-secret");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(response.getBody()).containsEntry("detail", "This invitation is no longer valid.");
	}

	@Test
	void anExpiredInvitationIsNoLongerValidAndNotListed() {
		ResponseEntity<Map> created = createInvitation("member", null);
		jdbc.sql("UPDATE invitation SET expires_at = now() - interval '1 second'").update();

		assertThat(lookup(secretOf(created)).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(redeem(secretOf(created), "late@test.local", "late-password").getStatusCode())
			.isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(list(adminCookie).getBody()).isEmpty();
	}

	@Test
	void expiresSevenDaysAfterCreation() {
		Map<String, Object> created = createInvitation("member", null).getBody();

		Duration lifetime = Duration.between(
				Instant.parse((String) created.get("created_at")),
				Instant.parse((String) created.get("expires_at")));

		assertThat(lifetime).isEqualTo(Duration.ofDays(7));
	}

	@Test
	void aRevokedInvitationIsNoLongerValidAndNotListed() {
		ResponseEntity<Map> created = createInvitation("member", null);
		long id = ((Number) created.getBody().get("id")).longValue();

		ResponseEntity<Map> revoke = rest.exchange(url(INVITATIONS + "/" + id), HttpMethod.DELETE,
				new HttpEntity<>(headers(adminCookie)), Map.class);

		assertThat(revoke.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
		assertThat(lookup(secretOf(created)).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(list(adminCookie).getBody()).isEmpty();
	}

	@Test
	void listsUsableInvitationsWithTheirNoteButNeverTheLink() {
		createInvitation("admin", "for Sam, backend team");

		List<Map<String, Object>> listed = list(adminCookie).getBody();

		assertThat(listed).singleElement().satisfies(invitation -> {
			assertThat(invitation).containsEntry("role", "admin").containsEntry("note", "for Sam, backend team");
			assertThat(invitation).doesNotContainKeys("url", "secret", "secret_hash");
		});
	}

	@Test
	void rejectsAnUnknownRole() {
		ResponseEntity<Map> response = post(INVITATIONS, Map.of("role", "owner"), adminCookie);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
	}

	@Test
	void membersCannotManageInvitations() {
		users.create("member@test.local", "member-password", "member");
		String memberCookie = login("member@test.local", "member-password");

		assertThat(post(INVITATIONS, Map.of("role", "member"), memberCookie).getStatusCode())
			.isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(get(INVITATIONS, memberCookie).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
	}

	@Test
	void deletingTheAdminWhoInvitedRevokesTheirInvitations() {
		users.create("second@test.local", "second-password", "admin");
		String secondAdminCookie = login("second@test.local", "second-password");
		ResponseEntity<Map> created = post(INVITATIONS, Map.of("role", "member"), secondAdminCookie);
		long secondAdminId = users.findByEmail("second@test.local").orElseThrow().id();

		rest.exchange(url("/api/internal/users/" + secondAdminId), HttpMethod.DELETE,
				new HttpEntity<>(headers(adminCookie)), Map.class);

		assertThat(lookup(secretOf(created)).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
	}

	private ResponseEntity<Map> lookup(String secret) {
		return post(LOOKUP, Map.of("secret", secret), null);
	}

	private ResponseEntity<List> list(String cookie) {
		return rest.exchange(url(INVITATIONS), HttpMethod.GET, new HttpEntity<>(headers(cookie)), List.class);
	}

	private ResponseEntity<Map> createInvitation(String role, String note) {
		Map<String, Object> body = new HashMap<>();
		body.put("role", role);
		body.put("note", note);
		ResponseEntity<Map> response = post(INVITATIONS, body, adminCookie);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
		return response;
	}

	private String secretOf(ResponseEntity<Map> created) {
		String url = (String) created.getBody().get("url");
		assertThat(url).startsWith(INVITE_PAGE);
		return url.substring(INVITE_PAGE.length());
	}

	private ResponseEntity<Map> redeem(String secret, String email, String password) {
		return post(REDEEM, Map.of("secret", secret, "email", email, "password", password), null);
	}

	private ResponseEntity<Map> post(String path, Object body, String cookie) {
		return rest.exchange(url(path), HttpMethod.POST, new HttpEntity<>(body, headers(cookie)), Map.class);
	}

	private ResponseEntity<Map> get(String path, String cookie) {
		return rest.exchange(url(path), HttpMethod.GET, new HttpEntity<>(headers(cookie)), Map.class);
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
