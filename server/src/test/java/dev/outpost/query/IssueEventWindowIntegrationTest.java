package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.ingest.IngestItem;
import dev.outpost.pipeline.ErrorPipeline;
import dev.outpost.pipeline.EventStore;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.sql.Timestamp;
import java.time.Duration;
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
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class IssueEventWindowIntegrationTest {

	private static final Instant FROM = Instant.now().truncatedTo(ChronoUnit.HOURS).minus(3, ChronoUnit.DAYS);

	private static final Instant TO = FROM.plus(30, ChronoUnit.MINUTES);

	private static final Duration MINUTE = Duration.ofMinutes(1);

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

	long projectId;

	String sessionCookie;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES ('shop', 'Shop') RETURNING id")
			.query(Long.class)
			.single();
		sessionCookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	@Test
	void anIssueActiveBeforeAndAfterTheWindowIsListedOnlyWhenAnEventFallsInside() {
		event("chronic", FROM.minus(MINUTE));
		event("chronic", TO.plus(MINUTE));
		event("during", FROM.minus(MINUTE));
		event("during", FROM.plus(MINUTE));
		event("during", TO.plus(MINUTE));

		assertThat(listed("&event_from=" + FROM + "&event_to=" + TO)).containsExactly("during");
		assertThat(listed("&from=" + FROM + "&to=" + TO)).as("the header's range keeps its overlap test")
			.containsExactlyInAnyOrder("chronic", "during");
	}

	@Test
	void theWindowIncludesItsStartAndExcludesItsEnd() {
		event("at the start", FROM);
		event("at the end", TO);

		assertThat(listed("&event_from=" + FROM + "&event_to=" + TO)).containsExactly("at the start");
	}

	@Test
	void aWindowWithoutAnEndReachesNow() {
		event("before", FROM.minus(MINUTE));
		event("during", FROM.plus(MINUTE));
		event("recent", Instant.now().minus(MINUTE));

		assertThat(listed("&event_from=" + FROM)).containsExactlyInAnyOrder("during", "recent");
	}

	@Test
	void theEventInsideTheWindowMustBeTheOneInTheEnvironment() {
		event("elsewhere", FROM.plus(MINUTE), "staging", "shop@1");
		event("elsewhere", TO.plus(MINUTE), "production", "shop@1");
		event("here", FROM.plus(MINUTE), "production", "shop@1");

		assertThat(listed("&environment=production&event_from=" + FROM + "&event_to=" + TO)).containsExactly("here");
	}

	@Test
	void theEventInsideTheWindowMustBeTheOneOnTheRelease() {
		event("another release", FROM.plus(MINUTE), "production", "shop@1");
		event("another release", TO.plus(MINUTE), "production", "shop@2");
		event("this release", FROM.plus(MINUTE), "production", "shop@2");

		assertThat(listed("&release=shop@2&event_from=" + FROM + "&event_to=" + TO)).containsExactly("this release");
	}

	@Test
	void aMutedIssueIsListedOnlyWhenAnEventFallsInside() {
		event("quiet", FROM.minus(MINUTE));
		event("noisy", FROM.plus(MINUTE));
		jdbc.sql("UPDATE issue SET status = 'muted', drops_new_events = true, last_dropped_at = ?")
			.param(Timestamp.from(FROM.plus(MINUTE)))
			.update();

		String window = "&event_from=" + FROM + "&event_to=" + TO;
		assertThat(listed("&status=muted" + window)).containsExactly("noisy");
		assertThat(listed("&status=" + window)).containsExactly("noisy");
		assertThat(listed("&status=muted")).containsExactlyInAnyOrder("quiet", "noisy");
	}

	private void event(String exceptionType, Instant at) {
		event(exceptionType, at, "production", "shop@1");
	}

	private void event(String exceptionType, Instant at, String environment, String release) {
		String payload = """
				{"event_id":"%s","level":"error","platform":"java","timestamp":"%s","release":"%s","environment":"%s",
				 "exception":{"values":[{"type":"%s","value":"failed"}]}}
				""".formatted(UUID.randomUUID().toString().replace("-", ""), at, release, environment, exceptionType);
		store.store(List.of(pipeline.process(
				new IngestItem.ErrorEvent(projectId, Instant.now(), mapper.readTree(payload), List.of()))));
	}

	@SuppressWarnings("unchecked")
	private List<String> listed(String params) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<Map> response = rest.exchange(
				"http://localhost:" + port + "/api/internal/issues?project=" + projectId + params, HttpMethod.GET,
				new HttpEntity<>(headers), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return ((List<Map<String, Object>>) response.getBody().get("issues")).stream()
			.map(issue -> ((String) issue.get("title")).replaceFirst(":.*", "")).toList();
	}

}
