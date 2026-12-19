package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.ingest.IngestItem;
import dev.outpost.pipeline.ErrorPipeline;
import dev.outpost.pipeline.EventStore;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.McpTestClient;
import dev.outpost.support.TestSessions;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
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
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class ReleaseEnvironmentFilterIntegrationTest {

	private static final String X = "shop@1.0.0";

	private static final String Y = "shop@1.1.0";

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

	final HttpTestClient rest = new HttpTestClient();

	McpTestClient mcp;

	String token;

	long projectId;

	String sessionCookie;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		jdbc.sql("DELETE FROM api_token").update();
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES ('shop', 'Shop') RETURNING id")
			.query(Long.class)
			.single();
		sessionCookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
		token = ApiTokenRows.insert(jdbc, "agent", ApiTokenService.SCOPE_TELEMETRY_READ);
		mcp = new McpTestClient(port, mapper);
		mcp.connect(token);
	}

	@Test
	void anIssueOnTheReleaseOnlyInAnotherEnvironmentIsNotListed() {
		store("rollout", X, "staging", hoursAgo(3));
		store("rollout", Y, "production", hoursAgo(2));
		store("everywhere", X, "production", hoursAgo(1));

		assertThat(listed(Map.of("release", X, "environment", "production"))).containsExactly("everywhere");
		assertThat(listed(Map.of("release", X, "environment", "staging"))).containsExactly("rollout");
		assertThat(listed(Map.of("release", Y, "environment", "production"))).containsExactly("rollout");
		assertThat(listed(Map.of("release", X))).containsExactlyInAnyOrder("rollout", "everywhere");
		assertThat(listed(Map.of("environment", "production"))).containsExactlyInAnyOrder("rollout", "everywhere");
	}

	@Test
	void listIssuesLeavesOutAnIssueOnTheReleaseOnlyInAnotherEnvironment() {
		store("rollout", X, "staging", hoursAgo(3));
		store("rollout", Y, "production", hoursAgo(2));
		store("everywhere", X, "production", hoursAgo(1));

		assertThat(toolListed(Map.of("release", X, "environments", List.of("production"))))
			.containsExactly("everywhere");
		assertThat(toolListed(Map.of("release", X, "environments", List.of("staging")))).containsExactly("rollout");
	}

	@Test
	void anIssueSeenOnTheReleaseInAnyOfSeveralEnvironmentsIsListed() {
		store("staged", X, "staging", hoursAgo(3));
		store("canaried", X, "canary", hoursAgo(2));
		store("shipped", X, "production", hoursAgo(1));

		assertThat(listedIn(X, "staging", "canary")).containsExactlyInAnyOrder("staged", "canaried");
	}

	@Test
	void theRangeStartAppliesToTheLastEventOnTheReleaseNotToTheIssue() {
		store("moved-on", X, "production", daysAgo(20));
		store("moved-on", Y, "production", hoursAgo(1));
		store("still-here", X, "production", hoursAgo(2));

		Map<String, String> lastDay = Map.of("from", daysAgo(1).toString());

		assertThat(listed(with(lastDay, "release", X))).containsExactly("still-here");
		assertThat(listed(with(lastDay, "release", Y))).containsExactly("moved-on");
		assertThat(listed(lastDay)).containsExactlyInAnyOrder("moved-on", "still-here");
		assertThat(toolListed(Map.of("release", X, "from", daysAgo(1).toString()))).containsExactly("still-here");
		assertThat(toolListed(Map.of("release", Y, "from", daysAgo(1).toString()))).containsExactly("moved-on");
	}

	@Test
	void theRangeStartAppliesToTheLastEventOnTheReleaseInTheEnvironment() {
		store("quiet-in-production", X, "production", daysAgo(20));
		store("quiet-in-production", X, "staging", hoursAgo(1));
		store("loud-in-production", X, "production", hoursAgo(2));

		Map<String, String> lastDayOnX = Map.of("from", daysAgo(1).toString(), "release", X);

		assertThat(listed(with(lastDayOnX, "environment", "production"))).containsExactly("loud-in-production");
		assertThat(listed(with(lastDayOnX, "environment", "staging"))).containsExactly("quiet-in-production");
	}

	@Test
	void theRangeEndAppliesToTheFirstEventOnTheReleaseNotToTheIssue() {
		store("arrived-later", Y, "production", daysAgo(20));
		store("arrived-later", X, "production", hoursAgo(1));
		store("already-here", X, "production", daysAgo(15));

		Map<String, String> untilTenDaysAgo = Map.of("from", daysAgo(30).toString(), "to", daysAgo(10).toString());

		assertThat(listed(with(untilTenDaysAgo, "release", X))).containsExactly("already-here");
		assertThat(listed(with(untilTenDaysAgo, "release", Y))).containsExactly("arrived-later");
	}

	@Test
	void aMutedIssueOnTheReleaseIsListedWhateverTheRange() {
		store("silenced", X, "production", daysAgo(20));
		store("silenced-elsewhere", X, "staging", daysAgo(20));
		jdbc.sql("UPDATE issue SET status = 'muted'").update();

		assertThat(listed(Map.of("release", X, "environment", "production", "status", "muted", "from",
				daysAgo(1).toString())))
			.containsExactly("silenced");
	}

	@Test
	void listIssuesSaysTheWindowIsReadOnTheReleaseWhenNothingMatches() {
		store("moved-on", X, "production", daysAgo(20));
		store("moved-on", Y, "production", hoursAgo(1));

		List<String> onRelease = toolCaveats(Map.of("release", X, "from", daysAgo(1).toString()));
		List<String> anywhere = toolCaveats(Map.of("title_contains", "absent", "from", daysAgo(1).toString()));

		assertThat(onRelease).anySatisfy(caveat -> assertThat(caveat).contains("last seen in that Release after")
			.contains("first seen in that Release before")
			.contains("gone quiet in that Release is outside"));
		assertThat(anywhere).anySatisfy(caveat -> assertThat(caveat).contains("No Issue matched"))
			.noneSatisfy(caveat -> assertThat(caveat).contains("in that Release"));
	}

	private List<String> toolCaveats(Map<String, Object> arguments) {
		return mcp.callTool(token, "list_issues", arguments).path("caveats").valueStream().map(JsonNode::asString).toList();
	}

	private static Instant hoursAgo(int hours) {
		return NOW.minus(hours, ChronoUnit.HOURS);
	}

	private static Instant daysAgo(int days) {
		return NOW.minus(days, ChronoUnit.DAYS);
	}

	private static Map<String, String> with(Map<String, String> params, String key, String value) {
		Map<String, String> combined = new HashMap<>(params);
		combined.put(key, value);
		return combined;
	}

	private List<String> listedIn(String release, String... environments) {
		UriComponentsBuilder uri = issuesUri().queryParam("release", release);
		for (String environment : environments) {
			uri.queryParam("environment", environment);
		}
		return titles(uri);
	}

	private List<String> listed(Map<String, String> params) {
		UriComponentsBuilder uri = issuesUri();
		params.forEach(uri::queryParam);
		return titles(uri);
	}

	private UriComponentsBuilder issuesUri() {
		UriComponentsBuilder uri = UriComponentsBuilder.fromUriString("http://localhost:" + port + "/api/internal/issues")
			.queryParam("project", projectId);
		return uri;
	}

	private List<String> titles(UriComponentsBuilder uri) {
		if (!uri.build().getQueryParams().containsKey("status")) {
			uri.queryParam("status", "");
		}
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<Map> response = rest.exchange(uri.encode().build().toUri(), HttpMethod.GET,
				new HttpEntity<>(headers), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		@SuppressWarnings("unchecked")
		List<Map<String, Object>> issues = (List<Map<String, Object>>) response.getBody().get("issues");
		return issues.stream().map(issue -> exceptionType((String) issue.get("title"))).toList();
	}

	private List<String> toolListed(Map<String, Object> arguments) {
		Map<String, Object> all = new HashMap<>(arguments);
		all.putIfAbsent("from", daysAgo(60).toString());
		JsonNode result = mcp.callTool(token, "list_issues", all);
		return result.path("issues").valueStream().map(issue -> exceptionType(issue.path("title").asString())).toList();
	}

	private static String exceptionType(String title) {
		return title.substring(0, title.indexOf(':'));
	}

	private void store(String exceptionType, String release, String environment, Instant timestamp) {
		String json = """
				{"event_id":"%s","timestamp":"%s","platform":"javascript","level":"error",\
				"environment":"%s","release":"%s",\
				"exception":{"values":[{"type":"%s","value":"boom","stacktrace":{"frames":[\
				{"filename":"http://localhost:4200/main.js","function":"handleClick","in_app":true,"lineno":13}\
				]}}]}}""".formatted(UUID.randomUUID().toString().replace("-", ""), timestamp, environment, release,
						exceptionType);
		store.store(List.of(
				pipeline.process(new IngestItem.ErrorEvent(projectId, Instant.now(), mapper.readTree(json), List.of()))));
	}

}
