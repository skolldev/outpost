package dev.outpost.notifications;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.UserService;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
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
class NotificationChannelIntegrationTest {

	private static final String CHANNELS = "/api/internal/notifications/channels";

	@org.springframework.boot.test.web.server.LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	UserService users;

	final HttpTestClient rest = new HttpTestClient();

	long projectId;
	String adminCookie;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM notification_channel").update();
		jdbc.sql("DELETE FROM app_user WHERE email <> 'admin@test.local'").update();
		jdbc.sql("DELETE FROM project").update();
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES ('shop', 'Shop') RETURNING id")
			.query(Long.class)
			.single();
		adminCookie = login("admin@test.local", "test-password");
	}

	@Test
	void createRejectsInvalidInput() {
		assertThat(post(CHANNELS, body(Map.of("name", "", "type", "teams", "url", "https://example.com",
				"triggers", List.of("new_issue"))), adminCookie).getStatusCode())
			.isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(post(CHANNELS, body(Map.of("name", "n", "type", "carrier-pigeon", "url", "https://example.com",
				"triggers", List.of("new_issue"))), adminCookie).getStatusCode())
			.isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(post(CHANNELS, body(Map.of("name", "n", "type", "teams", "url", "not-a-url",
				"triggers", List.of("new_issue"))), adminCookie).getStatusCode())
			.isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(post(CHANNELS, body(Map.of("name", "n", "type", "teams", "url", "ftp://example.com/x",
				"triggers", List.of("new_issue"))), adminCookie).getStatusCode())
			.isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(post(CHANNELS, body(Map.of("name", "n", "type", "teams", "url", "https://example.com",
				"triggers", List.of())), adminCookie).getStatusCode())
			.isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(post(CHANNELS, body(Map.of("name", "n", "type", "teams", "url", "https://example.com",
				"triggers", List.of("deploy_started"))), adminCookie).getStatusCode())
			.isEqualTo(HttpStatus.BAD_REQUEST);
	}

	@Test
	@SuppressWarnings("unchecked")
	void crudRoundTrip() {
		ResponseEntity<Map> created = post(CHANNELS, body(Map.of("name", "Team alerts", "type", "teams",
				"url", "http://localhost:8080/hook", "triggers", List.of("new_issue", "incident_started"),
				"project_filter", List.of(projectId), "environment_filter", List.of("prod"))), adminCookie);
		assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
		Map<String, Object> body = created.getBody();
		long id = ((Number) body.get("id")).longValue();
		assertThat(body.get("name")).isEqualTo("Team alerts");
		assertThat(body.get("type")).isEqualTo("teams");
		assertThat(body.get("url")).isEqualTo("http://localhost:8080/hook");
		assertThat(body.get("enabled")).isEqualTo(true);
		assertThat((List<String>) body.get("triggers")).containsExactly("new_issue", "incident_started");
		assertThat(((List<Number>) body.get("project_filter")).stream().map(Number::longValue).toList())
			.containsExactly(projectId);
		assertThat((List<String>) body.get("environment_filter")).containsExactly("prod");

		Map<String, Object>[] listed = rest
			.exchange(url(CHANNELS), HttpMethod.GET, new HttpEntity<>(authHeaders(adminCookie)), Map[].class)
			.getBody();
		assertThat(listed).hasSize(1);
		assertThat(listed[0].get("name")).isEqualTo("Team alerts");

		ResponseEntity<Map> updated = exchange(HttpMethod.PUT, CHANNELS + "/" + id, body(Map.of(
				"name", "Ops JSON", "type", "generic_json", "url", "https://hooks.example.com/x", "enabled", false,
				"triggers", List.of("incident_resolved"), "project_filter", List.of(),
				"environment_filter", List.of())), adminCookie);
		assertThat(updated.getStatusCode()).isEqualTo(HttpStatus.OK);
		Map<String, Object> u = updated.getBody();
		assertThat(u.get("name")).isEqualTo("Ops JSON");
		assertThat(u.get("type")).isEqualTo("generic_json");
		assertThat(u.get("enabled")).isEqualTo(false);
		assertThat((List<String>) u.get("triggers")).containsExactly("incident_resolved");
		assertThat((List<Object>) u.get("project_filter")).isEmpty();
		assertThat((List<Object>) u.get("environment_filter")).isEmpty();

		assertThat(exchange(HttpMethod.PUT, CHANNELS + "/999999", body(Map.of("name", "x", "type", "teams",
				"url", "https://example.com", "triggers", List.of("new_issue"))), adminCookie).getStatusCode())
			.isEqualTo(HttpStatus.NOT_FOUND);

		assertThat(exchange(HttpMethod.DELETE, CHANNELS + "/" + id, null, adminCookie).getStatusCode())
			.isEqualTo(HttpStatus.NO_CONTENT);
		assertThat(count()).isZero();
		assertThat(exchange(HttpMethod.DELETE, CHANNELS + "/" + id, null, adminCookie).getStatusCode())
			.isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	@SuppressWarnings("unchecked")
	void updateIsAFullReplaceSoOmittedFieldsResetToCreateDefaults() {
		long id = createChannel(Map.of("name", "Team alerts", "type", "teams", "url", "https://hooks.example.com/a",
				"enabled", false, "triggers", List.of("new_issue"), "project_filter", List.of(projectId),
				"environment_filter", List.of("prod")));

		ResponseEntity<Map> replaced = exchange(HttpMethod.PUT, CHANNELS + "/" + id, body(Map.of("name", "Renamed",
				"type", "teams", "url", "https://hooks.example.com/a", "triggers", List.of("new_issue"))), adminCookie);

		assertThat(replaced.getStatusCode()).isEqualTo(HttpStatus.OK);
		Map<String, Object> r = replaced.getBody();
		assertThat(r.get("name")).isEqualTo("Renamed");
		assertThat(r.get("enabled")).isEqualTo(true);
		assertThat((List<Object>) r.get("project_filter")).isEmpty();
		assertThat((List<Object>) r.get("environment_filter")).isEmpty();
	}

	@Test
	void partialUpdateViaPatchIsNotAllowed() {
		long id = createChannel(Map.of("name", "Team alerts", "type", "teams", "url", "https://hooks.example.com/a",
				"triggers", List.of("new_issue")));

		assertThat(exchange(HttpMethod.PATCH, CHANNELS + "/" + id, body(Map.of("name", "Renamed")), adminCookie)
			.getStatusCode()).isEqualTo(HttpStatus.METHOD_NOT_ALLOWED);
		assertThat(jdbc.sql("SELECT name FROM notification_channel WHERE id = ?").param(id).query(String.class).single())
			.isEqualTo("Team alerts");
	}

	@Test
	void managementRequiresAdmin() {
		users.create("member@test.local", "member-password", "member");
		String memberCookie = login("member@test.local", "member-password");

		Map<String, Object> valid = body(Map.of("name", "n", "type", "teams", "url", "https://example.com",
				"triggers", List.of("new_issue")));
		assertThat(exchange(HttpMethod.GET, CHANNELS, null, memberCookie).getStatusCode())
			.isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(post(CHANNELS, valid, memberCookie).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(exchange(HttpMethod.PUT, CHANNELS + "/1", valid, memberCookie).getStatusCode())
			.isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(exchange(HttpMethod.DELETE, CHANNELS + "/1", null, memberCookie).getStatusCode())
			.isEqualTo(HttpStatus.FORBIDDEN);
	}

	private Map<String, Object> body(Map<String, Object> fields) {
		return new java.util.HashMap<>(fields);
	}

	private long createChannel(Map<String, Object> fields) {
		ResponseEntity<Map> created = post(CHANNELS, body(fields), adminCookie);
		assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
		return ((Number) created.getBody().get("id")).longValue();
	}

	private long count() {
		return jdbc.sql("SELECT count(*) FROM notification_channel").query(Long.class).single();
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

	private ResponseEntity<Map> post(String path, Map<String, ?> body, String cookie) {
		return exchange(HttpMethod.POST, path, body, cookie);
	}

	private ResponseEntity<Map> exchange(HttpMethod method, String path, Map<String, ?> body, String cookie) {
		return rest.exchange(url(path), method, new HttpEntity<>(body, authHeaders(cookie)), Map.class);
	}

	private String url(String path) {
		return "http://localhost:" + port + path;
	}
}
