package dev.outpost.health;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.util.List;
import java.util.Map;
import java.util.UUID;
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
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password",
				"outpost.uptime.tick-millis=3600000" })
@Import(TestcontainersConfiguration.class)
class SystemHealthOverdueUptimeIntegrationTest {

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	final HttpTestClient rest = new HttpTestClient();

	@Test
	void countsAMonitorOverdueByMoreThanTwiceItsIntervalButNotOneJustDue() {
		Map<String, Object> before = uptime();
		long projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param("overdue-" + UUID.randomUUID().toString().substring(0, 8))
			.param("Overdue " + UUID.randomUUID().toString().substring(0, 8))
			.query(Long.class)
			.single();
		insertMonitor(projectId, "now() - interval '3 minutes'");
		insertMonitor(projectId, "now() - interval '90 seconds'");

		Map<String, Object> after = uptime();

		assertThat(((Number) after.get("overdue_monitors")).longValue())
			.isEqualTo(((Number) before.get("overdue_monitors")).longValue() + 1);
		assertThat(after.get("status")).isEqualTo("attention");
		assertThat(after.get("reasons")).isEqualTo(List.of(Map.of("code", "monitors_overdue", "status", "attention")));
	}

	private void insertMonitor(long projectId, String nextCheckAt) {
		jdbc.sql("INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, next_check_at) "
				+ "VALUES (?, 'production', 'https://example.test/health', 60, " + nextCheckAt + ")")
			.param(projectId)
			.update();
	}

	@SuppressWarnings("unchecked")
	private Map<String, Object> uptime() {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, TestSessions.login(rest, port, "admin@test.local", "test-password"));
		ResponseEntity<Map> response = rest.exchange("http://localhost:" + port + "/api/internal/system-health",
				HttpMethod.GET, new HttpEntity<>(headers), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return (Map<String, Object>) response.getBody().get("uptime");
	}
}
