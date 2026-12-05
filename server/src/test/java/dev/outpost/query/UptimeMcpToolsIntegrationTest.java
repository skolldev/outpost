package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.McpTestClient;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class UptimeMcpToolsIntegrationTest {

	private static final int OPEN_INCIDENT_CHECKS = 12;

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	McpTestClient client;

	String token;

	LocalDate closedDay;

	LocalDate openDay;

	long monitorId;

	long otherMonitorId;

	long closedIncidentId;

	long openIncidentId;

	long otherIncidentId;

	@BeforeAll
	void seed() {
		client = new McpTestClient(port, mapper);
		String suffix = UUID.randomUUID().toString().substring(0, 8);
		long projectId = jdbc.sql("INSERT INTO project (name, slug, platform) VALUES (?, ?, 'java') RETURNING id")
			.param("Pager " + suffix)
			.param("pager-" + suffix)
			.query(Long.class)
			.single();
		token = ApiTokenRows.insert(jdbc, "uptime-agent-" + suffix, ApiTokenService.SCOPE_TELEMETRY_READ);

		LocalDate today = LocalDate.now(ZoneOffset.UTC);
		closedDay = today.minusDays(3);
		openDay = today.minusDays(2);
		monitorId = monitor(projectId, "https://shop.example.invalid/health");
		otherMonitorId = monitor(projectId, "https://billing.example.invalid/health");

		closedIncidentId = incident(monitorId, at(closedDay, 12, 2), at(closedDay, 12, 3), "HTTP 503");
		for (int minute = 0; minute < 3; minute++) {
			httpFailure(monitorId, at(closedDay, 12, minute), closedIncidentId);
		}

		openIncidentId = incident(monitorId, at(openDay, 12, 2), null, "connect timed out");
		for (int minute = 0; minute < OPEN_INCIDENT_CHECKS; minute++) {
			timeout(monitorId, at(openDay, 12, minute), openIncidentId);
		}
		timeout(monitorId, at(openDay, 8, 0), null);

		otherIncidentId = incident(otherMonitorId, at(openDay, 9, 2), at(openDay, 9, 5), "HTTP 500");

		client.connect(token);
	}

	@Test
	void listUptimeIncidentsReturnsTheMonitorsIncidentsNewestFirstWithTheirTimeline() {
		JsonNode result = call("list_uptime_incidents", Map.of("monitor_id", monitorId));

		assertThat(result.path("incidents")).hasSize(2);
		JsonNode open = result.path("incidents").get(0);
		assertThat(open.path("id").asLong()).isEqualTo(openIncidentId);
		assertThat(open.has("closed_at")).isFalse();
		assertThat(open.path("failed_checks").asLong()).isEqualTo(OPEN_INCIDENT_CHECKS);
		JsonNode closed = result.path("incidents").get(1);
		assertThat(closed.path("id").asLong()).isEqualTo(closedIncidentId);
		assertThat(closed.path("opened_at").asString()).isEqualTo(at(closedDay, 12, 2).toInstant().toString());
		assertThat(closed.path("first_failed_at").asString()).isEqualTo(at(closedDay, 12, 0).toInstant().toString());
		assertThat(closed.path("closed_at").asString()).isEqualTo(at(closedDay, 12, 3).toInstant().toString());
		assertThat(closed.path("last_error").asString()).isEqualTo("HTTP 503");
		assertThat(closed.path("failed_checks").asLong()).isEqualTo(3);
	}

	@Test
	void listUptimeIncidentsExplainsThatDowntimeCountsFromRecognition() {
		JsonNode result = call("list_uptime_incidents", Map.of("monitor_id", monitorId));

		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("downtime is measured from opened_at")
			.contains("first_failed_at"));
	}

	@Test
	void listUptimeIncidentsScopesToTheIncidentsThatOverlapADay() {
		JsonNode result = call("list_uptime_incidents", Map.of("monitor_id", monitorId, "day", closedDay.toString()));

		assertThat(result.path("incidents")).singleElement()
			.satisfies(incident -> assertThat(incident.path("id").asLong()).isEqualTo(closedIncidentId));
		assertThat(result.path("day").asString()).isEqualTo(closedDay.toString());
		assertThat(result.has("window_days")).isFalse();
		assertThat(caveats(result)).noneSatisfy(caveat -> assertThat(caveat).contains("not listed"));
	}

	@Test
	void listUptimeIncidentsSaysHowFarBackItReadsWhenNoDayIsGiven() {
		JsonNode result = call("list_uptime_incidents", Map.of("monitor_id", monitorId));

		assertThat(result.has("day")).isFalse();
		assertThat(result.path("window_days").asInt()).isEqualTo(90);
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat)
			.contains("Incidents that closed more than 90 days ago are not listed"));
	}

	@Test
	void listUptimeIncidentsHonoursItsLimitAndSaysWhenItCut() {
		JsonNode result = call("list_uptime_incidents", Map.of("monitor_id", monitorId, "limit", 1));

		assertThat(result.path("incidents")).singleElement()
			.satisfies(incident -> assertThat(incident.path("id").asLong()).isEqualTo(openIncidentId));
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("more Incidents")
			.contains("day"));
	}

	@Test
	void listUptimeIncidentsSaysNothingWasCutWhenTheLimitHoldsThemAll() {
		JsonNode result = call("list_uptime_incidents", Map.of("monitor_id", monitorId, "limit", 2));

		assertThat(result.path("incidents")).hasSize(2);
		assertThat(caveats(result)).noneSatisfy(caveat -> assertThat(caveat).contains("more Incidents"));
	}

	@Test
	void listUptimeIncidentsDefaultsItsLimitAndClampsAHigherOne() {
		assertThat(caveats(call("list_uptime_incidents", Map.of("monitor_id", monitorId))))
			.anySatisfy(caveat -> assertThat(caveat).contains("at most " + UptimeIncidentsTool.DEFAULT_LIMIT));
		assertThat(caveats(call("list_uptime_incidents", Map.of("monitor_id", monitorId, "limit", 10_000))))
			.anySatisfy(caveat -> assertThat(caveat).contains("clamped to " + UptimeIncidentsTool.MAX_LIMIT));
	}

	@Test
	void anUnknownMonitorIdIsRefused() {
		long unknown = otherMonitorId + 1_000;

		assertThat(error("list_uptime_incidents", Map.of("monitor_id", unknown)))
			.contains("no Uptime Monitor has the id " + unknown)
			.contains("uptime_status");
	}

	@Test
	void aDayOutsideTheWindowOrNotADateIsRefused() {
		LocalDate today = LocalDate.now(ZoneOffset.UTC);

		assertThat(error("list_uptime_incidents", Map.of("monitor_id", monitorId, "day", today.plusDays(1).toString())))
			.contains("day must be within the last 90 days");
		assertThat(error("list_uptime_incidents", Map.of("monitor_id", monitorId, "day", today.minusDays(90).toString())))
			.contains("day must be within the last 90 days");
		assertThat(error("list_uptime_incidents", Map.of("monitor_id", monitorId, "day", "yesterday")))
			.contains("day must be a UTC date such as");
	}

	@Test
	void theOldestDayInTheWindowIsAccepted() {
		LocalDate oldest = LocalDate.now(ZoneOffset.UTC).minusDays(89);

		assertThat(call("list_uptime_incidents", Map.of("monitor_id", monitorId, "day", oldest.toString()))
			.path("incidents")).isEmpty();
	}

	@Test
	void findFailedUptimeChecksReturnsAnIncidentsChecksNewestFirstWithWhatTheUrlAnswered() {
		JsonNode result = call("find_failed_uptime_checks",
				Map.of("monitor_id", monitorId, "incident_id", closedIncidentId));

		assertThat(result.path("failed_checks")).hasSize(3);
		assertThat(result.path("failed_checks").valueStream().map(check -> check.path("checked_at").asString()))
			.containsExactly(at(closedDay, 12, 2).toInstant().toString(), at(closedDay, 12, 1).toInstant().toString(),
					at(closedDay, 12, 0).toInstant().toString());
		JsonNode check = result.path("failed_checks").get(0);
		assertThat(check.has("id")).isFalse();
		assertThat(check.path("failure_kind").asString()).isEqualTo("http_status");
		assertThat(check.path("status_code").asInt()).isEqualTo(503);
		assertThat(check.path("latency_ms").asInt()).isEqualTo(87);
		assertThat(check.path("requested_url").asString()).isEqualTo("http://shop.example.invalid/health");
		assertThat(check.path("final_url").asString()).isEqualTo("https://shop.example.invalid/health");
		assertThat(check.path("response_excerpt").asString()).isEqualTo("upstream connect error");
		assertThat(check.path("response_headers").path("retry-after").asString()).isEqualTo("120");
		assertThat(check.path("error").asString()).isEqualTo("HTTP 503");
		assertThat(check.path("incident_id").asLong()).isEqualTo(closedIncidentId);
		assertThat(result.has("next_cursor")).isFalse();
	}

	@Test
	void findFailedUptimeChecksLeavesOutWhatACheckDidNotRecord() {
		JsonNode result = call("find_failed_uptime_checks",
				Map.of("monitor_id", monitorId, "incident_id", openIncidentId, "limit", 1));

		JsonNode check = result.path("failed_checks").get(0);
		assertThat(check.path("failure_kind").asString()).isEqualTo("timeout");
		assertThat(check.has("status_code")).isFalse();
		assertThat(check.has("final_url")).isFalse();
		assertThat(check.has("response_excerpt")).isFalse();
		assertThat(check.has("response_headers")).isFalse();
	}

	@Test
	void findFailedUptimeChecksPagesFromWhereItStopped() {
		JsonNode first = call("find_failed_uptime_checks", Map.of("monitor_id", monitorId, "incident_id", openIncidentId));

		assertThat(first.path("failed_checks")).hasSize(UptimeFailedChecksTool.DEFAULT_LIMIT);
		assertThat(caveats(first)).anySatisfy(caveat -> assertThat(caveat).contains("next_cursor"));
		JsonNode second = call("find_failed_uptime_checks", Map.of("monitor_id", monitorId, "incident_id",
				openIncidentId, "cursor", first.path("next_cursor").asString()));

		assertThat(second.path("failed_checks").valueStream().map(check -> check.path("checked_at").asString()))
			.containsExactly(at(openDay, 12, 1).toInstant().toString(), at(openDay, 12, 0).toInstant().toString());
		assertThat(second.has("next_cursor")).isFalse();
	}

	@Test
	void findFailedUptimeChecksScopesToADayAndExplainsChecksThatOpenedNoIncident() {
		JsonNode result = call("find_failed_uptime_checks",
				Map.of("monitor_id", monitorId, "day", openDay.toString(), "limit", 50));

		assertThat(result.path("failed_checks")).hasSize(OPEN_INCIDENT_CHECKS + 1);
		assertThat(result.path("day").asString()).isEqualTo(openDay.toString());
		assertThat(result.has("window_days")).isFalse();
		JsonNode stray = result.path("failed_checks").get(OPEN_INCIDENT_CHECKS);
		assertThat(stray.path("checked_at").asString()).isEqualTo(at(openDay, 8, 0).toInstant().toString());
		assertThat(stray.has("incident_id")).isFalse();
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("without incident_id")
			.contains("opened no Incident"));
		assertThat(caveats(result)).noneSatisfy(caveat -> assertThat(caveat).contains("are not read"));
	}

	@Test
	void findFailedUptimeChecksSaysHowFarBackItReadsWhenNoDayIsGiven() {
		JsonNode result = call("find_failed_uptime_checks", Map.of("monitor_id", monitorId));

		assertThat(result.path("window_days").asInt()).isEqualTo(90);
		assertThat(caveats(result))
			.anySatisfy(caveat -> assertThat(caveat).contains("Failed Uptime Checks older than 90 days are not read"));
	}

	@Test
	void findFailedUptimeChecksWarnsThatAnOldIncidentMayReturnFewerChecksThanItCounts() {
		JsonNode result = call("find_failed_uptime_checks",
				Map.of("monitor_id", monitorId, "incident_id", closedIncidentId));

		assertThat(result.path("window_days").asInt()).isEqualTo(90);
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("are not read")
			.contains("fewer than its failed_checks"));
	}

	@Test
	void findFailedUptimeChecksOnlyExplainsChecksWithoutAnIncidentWhenThereAreSome() {
		JsonNode result = call("find_failed_uptime_checks",
				Map.of("monitor_id", monitorId, "incident_id", closedIncidentId));

		assertThat(caveats(result)).noneSatisfy(caveat -> assertThat(caveat).contains("without incident_id"));
	}

	@Test
	void findFailedUptimeChecksDefaultsItsLimitAndClampsAHigherOne() {
		assertThat(caveats(call("find_failed_uptime_checks", Map.of("monitor_id", monitorId))))
			.anySatisfy(caveat -> assertThat(caveat).contains("at most " + UptimeFailedChecksTool.DEFAULT_LIMIT));
		assertThat(caveats(call("find_failed_uptime_checks", Map.of("monitor_id", monitorId, "limit", 10_000))))
			.anySatisfy(caveat -> assertThat(caveat).contains("clamped to " + UptimeFailedChecksTool.MAX_LIMIT));
	}

	@Test
	void anIncidentOfAnotherMonitorIsRefusedRatherThanAnsweredEmpty() {
		assertThat(error("find_failed_uptime_checks", Map.of("monitor_id", monitorId, "incident_id", otherIncidentId)))
			.contains("Incident " + otherIncidentId + " belongs to Uptime Monitor " + otherMonitorId + ", not "
					+ monitorId);
	}

	@Test
	void anUnknownIncidentIdIsRefused() {
		long unknown = otherIncidentId + 1_000;

		assertThat(error("find_failed_uptime_checks", Map.of("monitor_id", monitorId, "incident_id", unknown)))
			.contains("no Incident has the id " + unknown)
			.contains("list_uptime_incidents");
	}

	@Test
	void findFailedUptimeChecksRefusesWhatListUptimeIncidentsRefuses() {
		assertThat(error("find_failed_uptime_checks", Map.of("monitor_id", otherMonitorId + 1_000)))
			.contains("no Uptime Monitor has the id");
		assertThat(error("find_failed_uptime_checks", Map.of("monitor_id", monitorId, "day", "yesterday")))
			.contains("day must be a UTC date such as");
	}

	@Test
	void aMalformedCursorIsRefused() {
		assertThat(error("find_failed_uptime_checks", Map.of("monitor_id", monitorId, "cursor", "not-a-cursor")))
			.contains("cursor")
			.contains("next_cursor");
	}

	private JsonNode call(String tool, Map<String, Object> arguments) {
		return client.callTool(token, tool, arguments);
	}

	private String error(String tool, Map<String, Object> arguments) {
		return client.callToolExpectingError(token, tool, arguments);
	}

	private static List<String> caveats(JsonNode result) {
		return result.path("caveats").valueStream().map(JsonNode::asString).toList();
	}

	private static OffsetDateTime at(LocalDate day, int hour, int minute) {
		return day.atTime(hour, minute).atOffset(ZoneOffset.UTC);
	}

	private long monitor(long projectId, String url) {
		return jdbc.sql("""
				INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, next_check_at)
				VALUES (?, 'production', ?, 60, now() + interval '1 day') RETURNING id
				""").param(projectId).param(url).query(Long.class).single();
	}

	private long incident(long monitor, OffsetDateTime openedAt, OffsetDateTime closedAt, String lastError) {
		return jdbc.sql("""
				INSERT INTO uptime_incident (monitor_id, opened_at, closed_at, last_error)
				VALUES (?, ?, ?, ?) RETURNING id
				""").param(monitor).param(openedAt).param(closedAt).param(lastError).query(Long.class).single();
	}

	private void httpFailure(long monitor, OffsetDateTime checkedAt, Long incident) {
		jdbc.sql("""
				INSERT INTO uptime_check (monitor_id, checked_at, success, status_code, latency_ms, error, failure_kind,
					requested_url, final_url, response_excerpt, response_headers, incident_id)
				VALUES (?, ?, false, 503, 87, 'HTTP 503', 'http_status', 'http://shop.example.invalid/health',
					'https://shop.example.invalid/health', 'upstream connect error', '{"retry-after": "120"}'::jsonb, ?)
				""").param(monitor).param(checkedAt).param(incident).update();
	}

	private void timeout(long monitor, OffsetDateTime checkedAt, Long incident) {
		jdbc.sql("""
				INSERT INTO uptime_check (monitor_id, checked_at, success, latency_ms, error, failure_kind, requested_url,
					incident_id)
				VALUES (?, ?, false, 10000, 'connect timed out', 'timeout', 'https://shop.example.invalid/health', ?)
				""").param(monitor).param(checkedAt).param(incident).update();
	}

}
