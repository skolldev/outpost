package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.McpTestClient;
import java.time.Duration;
import java.time.Instant;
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

	long oneFailureMonitorId;

	long recoveredMonitorId;

	String slug;

	long closedIncidentId;

	long openIncidentId;

	long otherIncidentId;

	@BeforeAll
	void seed() {
		client = new McpTestClient(port, mapper);
		String suffix = UUID.randomUUID().toString().substring(0, 8);
		slug = "pager-" + suffix;
		long projectId = jdbc.sql("INSERT INTO project (name, slug, platform) VALUES (?, ?, 'java') RETURNING id")
			.param("Pager " + suffix)
			.param(slug)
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

		oneFailureMonitorId = monitor(projectId, "https://flaky.example.invalid/health");
		success(oneFailureMonitorId, at(openDay, 9, 0));
		timeout(oneFailureMonitorId, at(openDay, 9, 1), null);
		recoveredMonitorId = monitor(projectId, "https://recovered.example.invalid/health");
		timeout(recoveredMonitorId, at(openDay, 9, 0), null);
		success(recoveredMonitorId, at(openDay, 9, 1));

		client.connect(token);
	}

	@Test
	void listUptimeIncidentsReturnsTheMonitorsIncidentsNewestFirstWithTheirTimeline() {
		JsonNode result = call("list_uptime_incidents", Map.of("monitor_id", monitorId));

		assertThat(result.path("incidents")).hasSize(2);
		JsonNode open = result.path("incidents").get(0);
		assertThat(open.path("id").asLong()).isEqualTo(openIncidentId);
		assertThat(open.has("closed_at")).isFalse();
		assertThat(open.path("checks_failed").asLong()).isEqualTo(OPEN_INCIDENT_CHECKS);
		JsonNode closed = result.path("incidents").get(1);
		assertThat(closed.path("id").asLong()).isEqualTo(closedIncidentId);
		assertThat(closed.path("opened_at").asString()).isEqualTo(at(closedDay, 12, 2).toInstant().toString());
		assertThat(closed.path("first_failed_at").asString()).isEqualTo(at(closedDay, 12, 0).toInstant().toString());
		assertThat(closed.path("closed_at").asString()).isEqualTo(at(closedDay, 12, 3).toInstant().toString());
		assertThat(closed.path("last_error").asString()).isEqualTo("HTTP 503");
		assertThat(closed.path("checks_failed").asLong()).isEqualTo(3);
	}

	@Test
	void listUptimeIncidentsExplainsThatDowntimeCountsFromRecognition() {
		JsonNode result = call("list_uptime_incidents", Map.of("monitor_id", monitorId));

		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("downtime is measured from opened_at")
			.contains("first_failed_at"));
	}

	@Test
	void listUptimeIncidentsReturnsTheOnesUnderwayInTheWindow() {
		JsonNode closedOnly = incidentsBetween(at(closedDay, 12, 0), at(openDay, 0, 0));
		assertThat(incidentIds(closedOnly)).containsExactly(closedIncidentId);
		assertThat(closedOnly.path("window").path("from").asString()).isEqualTo(at(closedDay, 12, 0).toInstant().toString());
		assertThat(closedOnly.path("window").path("to").asString()).isEqualTo(at(openDay, 0, 0).toInstant().toString());

		assertThat(incidentIds(incidentsBetween(at(closedDay, 12, 3), at(openDay, 0, 0)))).containsExactly(closedIncidentId);
		assertThat(incidentIds(incidentsBetween(at(closedDay, 12, 4), at(openDay, 0, 0)))).isEmpty();
		assertThat(incidentIds(incidentsBetween(at(closedDay, 11, 0), at(closedDay, 12, 1)))).containsExactly(closedIncidentId);
		assertThat(incidentIds(incidentsBetween(at(closedDay, 11, 0), at(closedDay, 12, 0)))).isEmpty();
		assertThat(incidentIds(call("list_uptime_incidents", Map.of("monitor_id", monitorId, "from", "PT1H"))))
			.containsExactly(openIncidentId);
	}

	private JsonNode incidentsBetween(OffsetDateTime from, OffsetDateTime to) {
		return call("list_uptime_incidents", Map.of("monitor_id", monitorId, "from", from.toInstant().toString(), "to",
				to.toInstant().toString()));
	}

	private static List<Long> incidentIds(JsonNode result) {
		return result.path("incidents").valueStream().map(incident -> incident.path("id").asLong()).toList();
	}

	@Test
	void listUptimeIncidentsWithoutAMonitorCoversEveryMonitorNewestFirst() {
		JsonNode result = call("list_uptime_incidents", Map.of("limit", 100));

		List<Long> seeded = List.of(openIncidentId, otherIncidentId, closedIncidentId);
		List<JsonNode> incidents = result.path("incidents")
			.valueStream()
			.filter(incident -> seeded.contains(incident.path("id").asLong()))
			.toList();
		assertThat(incidents).extracting(incident -> incident.path("id").asLong()).containsExactlyElementsOf(seeded);
		assertThat(incidents).extracting(incident -> incident.path("monitor_id").asLong())
			.containsExactly(monitorId, otherMonitorId, monitorId);
	}

	@Test
	void incidentsTooLargeToReturnTogetherEndEarlyAndSaySo() {
		String stored = jdbc.sql("SELECT last_error FROM uptime_incident WHERE id = ?").param(openIncidentId)
			.query(String.class).single();
		jdbc.sql("UPDATE uptime_incident SET last_error = repeat('x', 18000) WHERE id = ?").param(openIncidentId).update();
		try {
			JsonNode result = call("list_uptime_incidents", Map.of("monitor_id", monitorId));

			assertThat(incidentIds(result)).containsExactly(openIncidentId);
			assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("more Incidents than the 1 newest")
				.doesNotContain("raise limit"));
		}
		finally {
			jdbc.sql("UPDATE uptime_incident SET last_error = ? WHERE id = ?").param(stored).param(openIncidentId).update();
		}
	}

	@Test
	void aFullPageOfIncidentsDoesNotAdviseALimitHigherThanThereIs() {
		jdbc.sql("""
				INSERT INTO uptime_incident (monitor_id, opened_at, closed_at)
				SELECT ?, ?, ? FROM generate_series(1, 101)
				""").param(recoveredMonitorId).param(at(closedDay, 9, 0)).param(at(closedDay, 9, 5)).update();
		try {
			JsonNode result = call("list_uptime_incidents", Map.of("monitor_id", recoveredMonitorId, "limit", 100));

			assertThat(result.path("incidents")).hasSize(100);
			assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat)
				.contains("more Incidents than the 100 newest")
				.doesNotContain("raise limit"));
		}
		finally {
			jdbc.sql("DELETE FROM uptime_incident WHERE monitor_id = ?").param(recoveredMonitorId).update();
		}
	}

	@Test
	void theUptimeToolsReadTheLastFourteenDaysUnlessToldOtherwise() {
		for (String tool : List.of("list_uptime_incidents", "list_failed_uptime_checks")) {
			JsonNode result = call(tool, Map.of("monitor_id", monitorId));

			assertThat(windowLength(result)).as(tool).isEqualTo(Duration.ofDays(14));
			assertThat(result.has("window_days")).as(tool).isFalse();
			assertThat(result.has("day")).as(tool).isFalse();
			assertThat(caveats(result)).as(tool).anySatisfy(caveat -> assertThat(caveat).contains("from was not supplied"));
		}
	}

	@Test
	void theUptimeToolsReadNinetyDaysBackAndClampAWiderWindow() {
		for (String tool : List.of("list_uptime_incidents", "list_failed_uptime_checks")) {
			JsonNode widest = call(tool, Map.of("monitor_id", monitorId, "from", "P90D"));
			assertThat(windowLength(widest)).as(tool).isEqualTo(Duration.ofDays(90));
			assertThat(caveats(widest)).as(tool).noneSatisfy(caveat -> assertThat(caveat).contains("clamped"));

			JsonNode clamped = call(tool, Map.of("monitor_id", monitorId, "from", "P120D"));
			assertThat(windowLength(clamped)).as(tool).isBetween(Duration.ofDays(90), Duration.ofDays(90).plusMinutes(1));
			assertThat(caveats(clamped)).as(tool)
				.anySatisfy(caveat -> assertThat(caveat).contains("clamped to the last 90 days"));

			assertThat(error(tool, Map.of("monitor_id", monitorId, "from", "P1D", "to",
					Instant.now().minus(Duration.ofDays(91)).toString())))
				.as(tool)
				.contains("is more than 90 days back");
		}
	}

	private static Duration windowLength(JsonNode result) {
		JsonNode window = result.path("window");
		return Duration.between(Instant.parse(window.path("from").asString()),
				Instant.parse(window.path("to").asString()));
	}

	@Test
	void listUptimeIncidentsHonoursItsLimitAndSaysWhenItCut() {
		JsonNode result = call("list_uptime_incidents", Map.of("monitor_id", monitorId, "limit", 1));

		assertThat(result.path("incidents")).singleElement()
			.satisfies(incident -> assertThat(incident.path("id").asLong()).isEqualTo(openIncidentId));
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("more Incidents")
			.contains("earlier to", "raise limit to at most 100"));
	}

	@Test
	void listUptimeIncidentsSaysNothingWasCutWhenTheLimitHoldsThemAll() {
		JsonNode result = call("list_uptime_incidents", Map.of("monitor_id", monitorId, "limit", 2));

		assertThat(result.path("incidents")).hasSize(2);
		assertThat(caveats(result)).noneSatisfy(caveat -> assertThat(caveat).contains("more Incidents"));
	}

	@Test
	void listUptimeIncidentsSaysWhenItAppliedItsDefaultLimit() {
		assertThat(caveats(call("list_uptime_incidents", Map.of("monitor_id", monitorId))))
			.anySatisfy(caveat -> assertThat(caveat).contains("at most " + UptimeIncidentsTool.DEFAULT_LIMIT));
		assertThat(caveats(call("list_uptime_incidents", Map.of("monitor_id", monitorId, "limit", 20))))
			.noneSatisfy(caveat -> assertThat(caveat).contains("limit was not supplied"));
	}

	@Test
	void anUnknownMonitorIdIsRefused() {
		long unknown = otherMonitorId + 1_000;

		assertThat(error("list_uptime_incidents", Map.of("monitor_id", unknown)))
			.contains("no Uptime Monitor has the id " + unknown)
			.contains("list_uptime_monitors");
	}

	@Test
	void listFailedUptimeChecksReturnsAnIncidentsChecksNewestFirstWithWhatTheUrlAnswered() {
		JsonNode result = call("list_failed_uptime_checks",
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
	void listFailedUptimeChecksLeavesOutWhatACheckDidNotRecord() {
		JsonNode result = call("list_failed_uptime_checks",
				Map.of("monitor_id", monitorId, "incident_id", openIncidentId, "limit", 1));

		JsonNode check = result.path("failed_checks").get(0);
		assertThat(check.path("failure_kind").asString()).isEqualTo("timeout");
		assertThat(check.has("status_code")).isFalse();
		assertThat(check.has("final_url")).isFalse();
		assertThat(check.has("response_excerpt")).isFalse();
		assertThat(check.has("response_headers")).isFalse();
	}

	@Test
	void listFailedUptimeChecksPagesFromWhereItStopped() {
		JsonNode first = call("list_failed_uptime_checks", Map.of("monitor_id", monitorId, "incident_id", openIncidentId));

		assertThat(first.path("failed_checks")).hasSize(UptimeFailedChecksTool.DEFAULT_LIMIT);
		assertThat(caveats(first)).anySatisfy(caveat -> assertThat(caveat).contains("next_cursor"));
		JsonNode second = call("list_failed_uptime_checks", Map.of("monitor_id", monitorId, "incident_id",
				openIncidentId, "cursor", first.path("next_cursor").asString()));

		assertThat(second.path("failed_checks").valueStream().map(check -> check.path("checked_at").asString()))
			.containsExactly(at(openDay, 12, 1).toInstant().toString(), at(openDay, 12, 0).toInstant().toString());
		assertThat(second.has("next_cursor")).isFalse();
	}

	@Test
	void listFailedUptimeChecksScopesToAWindowAndExplainsChecksThatOpenedNoIncident() {
		JsonNode result = call("list_failed_uptime_checks",
				Map.of("monitor_id", monitorId, "from", at(openDay, 8, 0).toInstant().toString(), "to",
						at(openDay, 12, OPEN_INCIDENT_CHECKS).toInstant().toString(), "limit", 50));

		assertThat(result.path("failed_checks")).hasSize(OPEN_INCIDENT_CHECKS + 1);
		assertThat(result.path("window").path("from").asString()).isEqualTo(at(openDay, 8, 0).toInstant().toString());
		JsonNode stray = result.path("failed_checks").get(OPEN_INCIDENT_CHECKS);
		assertThat(stray.path("checked_at").asString()).isEqualTo(at(openDay, 8, 0).toInstant().toString());
		assertThat(stray.has("incident_id")).isFalse();
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("without incident_id")
			.contains("opened no Incident"));
		assertThat(caveats(result)).noneSatisfy(caveat -> assertThat(caveat).contains("fewer than its checks_failed"));

		JsonNode beforeTheLast = call("list_failed_uptime_checks",
				Map.of("monitor_id", monitorId, "from", at(openDay, 8, 1).toInstant().toString(), "to",
						at(openDay, 12, OPEN_INCIDENT_CHECKS - 1).toInstant().toString(), "limit", 50));
		assertThat(beforeTheLast.path("failed_checks")).hasSize(OPEN_INCIDENT_CHECKS - 1);
	}

	@Test
	void listFailedUptimeChecksWarnsThatAnOldIncidentMayReturnFewerChecksThanItCounts() {
		JsonNode result = call("list_failed_uptime_checks",
				Map.of("monitor_id", monitorId, "incident_id", closedIncidentId));

		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("fewer than its checks_failed"));
	}

	@Test
	void listFailedUptimeChecksOnlyExplainsChecksWithoutAnIncidentWhenThereAreSome() {
		JsonNode result = call("list_failed_uptime_checks",
				Map.of("monitor_id", monitorId, "incident_id", closedIncidentId));

		assertThat(caveats(result)).noneSatisfy(caveat -> assertThat(caveat).contains("without incident_id"));
	}

	@Test
	void listFailedUptimeChecksSaysWhenItAppliedItsDefaultLimit() {
		assertThat(caveats(call("list_failed_uptime_checks", Map.of("monitor_id", monitorId))))
			.anySatisfy(caveat -> assertThat(caveat).contains("at most " + UptimeFailedChecksTool.DEFAULT_LIMIT));
		assertThat(caveats(call("list_failed_uptime_checks", Map.of("monitor_id", monitorId, "limit", 10))))
			.noneSatisfy(caveat -> assertThat(caveat).contains("limit was not supplied"));
	}

	@Test
	void anIncidentOfAnotherMonitorIsRefusedRatherThanAnsweredEmpty() {
		assertThat(error("list_failed_uptime_checks", Map.of("monitor_id", monitorId, "incident_id", otherIncidentId)))
			.contains("Incident " + otherIncidentId + " belongs to Uptime Monitor " + otherMonitorId + ", not "
					+ monitorId);
	}

	@Test
	void anUnknownIncidentIdIsRefused() {
		long unknown = otherIncidentId + 1_000;

		assertThat(error("list_failed_uptime_checks", Map.of("monitor_id", monitorId, "incident_id", unknown)))
			.contains("no Incident has the id " + unknown)
			.contains("list_uptime_incidents");
	}

	@Test
	void listFailedUptimeChecksRefusesWhatListUptimeIncidentsRefuses() {
		assertThat(error("list_failed_uptime_checks", Map.of("monitor_id", otherMonitorId + 1_000)))
			.contains("no Uptime Monitor has the id");
		assertThat(error("list_failed_uptime_checks", Map.of("monitor_id", monitorId, "from", "yesterday")))
			.contains("from must be an ISO-8601 instant");
	}

	@Test
	void aMalformedCursorIsRefused() {
		assertThat(error("list_failed_uptime_checks", Map.of("monitor_id", monitorId, "cursor", "not-a-cursor")))
			.contains("cursor")
			.contains("next_cursor");
	}

	@Test
	void aMonitorReportsItsLastCheckAndOnlyAnIncidentThatIsOpen() {
		JsonNode monitors = call("list_uptime_monitors", Map.of("project_slugs", List.of(slug))).path("monitors");

		JsonNode afterOneFailure = monitor(monitors, oneFailureMonitorId);
		assertThat(afterOneFailure.path("last_check").asString()).isEqualTo("failed");
		assertThat(afterOneFailure.has("open_incident")).isFalse();
		JsonNode recovered = monitor(monitors, recoveredMonitorId);
		assertThat(recovered.path("last_check").asString()).isEqualTo("succeeded");
		assertThat(recovered.has("open_incident")).isFalse();
		JsonNode unchecked = monitor(monitors, otherMonitorId);
		assertThat(unchecked.path("last_check").asString()).isEqualTo("none");
		JsonNode down = monitor(monitors, monitorId);
		assertThat(down.path("last_check").asString()).isEqualTo("failed");
		assertThat(down.path("open_incident").path("id").asLong()).isEqualTo(openIncidentId);
		assertThat(monitors.findValues("status")).isEmpty();
	}

	private static JsonNode monitor(JsonNode monitors, long id) {
		return monitors.valueStream().filter(monitor -> monitor.path("id").asLong() == id).findFirst().orElseThrow();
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

	private void success(long monitor, OffsetDateTime checkedAt) {
		jdbc.sql("INSERT INTO uptime_check (monitor_id, checked_at, success, status_code, latency_ms) "
				+ "VALUES (?, ?, true, 200, 42)").param(monitor).param(checkedAt).update();
	}

	private void timeout(long monitor, OffsetDateTime checkedAt, Long incident) {
		jdbc.sql("""
				INSERT INTO uptime_check (monitor_id, checked_at, success, latency_ms, error, failure_kind, requested_url,
					incident_id)
				VALUES (?, ?, false, 10000, 'connect timed out', 'timeout', 'https://shop.example.invalid/health', ?)
				""").param(monitor).param(checkedAt).param(incident).update();
	}

}
