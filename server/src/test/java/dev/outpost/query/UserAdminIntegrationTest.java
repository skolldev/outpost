package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.UserService;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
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
@ExtendWith(OutputCaptureExtension.class)
class UserAdminIntegrationTest {

	private static final String USERS = "/api/internal/users";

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
		jdbc.sql("DELETE FROM app_user WHERE email <> 'admin@test.local'").update();
		adminCookie = login("admin@test.local", "test-password");
	}

	@Test
	void deletesAMemberWhileOneAdminRemains() {
		long memberId = createUser("member@test.local", "member-password", "member");

		assertThat(delete(USERS + "/" + memberId, adminCookie).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);

		assertThat(emails(list())).containsExactly("admin@test.local");
	}

	@Test
	void rejectsSelfDeletion() {
		long adminId = idOf(list(), "admin@test.local");

		ResponseEntity<Map> response = delete(USERS + "/" + adminId, adminCookie);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
		assertThat(response.getBody()).containsEntry("detail", "You cannot delete your own account.");
		assertThat(emails(list())).contains("admin@test.local");
	}

	@Test
	void rejectsDeletingTheLastAdmin() {
		long secondAdminId = createUser("second@test.local", "second-password", "admin");
		String secondAdminCookie = login("second@test.local", "second-password");
		long bootstrapAdminId = idOf(list(), "admin@test.local");

		assertThat(delete(USERS + "/" + secondAdminId, adminCookie).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);

		ResponseEntity<Map> response = delete(USERS + "/" + bootstrapAdminId, secondAdminCookie);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
		assertThat(response.getBody()).containsEntry("detail", "You cannot delete the last remaining admin.");
		assertThat(emails(list())).containsExactly("admin@test.local");
	}

	@Test
	void outpostUsersCanNoLongerBeCreatedWithAnAdminChosenPassword() {
		ResponseEntity<Map> response = rest.exchange(url(USERS), HttpMethod.POST,
				new HttpEntity<>(Map.of("email", "member@test.local", "password", "member-password", "role", "member"),
						authHeaders(adminCookie)),
				Map.class);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.METHOD_NOT_ALLOWED);
		assertThat(emails(list())).containsExactly("admin@test.local");
	}

	@Test
	void returnsNotFoundForAnUnknownId() {
		assertThat(delete(USERS + "/999999", adminCookie).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void theLogNamesWhoDeletedWhomByIdAndNeverByEmail(CapturedOutput output) {
		long memberId = createUser("logged-member@test.local", "member-password", "member");
		long adminId = idOf(list(), "admin@test.local");

		delete(USERS + "/" + memberId, adminCookie);

		assertThat(output.getAll())
			.contains("user " + memberId + " with role member deleted by user " + adminId)
			.doesNotContain("logged-member@test.local");
	}

	@Test
	void repeatedWrongPasswordsForAnAccountAreOneLineWithoutTheEmail(CapturedOutput output) {
		long memberId = createUser("guessed@test.local", "member-password", "member");

		for (int i = 0; i < 3; i++) {
			ResponseEntity<Map> refused = rest.postForEntity(url("/api/internal/auth/login"),
					Map.of("email", "guessed@test.local", "password", "private-guess"), Map.class);
			assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
			assertThat(refused.getBody()).isEqualTo(Map.of("detail", "invalid credentials"));
		}

		assertThat(output.getAll()).containsOnlyOnce("sign-in refused for user " + memberId + ": wrong password")
			.doesNotContain("guessed@test.local")
			.doesNotContain("private-guess");
	}

	private long createUser(String email, String password, String role) {
		return users.create(email, password, role).id();
	}

	@SuppressWarnings("unchecked")
	private List<Map<String, Object>> list() {
		ResponseEntity<List> response = rest.exchange(url(USERS), HttpMethod.GET,
				new HttpEntity<>(authHeaders(adminCookie)), List.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return response.getBody();
	}

	private List<String> emails(List<Map<String, Object>> users) {
		return users.stream().map(user -> (String) user.get("email")).toList();
	}

	private long idOf(List<Map<String, Object>> users, String email) {
		return users.stream()
			.filter(user -> email.equals(user.get("email")))
			.map(user -> ((Number) user.get("id")).longValue())
			.findFirst()
			.orElseThrow();
	}

	private ResponseEntity<Map> delete(String path, String cookie) {
		return rest.exchange(url(path), HttpMethod.DELETE, new HttpEntity<>(authHeaders(cookie)), Map.class);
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
}
