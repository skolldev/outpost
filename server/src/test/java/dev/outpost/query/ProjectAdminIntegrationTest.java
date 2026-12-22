package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.HttpTestClient;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class ProjectAdminIntegrationTest {

	private static final String PROJECTS = "/api/internal/projects";

	@LocalServerPort
	int port;

	final HttpTestClient rest = new HttpTestClient();

	String adminCookie;

	String suffix;

	@BeforeEach
	void setUp() {
		adminCookie = login();
		suffix = UUID.randomUUID().toString().substring(0, 8);
	}

	@Test
	void createsAProjectWithTheGivenName() {
		ResponseEntity<Map> response = create("shop-" + suffix, "Shop Frontend " + suffix);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
		assertThat(response.getBody()).containsEntry("slug", "shop-" + suffix)
			.containsEntry("name", "Shop Frontend " + suffix);
	}

	@Test
	void trimsTheNameAndFallsBackToTheSlugWhenItIsBlank() {
		assertThat(create("padded-" + suffix, "  Padded " + suffix + "  ").getBody())
			.containsEntry("name", "Padded " + suffix);
		assertThat(create("blank-" + suffix, "   ").getBody()).containsEntry("name", "blank-" + suffix);
	}

	@Test
	void rejectsANameLongerThanSixtyFourCharacters() {
		ResponseEntity<Map> response = create("long-" + suffix, "x".repeat(65));

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(response.getBody()).containsEntry("detail", "Name must be at most 64 characters.");
	}

	@Test
	void renamesAProjectWithoutChangingItsSlug() {
		long id = idOf(create("rename-" + suffix, "Before " + suffix));

		ResponseEntity<Map> response = rename(id, "  After " + suffix + " ");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getBody()).containsEntry("name", "After " + suffix)
			.containsEntry("slug", "rename-" + suffix);
	}

	@Test
	void updateAppliesOnlyTheFieldsPresentInTheBody() {
		long id = idOf(create("partial-" + suffix, "Before " + suffix, "python"));

		assertThat(patch(id, Map.of("name", "After " + suffix)).getBody()).containsEntry("name", "After " + suffix)
			.containsEntry("platform", "python");
		assertThat(patch(id, Map.of("platform", "go")).getBody()).containsEntry("name", "After " + suffix)
			.containsEntry("platform", "go");
	}

	@Test
	void rejectsRenamingToABlankName() {
		long id = idOf(create("blank-rename-" + suffix, "Kept " + suffix));

		ResponseEntity<Map> response = rename(id, "   ");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(response.getBody()).containsEntry("detail", "Name must not be blank.")
			.containsEntry("field", "name");
	}

	@Test
	void rejectsRenamingToANameLongerThanSixtyFourCharacters() {
		long id = idOf(create("long-rename-" + suffix, "Kept " + suffix));

		assertThat(rename(id, "y".repeat(65)).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
	}

	@Test
	void rejectsADuplicateSlugAsAConflictOnTheSlug() {
		create("taken-" + suffix, "First " + suffix);

		ResponseEntity<Map> response = create("taken-" + suffix, "Second " + suffix);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
		assertThat(response.getBody()).containsEntry("detail", "A project with this slug already exists.")
			.containsEntry("field", "slug");
	}

	@Test
	void rejectsANameThatDiffersOnlyInLetterCaseAsAConflictOnTheName() {
		create("first-" + suffix, "Checkout " + suffix);

		ResponseEntity<Map> response = create("second-" + suffix, "CHECKOUT " + suffix);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
		assertThat(response.getBody()).containsEntry("detail", "A project with this name already exists.")
			.containsEntry("field", "name");
	}

	@Test
	void rejectsRenamingToAnotherProjectsName() {
		create("owner-" + suffix, "Billing " + suffix);
		long id = idOf(create("renamer-" + suffix, "Renamer " + suffix));

		ResponseEntity<Map> response = rename(id, "billing " + suffix);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
		assertThat(response.getBody()).containsEntry("field", "name");
	}

	@Test
	@SuppressWarnings("unchecked")
	void listsProjectsByNameIgnoringLetterCase() {
		create("a-" + suffix, "zebra " + suffix);
		create("z-" + suffix, "Apple " + suffix);
		create("m-" + suffix, "mango " + suffix);

		ResponseEntity<List> response = rest.exchange(url(PROJECTS), HttpMethod.GET, new HttpEntity<>(authHeaders()),
				List.class);

		List<String> ours = ((List<Map<String, Object>>) response.getBody()).stream()
			.map(project -> (String) project.get("name"))
			.filter(name -> name.endsWith(suffix))
			.toList();
		assertThat(ours).containsExactly("Apple " + suffix, "mango " + suffix, "zebra " + suffix);
	}

	@Test
	@SuppressWarnings("unchecked")
	void aProjectKeyCarriesTheOtlpEndpointBesideItsDsn() {
		long id = idOf(create("otlp-" + suffix, "OTLP " + suffix));

		ResponseEntity<List> response = rest.exchange(url(PROJECTS + "/" + id + "/keys"), HttpMethod.GET,
				new HttpEntity<>(authHeaders()), List.class);

		assertThat((List<Map<String, Object>>) response.getBody()).singleElement()
			.satisfies(key -> assertThat(key).containsEntry("otlp_endpoint",
					"https://errors.example.test/outpost/api/" + id + "/integration/otlp")
				.doesNotContainKey("otlp_logs_endpoint"));
	}

	@Test
	void addsASecondKeyToAProject() {
		long id = idOf(create("second-key-" + suffix, "Second key " + suffix));

		ResponseEntity<Map> response = addKey(id);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
		assertThat(((Number) response.getBody().get("project_id")).longValue()).isEqualTo(id);
	}

	@Test
	void addingAKeyToAProjectThatDoesNotExistIsNotFound() {
		ResponseEntity<Map> response = addKey(Long.MAX_VALUE);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(response.getBody()).isEqualTo(Map.of("detail", "This project no longer exists."));
	}

	private ResponseEntity<Map> addKey(long id) {
		return rest.exchange(url(PROJECTS + "/" + id + "/keys"), HttpMethod.POST, new HttpEntity<>(authHeaders()),
				Map.class);
	}

	private ResponseEntity<Map> rename(long id, String name) {
		return patch(id, Map.of("name", name));
	}

	private ResponseEntity<Map> patch(long id, Map<String, Object> body) {
		return rest.exchange(url(PROJECTS + "/" + id), HttpMethod.PATCH, new HttpEntity<>(body, authHeaders()),
				Map.class);
	}

	private long idOf(ResponseEntity<Map> created) {
		assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
		return ((Number) created.getBody().get("id")).longValue();
	}

	private ResponseEntity<Map> create(String slug, String name) {
		return create(slug, name, null);
	}

	private ResponseEntity<Map> create(String slug, String name, String platform) {
		Map<String, Object> body = new HashMap<>();
		body.put("slug", slug);
		body.put("name", name);
		body.put("platform", platform);
		return rest.exchange(url(PROJECTS), HttpMethod.POST, new HttpEntity<>(body, authHeaders()), Map.class);
	}

	private String login() {
		ResponseEntity<Map> response = rest.postForEntity(url("/api/internal/auth/login"),
				Map.of("email", "admin@test.local", "password", "test-password"), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return response.getHeaders().getFirst(HttpHeaders.SET_COOKIE).split(";")[0];
	}

	private HttpHeaders authHeaders() {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, adminCookie);
		headers.setContentType(MediaType.APPLICATION_JSON);
		return headers;
	}

	private String url(String path) {
		return "http://localhost:" + port + path;
	}
}
