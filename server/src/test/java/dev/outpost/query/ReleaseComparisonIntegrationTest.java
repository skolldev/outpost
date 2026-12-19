package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.ingest.IngestItem;
import dev.outpost.pipeline.ErrorPipeline;
import dev.outpost.pipeline.EventStore;
import dev.outpost.retention.DataRetentionSettings;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.AfterEach;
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
class ReleaseComparisonIntegrationTest {

	private static final String OLDEST = "shop@1.0.0";

	private static final String BASELINE = "shop@1.1.0";

	private static final String RELEASE = "shop@1.2.0";

	private static final Instant NOW = Instant.now().truncatedTo(ChronoUnit.SECONDS);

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
	DataRetentionSettings retention;

	final HttpTestClient rest = new HttpTestClient();

	long projectId;

	long otherProjectId;

	String sessionCookie;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		jdbc.sql("DELETE FROM setting WHERE key LIKE 'data_retention%'").update();
		projectId = newProject("shop");
		otherProjectId = newProject("warehouse");
		sessionCookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	@AfterEach
	void leaveRetentionAsOtherClassesExpectIt() {
		jdbc.sql("DELETE FROM setting WHERE key LIKE 'data_retention%'").update();
	}

	@Test
	void eachIssueOnTheReleaseIsNewReturningOrOngoingAndTheRestOfTheBaselineIsNotSeen() {
		seedThreeReleases();

		Map<String, Object> comparison = compare(Map.of());

		assertThat(comparison).containsEntry("version", RELEASE).containsEntry("baseline", BASELINE);
		assertThat(categories(comparison)).containsOnly(Map.entry("fresh", "new"), Map.entry("back", "returning"),
				Map.entry("steady", "ongoing"), Map.entry("reopened", "ongoing"), Map.entry("staged", "ongoing"),
				Map.entry("early-in-staging", "new"), Map.entry("gone", "not_seen"));
		assertThat(counts(comparison)).containsOnly(Map.entry("new", 2), Map.entry("returning", 1),
				Map.entry("ongoing", 3), Map.entry("no_earlier_events_retained", 0), Map.entry("not_seen", 1));
	}

	@Test
	void theComparisonFollowsTheEnvironmentFilter() {
		seedThreeReleases();

		Map<String, Object> comparison = compare(Map.of("environment", "production"));

		assertThat(categories(comparison)).containsOnly(Map.entry("fresh", "new"), Map.entry("back", "returning"),
				Map.entry("steady", "ongoing"), Map.entry("reopened", "ongoing"), Map.entry("staged", "returning"),
				Map.entry("early-in-staging", "new"), Map.entry("gone", "not_seen"));
	}

	@Test
	void anEnvironmentTheReleaseHasNoIssuesInListsOnlyWhatTheBaselineHadThere() {
		seedThreeReleases();
		store("staging-only", RELEASE, "staging", hoursAgo(1));

		Map<String, Object> comparison = compare(Map.of("environment", "staging"));

		assertThat(categories(comparison)).containsOnly(Map.entry("early-in-staging", "new"),
				Map.entry("staging-only", "new"), Map.entry("staged", "not_seen"));
	}

	@Test
	void theReaderCanPickAnotherBaseline() {
		seedThreeReleases();

		Map<String, Object> comparison = compare(Map.of("baseline", OLDEST));

		assertThat(comparison).containsEntry("baseline", OLDEST);
		assertThat(categories(comparison)).containsOnly(Map.entry("fresh", "new"), Map.entry("back", "ongoing"),
				Map.entry("steady", "returning"), Map.entry("reopened", "returning"), Map.entry("staged", "returning"),
				Map.entry("early-in-staging", "new"));
	}

	@Test
	void theDefaultBaselineIsTheReleaseFirstSeenImmediatelyBeforeInTheChosenEnvironments() {
		seedThreeReleases();
		store("canary-crash", OLDEST, "canary", daysAgo(9));
		store("canary-crash", RELEASE, "canary", hoursAgo(1));

		assertThat(compare(Map.of())).containsEntry("baseline", BASELINE);
		assertThat(compare(Map.of("environment", "canary"))).containsEntry("baseline", OLDEST);
		assertThat(baselines(compare(Map.of("environment", "canary")))).containsExactly(OLDEST);
		assertThat(baselines(compare(Map.of()))).containsExactly(BASELINE, OLDEST);
	}

	@Test
	void aReleaseWithNoEarlierReleaseHasNoBaselineAndNoCategories() {
		seedThreeReleases();

		Map<String, Object> comparison = compare(OLDEST, Map.of());

		assertThat(comparison).containsEntry("version", OLDEST).containsEntry("baseline", null);
		assertThat(issues(comparison)).isEmpty();
		assertThat(baselines(comparison)).containsExactly(RELEASE, BASELINE);
		assertThat(counts(comparison).values()).containsOnly(0);
		assertThat(evidence(comparison.get("on_release"))).containsEntry("event_count", 1);
	}

	@Test
	void aReleaseWithNoTelemetryCannotBeABaseline() {
		seedThreeReleases();
		jdbc.sql("INSERT INTO release (project_id, version) VALUES (?, 'uploaded-only')").param(projectId).update();
		store("elsewhere", "warehouse@9", "production", daysAgo(4), otherProjectId);

		assertThat(baselines(compare(Map.of()))).containsExactly(BASELINE, OLDEST);
		assertThat(status(Map.of("baseline", "uploaded-only"))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(Map.of("baseline", "warehouse@9"))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(Map.of("baseline", RELEASE))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(Map.of("baseline", OLDEST))).isEqualTo(HttpStatus.OK);
	}

	@Test
	void aBaselineWithNoTelemetryInTheChosenEnvironmentsIsRefused() {
		seedThreeReleases();
		store("canary-crash", RELEASE, "canary", hoursAgo(1));

		assertThat(status(Map.of("baseline", BASELINE, "environment", "canary"))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(exchange(RELEASE, Map.of("baseline", BASELINE, "environment", "canary")).getBody()).containsEntry(
				"detail", "baseline must be another Release of this Project that has telemetry in the chosen Environments");
		assertThat(exchange(RELEASE, Map.of("baseline", "never-sent")).getBody()).containsEntry("detail",
				"baseline must be another Release of this Project that has telemetry");
		assertThat(status(Map.of("baseline", BASELINE, "environment", "production"))).isEqualTo(HttpStatus.OK);
	}

	@Test
	void aReleaseOfAnotherProjectIsNotFound() {
		seedThreeReleases();
		store("elsewhere", "warehouse@9", "production", daysAgo(4), otherProjectId);

		assertThat(status("warehouse@9", Map.of())).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(status(RELEASE, Map.of())).isEqualTo(HttpStatus.OK);
	}

	@Test
	void volumeIsEachReleasesEventCountBesideItsFirstAndLastEvent() {
		store("steady", BASELINE, "production", daysAgo(6));
		store("steady", BASELINE, "production", daysAgo(5));
		store("steady", BASELINE, "staging", daysAgo(4));
		store("steady", RELEASE, "production", hoursAgo(3));
		store("steady", RELEASE, "production", hoursAgo(2));
		store("steady", RELEASE, "production", hoursAgo(1));
		store("fresh", RELEASE, "production", hoursAgo(4));

		Map<String, Object> comparison = compare(Map.of("environment", "production"));

		Map<String, Object> steady = issue(comparison, "steady");
		assertThat(evidence(steady.get("on_release"))).containsEntry("event_count", 3)
			.containsEntry("first_seen", hoursAgo(3).toString())
			.containsEntry("last_seen", hoursAgo(1).toString());
		assertThat(evidence(steady.get("on_baseline"))).containsEntry("event_count", 2)
			.containsEntry("first_seen", daysAgo(6).toString())
			.containsEntry("last_seen", daysAgo(5).toString());
		assertThat(issue(comparison, "fresh")).containsEntry("on_baseline", null);
		assertThat(evidence(comparison.get("on_release"))).containsEntry("event_count", 4)
			.containsEntry("first_seen", hoursAgo(4).toString())
			.containsEntry("last_seen", hoursAgo(1).toString());
		assertThat(evidence(comparison.get("on_baseline"))).containsEntry("event_count", 2)
			.containsEntry("first_seen", daysAgo(6).toString())
			.containsEntry("last_seen", daysAgo(5).toString());
		assertThat(evidence(compare(Map.of()).get("on_baseline"))).containsEntry("event_count", 3)
			.containsEntry("last_seen", daysAgo(4).toString());
	}

	@Test
	void anIssueWithNoEarlierEventsIsNotCalledNewOnceRetentionHasReachedPastTheBaseline() {
		store("back", OLDEST, "production", daysAgo(45));
		store("steady", BASELINE, "production", daysAgo(40));
		store("back", RELEASE, "production", hoursAgo(2));
		store("steady", RELEASE, "production", hoursAgo(2));
		store("fresh", RELEASE, "production", hoursAgo(1));
		retention.save(true, 30);

		Map<String, Object> comparison = compare(Map.of());

		assertThat(categories(comparison)).containsOnly(Map.entry("fresh", "no_earlier_events_retained"),
				Map.entry("back", "returning"), Map.entry("steady", "ongoing"));
		assertThat(counts(comparison)).containsEntry("no_earlier_events_retained", 1).containsEntry("new", 0);
	}

	@Test
	void anIssueWithNoEarlierEventsIsNewWhileEverythingSinceTheBaselineIsRetained() {
		store("steady", BASELINE, "production", daysAgo(40));
		store("fresh", RELEASE, "production", hoursAgo(1));

		assertThat(categories(compare(Map.of()))).containsEntry("fresh", "new");

		retention.save(true, 60);

		assertThat(categories(compare(Map.of()))).containsEntry("fresh", "new");

		retention.save(false, 30);

		assertThat(categories(compare(Map.of()))).containsEntry("fresh", "new");
	}

	@Test
	void eachCategoryListsItsIssuesWithTheMostEventsFirstAndCountsThemAll() {
		store("steady", BASELINE, "production", daysAgo(5));
		IntStream.rangeClosed(1, ReleaseController.ISSUES_PER_CATEGORY + 1)
			.forEach(i -> store("fresh-" + i, RELEASE, "production", hoursAgo(2)));
		store("fresh-7", RELEASE, "production", hoursAgo(1));

		Map<String, Object> comparison = compare(Map.of());

		assertThat(counts(comparison)).containsEntry("new", ReleaseController.ISSUES_PER_CATEGORY + 1);
		assertThat(issues(comparison)).hasSize(ReleaseController.ISSUES_PER_CATEGORY + 1);
		assertThat(titleOf(issues(comparison).getFirst())).isEqualTo("fresh-7");
		assertThat(categories(comparison)).containsEntry("steady", "not_seen");
	}

	private void seedThreeReleases() {
		store("back", OLDEST, "production", daysAgo(10));
		store("steady", BASELINE, "production", daysAgo(6));
		store("reopened", BASELINE, "production", daysAgo(6));
		store("gone", BASELINE, "production", daysAgo(5));
		store("staged", BASELINE, "staging", daysAgo(5));
		store("early-in-staging", RELEASE, "staging", daysAgo(1));
		store("early-in-staging", RELEASE, "production", hoursAgo(1));
		store("fresh", RELEASE, "production", hoursAgo(3));
		store("back", RELEASE, "production", hoursAgo(3));
		store("steady", RELEASE, "production", hoursAgo(2));
		store("reopened", RELEASE, "production", hoursAgo(2));
		store("staged", RELEASE, "production", hoursAgo(2));
		jdbc.sql("UPDATE issue SET status = 'resolved' WHERE title LIKE 'reopened%'").update();
	}

	private static Instant hoursAgo(int hours) {
		return NOW.minus(hours, ChronoUnit.HOURS);
	}

	private static Instant daysAgo(int days) {
		return NOW.minus(days, ChronoUnit.DAYS);
	}

	private Map<String, String> categories(Map<String, Object> comparison) {
		Map<String, String> categories = new LinkedHashMap<>();
		issues(comparison).forEach(issue -> categories.put(titleOf(issue), (String) issue.get("category")));
		return categories;
	}

	private Map<String, Object> issue(Map<String, Object> comparison, String exceptionType) {
		return issues(comparison).stream().filter(issue -> titleOf(issue).equals(exceptionType)).findFirst().orElseThrow();
	}

	private static String titleOf(Map<String, Object> issue) {
		String title = (String) issue.get("title");
		return title.substring(0, title.indexOf(':'));
	}

	@SuppressWarnings("unchecked")
	private static List<Map<String, Object>> issues(Map<String, Object> comparison) {
		return (List<Map<String, Object>>) comparison.get("issues");
	}

	@SuppressWarnings("unchecked")
	private static Map<String, Integer> counts(Map<String, Object> comparison) {
		return (Map<String, Integer>) comparison.get("counts");
	}

	@SuppressWarnings("unchecked")
	private static Map<String, Object> evidence(Object evidence) {
		return (Map<String, Object>) evidence;
	}

	@SuppressWarnings("unchecked")
	private static List<String> baselines(Map<String, Object> comparison) {
		return ((List<Map<String, Object>>) comparison.get("baselines")).stream()
			.map(baseline -> (String) baseline.get("version"))
			.toList();
	}

	private Map<String, Object> compare(Map<String, String> params) {
		return compare(RELEASE, params);
	}

	@SuppressWarnings("unchecked")
	private Map<String, Object> compare(String version, Map<String, String> params) {
		ResponseEntity<Map> response = exchange(version, params);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return response.getBody();
	}

	private HttpStatus status(Map<String, String> params) {
		return status(RELEASE, params);
	}

	private HttpStatus status(String version, Map<String, String> params) {
		return HttpStatus.valueOf(exchange(version, params).getStatusCode().value());
	}

	private ResponseEntity<Map> exchange(String version, Map<String, String> params) {
		UriComponentsBuilder uri = UriComponentsBuilder
			.fromUriString("http://localhost:" + port + "/api/internal/releases/release/comparison")
			.queryParam("project", projectId)
			.queryParam("version", version);
		params.forEach(uri::queryParam);
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		return rest.exchange(uri.encode().build().toUri(), HttpMethod.GET, new HttpEntity<>(headers), Map.class);
	}

	private void store(String exceptionType, String release, String environment, Instant timestamp) {
		store(exceptionType, release, environment, timestamp, projectId);
	}

	private void store(String exceptionType, String release, String environment, Instant timestamp, long project) {
		String json = """
				{"event_id":"%s","timestamp":"%s","platform":"javascript","level":"error",\
				"environment":"%s","release":"%s",\
				"exception":{"values":[{"type":"%s","value":"boom","stacktrace":{"frames":[\
				{"filename":"http://localhost:4200/main.js","function":"handleClick","in_app":true,"lineno":13}\
				]}}]}}""".formatted(UUID.randomUUID().toString().replace("-", ""), timestamp, environment, release,
						exceptionType);
		store.store(List
			.of(pipeline.process(new IngestItem.ErrorEvent(project, timestamp, mapper.readTree(json), List.of()))));
	}

	private long newProject(String slug) {
		return jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param(slug)
			.param(slug)
			.query(Long.class)
			.single();
	}

}
