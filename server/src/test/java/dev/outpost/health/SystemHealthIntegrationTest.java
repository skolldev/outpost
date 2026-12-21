package dev.outpost.health;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.UserService;
import dev.outpost.retention.DataRetentionScheduler;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.nio.charset.StandardCharsets;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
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

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class SystemHealthIntegrationTest {

	private static final String PATH = "/api/internal/system-health";

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	UserService users;

	@Autowired
	DataRetentionScheduler retention;

	final HttpTestClient rest = new HttpTestClient();

	String suffix;
	long projectId;
	String publicKey;
	String adminCookie;

	@BeforeEach
	void setUp() {
		suffix = UUID.randomUUID().toString().substring(0, 8);
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param("health-" + suffix)
			.param("Health " + suffix)
			.query(Long.class)
			.single();
		publicKey = UUID.randomUUID().toString().replace("-", "");
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)")
			.param(projectId)
			.param(publicKey)
			.update();
		adminCookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	@Test
	void membersCannotSeeSystemHealth() {
		String email = "member-" + suffix + "@test.local";
		users.create(email, "member-password", "member");
		String memberCookie = TestSessions.login(rest, port, email, "member-password");

		assertThat(get(memberCookie).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(get(adminCookie).getStatusCode()).isEqualTo(HttpStatus.OK);
	}

	@Test
	void reportsTheRunningVersionAndAReachableDatabase() {
		Map<String, Object> health = health();

		assertThat(health.get("outpost_version")).isInstanceOf(String.class);
		assertThat(section(health, "database")).containsEntry("status", "ok").containsEntry("reachable", true);
		assertThat(section(health, "window").get("since_start")).isEqualTo(true);
	}

	@Test
	void measuresDatabaseSizeAndWeeklyPartitionsUpToThisWeek() {
		Map<String, Object> storage = section(health(), "storage");

		assertThat(storage.get("status")).isEqualTo("ok");
		assertThat(((Number) storage.get("database_bytes")).longValue()).isPositive();
		assertThat(((Number) storage.get("error_bytes")).longValue()).isPositive();
		List<Map<String, Object>> weeks = cast(storage.get("weeks"));
		String thisWeek = LocalDate.now(ZoneOffset.UTC).with(DayOfWeek.MONDAY).toString();
		assertThat(weeks).last().satisfies(week -> assertThat(week.get("week_start")).isEqualTo(thisWeek));
		assertThat(weeks).allSatisfy(week -> assertThat((String) week.get("week_start")).isLessThanOrEqualTo(thisWeek));
		assertThat(storage.get("oldest_week")).isEqualTo(weeks.getFirst().get("week_start"));
	}

	@Test
	void showsTheLastDataRetentionRunOnceOneHasFinished() {
		Instant runInstant = Instant.now();
		retention.runOnce(runInstant);

		Map<String, Object> section = section(health(), "retention");

		Map<String, Object> lastRun = cast(section.get("last_run"));
		assertThat(lastRun.get("failed")).isEqualTo(false);
		assertThat(Instant.parse((String) lastRun.get("finished_at"))).isAfterOrEqualTo(runInstant);
		assertThat(section.get("status")).isEqualTo("ok");
		assertThat(Instant.parse((String) section.get("next_run_at"))).isAfter(runInstant);
	}

	@Test
	void countsRequestsWithAnInvalidProjectKeyInTheRecentWindow() {
		long before = forbidden(health());

		ResponseEntity<String> response = postEnvelope("""
				{}
				{"type":"event"}
				{"message":"hello"}
				""", "ffffffffffffffffffffffffffffffff");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(forbidden(health())).isEqualTo(before + 1);
	}

	@Test
	void listsWhatSdksReportedDiscardingByReasonAndProject() {
		ResponseEntity<String> response = postEnvelope("""
				{}
				{"type":"client_report"}
				{"discarded_events":[{"reason":"queue_overflow","category":"error","quantity":1000000}]}
				""", publicKey);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);

		Map<String, Object> discards = section(health(), "sdk_discards");

		List<Map<String, Object>> projects = cast(discards.get("top_projects"));
		assertThat(projects).first().satisfies(project -> {
			assertThat(((Number) project.get("project_id")).longValue()).isEqualTo(projectId);
			assertThat(project.get("project_name")).isEqualTo("Health " + suffix);
			assertThat(((Number) project.get("count")).longValue()).isEqualTo(1_000_000L);
		});
		List<Map<String, Object>> reasons = cast(discards.get("by_reason"));
		assertThat(reasons).anySatisfy(reason -> {
			assertThat(reason.get("reason")).isEqualTo("queue_overflow");
			assertThat(((Number) reason.get("count")).longValue()).isGreaterThanOrEqualTo(1_000_000L);
		});
	}

	@Test
	void reportsIngestCapacityAndWorkers() {
		Map<String, Object> ingest = section(health(), "ingest");

		assertThat(((Number) ingest.get("queue_capacity")).intValue()).isPositive();
		assertThat(ingest.get("alive_workers")).isEqualTo(ingest.get("worker_count"));
		assertThat(ingest.get("stalled_seconds")).isNull();
		assertThat(section(health(), "uptime").get("overdue_monitors")).isInstanceOf(Number.class);
	}

	private long forbidden(Map<String, Object> health) {
		Map<String, Object> rejected = cast(section(health, "ingest").get("rejected"));
		return ((Number) rejected.get("forbidden")).longValue();
	}

	private Map<String, Object> health() {
		ResponseEntity<Map> response = get(adminCookie);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return cast(response.getBody());
	}

	private Map<String, Object> section(Map<String, Object> health, String name) {
		return cast(health.get(name));
	}

	private ResponseEntity<Map> get(String cookie) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, cookie);
		return rest.exchange("http://localhost:" + port + PATH, HttpMethod.GET, new HttpEntity<>(headers), Map.class);
	}

	private ResponseEntity<String> postEnvelope(String envelope, String key) {
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", "application/x-sentry-envelope");
		return rest.exchange("http://localhost:" + port + "/api/" + projectId + "/envelope/?sentry_key=" + key,
				HttpMethod.POST, new HttpEntity<>(envelope.getBytes(StandardCharsets.UTF_8), headers), String.class);
	}

	@SuppressWarnings("unchecked")
	private <T> T cast(Object value) {
		return (T) value;
	}
}
