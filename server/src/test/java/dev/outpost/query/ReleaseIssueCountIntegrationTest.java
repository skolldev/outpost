package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.ingest.IngestItem;
import dev.outpost.pipeline.ErrorPipeline;
import dev.outpost.pipeline.EventStore;
import dev.outpost.pipeline.ProcessedEvent;
import dev.outpost.retention.DataRetentionService;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.net.URI;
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
import org.springframework.web.util.UriComponentsBuilder;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class ReleaseIssueCountIntegrationTest {

	private static final String RELEASE = "shop@1.0.0";

	private static final String OTHER_RELEASE = "shop@1.1.0";

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	@Autowired
	ErrorPipeline pipeline;

	@Autowired
	EventStore store;

	@Autowired
	DataRetentionService retention;

	final HttpTestClient rest = new HttpTestClient();

	long projectId;
	long otherProjectId;
	String sessionCookie;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		projectId = newProject("shop");
		otherProjectId = newProject("warehouse");
		sessionCookie = login();
	}

	@Test
	void anIssueSeenManyTimesOnOneReleaseCountsOnce() {
		store(projectId, "boom", RELEASE);
		store(projectId, "boom", RELEASE);
		store(projectId, "boom", RELEASE);

		assertThat(issueCounts(projectId)).containsExactly(Map.entry(RELEASE, 1L));
	}

	@Test
	void everyIssueOnAReleaseIsCountedOnce() {
		store(projectId, "boom", RELEASE);
		store(projectId, "boom", RELEASE);
		store(projectId, "crash", RELEASE);
		store(projectId, "wedged", OTHER_RELEASE);

		assertThat(issueCounts(projectId)).containsOnly(Map.entry(RELEASE, 2L), Map.entry(OTHER_RELEASE, 1L));
	}

	@Test
	void aReleaseNothingHasHitCountsZero() {
		store(projectId, "boom", RELEASE);
		jdbc.sql("INSERT INTO release (project_id, version) VALUES (?, ?)")
			.param(projectId)
			.param("shop@2.0.0")
			.update();

		assertThat(issueCounts(projectId)).containsOnly(Map.entry(RELEASE, 1L), Map.entry("shop@2.0.0", 0L));
	}

	@Test
	void aRedeliveredEventDoesNotInflateTheCount() {
		ProcessedEvent event = process(projectId, "boom", RELEASE, Instant.now().minusSeconds(60));
		store.store(List.of(event));
		store.store(List.of(event));
		store.store(List.of(event, event));

		assertThat(eventRows()).isEqualTo(1);
		assertThat(issueCounts(projectId)).containsExactly(Map.entry(RELEASE, 1L));
	}

	@Test
	void countsAreScopedToTheProjectThatAsked() {
		store(projectId, "boom", RELEASE);
		store(projectId, "crash", RELEASE);
		store(otherProjectId, "stuck", RELEASE);

		assertThat(issueCounts(projectId)).containsExactly(Map.entry(RELEASE, 2L));
		assertThat(issueCounts(otherProjectId)).containsExactly(Map.entry(RELEASE, 1L));
	}

	@Test
	void aReleaseWhoseEventsExpiredCountsZeroAgain() {
		Instant old = Instant.now().minus(20, ChronoUnit.DAYS);
		store.store(List.of(process(projectId, "boom", RELEASE, old)));
		store(projectId, "boom", OTHER_RELEASE);
		assertThat(issueCounts(projectId)).containsOnly(Map.entry(RELEASE, 1L), Map.entry(OTHER_RELEASE, 1L));

		retention.cleanup(Instant.now().minus(10, ChronoUnit.DAYS));

		assertThat(jdbc.sql("SELECT count(*) FROM issue").query(Long.class).single())
			.as("the issue outlives the sweep — its recent event is still there")
			.isEqualTo(1);
		assertThat(issueCounts(projectId)).containsOnly(Map.entry(RELEASE, 0L), Map.entry(OTHER_RELEASE, 1L));
	}

	@Test
	void aBlankReleaseIsNotListed() {
		store(projectId, "boom", "");
		store(projectId, "boom", RELEASE);

		assertThat(eventRows()).isEqualTo(2);
		assertThat(issueCounts(projectId)).containsExactly(Map.entry(RELEASE, 1L));
	}

	@Test
	void oneReleaseIsReadWithItsOwnProjectsIssueCount() {
		store(projectId, "boom", RELEASE);
		store(projectId, "crash", RELEASE);
		store(projectId, "wedged", OTHER_RELEASE);
		store(otherProjectId, "stuck", RELEASE);

		ResponseEntity<Map> response = release(projectId, RELEASE);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		Map<String, Object> body = cast(response.getBody());
		assertThat(body).containsEntry("version", RELEASE)
			.containsEntry("issue_count", 2)
			.containsEntry("bundle_count", 0)
			.containsEntry("artifact_count", 0)
			.containsKeys("id", "created_at");
	}

	@Test
	void aReleaseWhoseVersionHoldsASlashIsRead() {
		store(projectId, "boom", "shop/web@1.0.0+build.7");

		ResponseEntity<Map> response = release(projectId, "shop/web@1.0.0+build.7");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		Map<String, Object> body = cast(response.getBody());
		assertThat(body).containsEntry("version", "shop/web@1.0.0+build.7").containsEntry("issue_count", 1);
	}

	@Test
	void aReleaseAnotherProjectHasIsNotFoundInThisOne() {
		store(otherProjectId, "stuck", RELEASE);

		assertThat(release(projectId, RELEASE).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void theCountEqualsTheIssuesTheReleaseFilterListsWhateverTheirStatusOrEnvironment() {
		store(projectId, "boom", RELEASE, "production");
		store(projectId, "boom", OTHER_RELEASE, "staging");
		store(projectId, "crash", RELEASE, "production");
		store(projectId, "wedged", RELEASE, "staging");
		store(projectId, "stuck", OTHER_RELEASE, "production");
		store(otherProjectId, "elsewhere", RELEASE, "production");
		setStatus("crash", "resolved");
		setStatus("wedged", "muted");

		List<String> listed = issueTitlesOn(projectId, RELEASE);

		assertThat(listed).hasSize(3)
			.anySatisfy(title -> assertThat(title).contains("boom"))
			.anySatisfy(title -> assertThat(title).contains("crash"))
			.anySatisfy(title -> assertThat(title).contains("wedged"));
		assertThat(issueCounts(projectId)).contains(Map.entry(RELEASE, 3L));
		assertThat(release(projectId, RELEASE).getBody()).containsEntry("issue_count", 3);
	}

	@Test
	void oneReleaseCountsItsIssuesInTheEnvironmentsAskedFor() {
		store(projectId, "boom", RELEASE, "production");
		store(projectId, "boom", RELEASE, "staging");
		store(projectId, "crash", RELEASE, "staging");
		store(projectId, "wedged", RELEASE, "canary");
		store(projectId, "stuck", OTHER_RELEASE, "production");

		assertThat(issueCountIn("production")).isEqualTo(1);
		assertThat(issueCountIn("staging")).isEqualTo(2);
		assertThat(issueCountIn("production", "staging")).isEqualTo(2);
		assertThat(issueCountIn("production", "canary")).isEqualTo(2);
		assertThat(issueCountIn("qa")).isZero();
		assertThat(issueCountIn()).isEqualTo(3);
		assertThat(issueCounts(projectId)).contains(Map.entry(RELEASE, 3L));
	}

	private int issueCountIn(String... environments) {
		UriComponentsBuilder uri = UriComponentsBuilder.fromUriString(url("/api/internal/releases/release"))
			.queryParam("project", projectId)
			.queryParam("version", RELEASE);
		for (String environment : environments) {
			uri.queryParam("environment", environment);
		}
		ResponseEntity<Map> response = rest.exchange(uri.encode().build().toUri(), HttpMethod.GET,
				new HttpEntity<>(sessionHeaders()), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return (Integer) response.getBody().get("issue_count");
	}

	@Test
	void theArtifactsOfAReleaseWhoseVersionHoldsASlashAreListed() {
		String version = "shop/web@1.0.0+build.7";
		store(projectId, "boom", version);
		long bundle = jdbc.sql("INSERT INTO artifact_bundle (checksum, raw) VALUES (?, ?) RETURNING id")
			.param(UUID.randomUUID().toString())
			.param(new byte[0])
			.query(Long.class)
			.single();
		jdbc.sql("INSERT INTO artifact_bundle_release (bundle_id, project_id, release) VALUES (?, ?, ?)")
			.param(bundle)
			.param(projectId)
			.param(version)
			.update();
		jdbc.sql("""
				INSERT INTO artifact (bundle_id, debug_id, artifact_type, file_path, content)
				VALUES (?, ?, 'source_map', '~/main.js.map', ?)
				""").param(bundle).param(UUID.randomUUID().toString()).param(new byte[] { 1, 2, 3 }).update();

		ResponseEntity<List> response = rest.exchange(releaseUri("/api/internal/releases/release/artifacts", projectId, version),
				HttpMethod.GET, new HttpEntity<>(sessionHeaders()), List.class);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		List<Map<String, Object>> artifacts = cast(response.getBody());
		assertThat(artifacts).singleElement()
			.satisfies(artifact -> assertThat(artifact).containsEntry("file_path", "~/main.js.map")
				.containsEntry("size_bytes", 3));
	}

	private List<String> issueTitlesOn(long project, String version) {
		URI uri = UriComponentsBuilder.fromUriString(url("/api/internal/issues"))
			.queryParam("project", project)
			.queryParam("status", "")
			.queryParam("release", "{version}")
			.encode()
			.buildAndExpand(version)
			.toUri();
		ResponseEntity<Map> response = rest.exchange(uri, HttpMethod.GET, new HttpEntity<>(sessionHeaders()), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		List<Map<String, Object>> issues = cast(response.getBody().get("issues"));
		return issues.stream().map(issue -> (String) issue.get("title")).toList();
	}

	private void setStatus(String exceptionType, String status) {
		int updated = jdbc.sql("UPDATE issue SET status = ? WHERE project_id = ? AND title LIKE ?")
			.param(status)
			.param(projectId)
			.param(exceptionType + "%")
			.update();
		assertThat(updated).isEqualTo(1);
	}

	private HttpHeaders sessionHeaders() {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		return headers;
	}

	private URI releaseUri(String path, long project, String version) {
		return UriComponentsBuilder.fromUriString(url(path))
			.queryParam("project", project)
			.queryParam("version", "{version}")
			.encode()
			.buildAndExpand(version)
			.toUri();
	}

	private ResponseEntity<Map> release(long project, String version) {
		return rest.exchange(releaseUri("/api/internal/releases/release", project, version), HttpMethod.GET,
				new HttpEntity<>(sessionHeaders()), Map.class);
	}

	private List<Map.Entry<String, Long>> issueCounts(long project) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<List> response = rest.exchange(url("/api/internal/releases?project=" + project), HttpMethod.GET,
				new HttpEntity<>(headers), List.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		List<Map<String, Object>> rows = cast(response.getBody());
		return rows.stream()
			.map(row -> Map.entry((String) row.get("version"), ((Number) row.get("issue_count")).longValue()))
			.toList();
	}

	private void store(long project, String exceptionType, String release) {
		store(project, exceptionType, release, "production");
	}

	private void store(long project, String exceptionType, String release, String environment) {
		store.store(List.of(process(project, exceptionType, release, Instant.now().minusSeconds(60), environment)));
	}

	private ProcessedEvent process(long project, String exceptionType, String release, Instant timestamp) {
		return process(project, exceptionType, release, timestamp, "production");
	}

	private ProcessedEvent process(long project, String exceptionType, String release, Instant timestamp,
			String environment) {
		String json = """
				{"event_id":"%s","timestamp":"%s","platform":"javascript","level":"error",\
				"environment":"%s","release":"%s",\
				"exception":{"values":[{"type":"%s","value":"boom","stacktrace":{"frames":[\
				{"filename":"http://localhost:4200/main.js","function":"handleClick","in_app":true,"lineno":13}\
				]}}]}}""".formatted(UUID.randomUUID().toString().replace("-", ""), timestamp, environment, release,
						exceptionType);
		return pipeline.process(new IngestItem.ErrorEvent(project, Instant.now(), mapper.readTree(json), List.of()));
	}

	private long newProject(String slug) {
		return jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param(slug)
			.param(slug)
			.query(Long.class)
			.single();
	}

	private long eventRows() {
		return jdbc.sql("SELECT count(*) FROM event").query(Long.class).single();
	}

	private String login() {
		return TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	@SuppressWarnings("unchecked")
	private <T> T cast(Object value) {
		return (T) value;
	}

	private String url(String path) {
		return "http://localhost:" + port + path;
	}

}
