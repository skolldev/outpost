package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.McpTestClient;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class ToolErrorMessagesIntegrationTest {

	private static final List<String> TABLES = List.of("uptime_check", "uptime_incident", "uptime_monitor", "span",
			"txn", "log_record", "log_attribute_key", "event", "issue", "release", "environment", "project", "api_token");

	private static final String EVENT_ID = "0f4c2f4e-9b3a-4a1e-8f2b-6d5c1a2b3c4d";

	private static final Instant AT = Instant.now().truncatedTo(ChronoUnit.SECONDS).minusSeconds(60);

	private static final Pattern JAVA_CLASS_NAME = Pattern
		.compile("\\b(?:[a-z]\\w*\\.)+[A-Z]\\w*|\\b[A-Z][a-z]+(?:[A-Z][a-z]+)+");

	private static final long UNKNOWN_ID = 999_999_999_999L;

	private record Call(String tool, Map<String, Object> arguments) {
	}

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	McpTestClient client;

	String token;

	long shop;

	long monitorId;

	@BeforeEach
	void seed() {
		TABLES.forEach(table -> jdbc.sql("DELETE FROM " + table).update());
		shop = project("shop");
		project("billing");
		environment(shop, "prod");
		monitorId = monitor();
		token = ApiTokenRows.insert(jdbc, "errors", ApiTokenService.SCOPE_TELEMETRY_READ);
		client = new McpTestClient(port, mapper).connect(token);
	}

	@Test
	void aMissingRequiredInputSaysWhichToolReturnsIt() {
		Map<String, String> needed = Map.of("get_issue", "issue_id is required: an Issue id from list_issues.",
				"get_event_payload", "event_id is required: an Event id from get_issue or get_trace.", "get_trace",
				"trace_id is required: a Trace ID from get_issue, list_log_records or list_transactions.",
				"list_log_attribute_values", "key is required: a key from list_log_attribute_keys.", "list_transactions",
				"project_slug is required: a slug from list_projects.", "list_failed_uptime_checks",
				"monitor_id is required: a Monitor id from list_uptime_monitors.");

		needed.forEach((tool, sentence) -> assertThat(refusal(tool, Map.of())).isEqualTo(sentence));
		assertThat(refusal("list_transactions", Map.of("project_slug", "shop")))
			.isEqualTo("name is required: a Transaction Group name from performance_overview.");
	}

	@Test
	void anUnknownProjectSlugListsTheSlugsWhileThereAreAtMostTwenty() {
		assertThat(refusal("list_issues", Map.of("project_slugs", List.of("shop", "nope"))))
			.isEqualTo("No Project has the slug 'nope'. Slugs: billing, shop.");
		assertThat(refusal("list_transactions", Map.of("project_slug", "Shop", "name", "GET /")))
			.isEqualTo("No Project has the slug 'Shop'. Slugs: billing, shop.");

		IntStream.rangeClosed(3, 20).forEach(i -> project("p%02d".formatted(i)));
		String twenty = IntStream.rangeClosed(3, 20).mapToObj("p%02d"::formatted).collect(Collectors.joining(", "));
		assertThat(refusal("list_issues", Map.of("project_slugs", "nope")))
			.isEqualTo("No Project has the slug 'nope'. Slugs: billing, " + twenty + ", shop.");

		project("p21");
		assertThat(refusal("list_issues", Map.of("project_slugs", "nope")))
			.isEqualTo("No Project has the slug 'nope'. Slugs: list_projects lists them.");
	}

	@Test
	void anUnknownSlugOrEnvironmentNamePointsToListProjectsWhenThereIsNoneToList() {
		jdbc.sql("DELETE FROM project").update();

		assertThat(refusal("list_issues", Map.of("project_slugs", "nope")))
			.isEqualTo("No Project has the slug 'nope'. Slugs: list_projects lists them.");
		assertThat(refusal("list_issues", Map.of("environments", "nope"))).isEqualTo(
				"No telemetry has arrived under the Environment Name 'nope'. Names: list_projects lists them.");
	}

	@Test
	void anUnknownEnvironmentNameListsEachNameOnceWhileThereAreAtMostTwenty() {
		long billing = jdbc.sql("SELECT id FROM project WHERE slug = 'billing'").query(Long.class).single();
		environment(billing, "prod");
		environment(billing, "dev");
		for (Call call : List.of(new Call("list_issues", Map.of("environments", List.of("prod", "production"))),
				new Call("get_issue", Map.of("issue_id", 1, "environment", "production")))) {
			assertThat(refusal(call.tool(), call.arguments())).isEqualTo(
					"No telemetry has arrived under the Environment Name 'production'. Names: dev, prod.");
		}

		IntStream.rangeClosed(3, 20).forEach(i -> environment(shop, "e%02d".formatted(i)));
		String twenty = IntStream.rangeClosed(3, 20).mapToObj("e%02d"::formatted).collect(Collectors.joining(", "));
		assertThat(refusal("list_issues", Map.of("environments", "production"))).isEqualTo(
				"No telemetry has arrived under the Environment Name 'production'. Names: dev, " + twenty + ", prod.");

		environment(shop, "e21");
		assertThat(refusal("list_issues", Map.of("environments", "production"))).isEqualTo(
				"No telemetry has arrived under the Environment Name 'production'. Names: list_projects lists them.");
	}

	@Test
	void anUnknownReleaseListsTheTenNewestVersionsThatStartTheSameWay() {
		for (int patch = 10; patch <= 21; patch++) {
			release(shop, "payments-service@1.2." + patch, AT.plusSeconds(patch));
		}
		release(shop, "payments-service@1.3.0", AT.plusSeconds(90));
		release(shop, "payments-serviceX1.2.5", AT.plusSeconds(91));
		long billing = jdbc.sql("SELECT id FROM project WHERE slug = 'billing'").query(Long.class).single();
		release(billing, "payments-service@1.2.10", AT.plusSeconds(60));

		assertThat(refusal("list_issues", Map.of("release", "payments-service@1.2.9")))
			.isEqualTo("No telemetry has arrived for the Release 'payments-service@1.2.9'. "
					+ "Known versions starting with 'payments-service@1.2.': payments-service@1.2.10, "
					+ IntStream.iterate(21, patch -> patch >= 13, patch -> patch - 1)
						.mapToObj(patch -> "payments-service@1.2." + patch)
						.collect(Collectors.joining(", "))
					+ ".");
	}

	@Test
	void anUnknownReleaseIsCutBeforeItsLastRunOfDigitsWhereverThatIs() {
		release(shop, "web_1%-rc7", AT);
		release(shop, "webX1Y-rc7", AT);
		release(shop, "main-build", AT);

		assertThat(refusal("list_issues", Map.of("release", "web_1%-rc12-dirty"))).isEqualTo(
				"No telemetry has arrived for the Release 'web_1%-rc12-dirty'. Known versions starting with 'web_1%-rc': "
						+ "web_1%-rc7.");
		assertThat(refusal("list_issues", Map.of("release", "main"))).isEqualTo(
				"No telemetry has arrived for the Release 'main'. Known versions starting with 'main': main-build.");
		assertThat(refusal("list_issues", Map.of("release", "shop@1.0.0"))).isEqualTo(
				"No telemetry has arrived for the Release 'shop@1.0.0'. Known versions starting with 'shop@1.0.': "
						+ "list_projects lists each Project's recent ones.");
		assertThat(refusal("list_issues", Map.of("release", "20261201"))).startsWith(
				"No telemetry has arrived for the Release '20261201'. Known versions: ").contains("main-build", "web_1%-rc7");
	}

	@Test
	void everyToolThatTakesAReleaseOrEnvironmentsRefusesAnUnknownOne() {
		Map<String, Map<String, Object>> required = Map.of("list_issues", Map.of(), "list_log_records", Map.of(),
				"list_log_attribute_values", Map.of("key", "order.id"), "performance_overview", Map.of(),
				"list_transactions", Map.of("project_slug", "shop", "name", "GET /"));
		required.forEach((tool, arguments) -> {
			assertThat(refusal(tool, with(arguments, "environments", "nope"))).as(tool)
				.isEqualTo("No telemetry has arrived under the Environment Name 'nope'. Names: prod.");
			assertThat(refusal(tool, with(arguments, "release", "nope"))).as(tool)
				.startsWith("No telemetry has arrived for the Release 'nope'. ");
		});
	}

	@Test
	void aTimeThatCannotBeReadShowsWhatTheInputTakes() {
		assertThat(refusal("list_issues", Map.of("from", "yesterday")))
			.isEqualTo("from must be an ISO-8601 instant such as 2026-12-01T00:00:00Z, or a duration such as PT1H, P7D or "
					+ "P2W; got 'yesterday'.");
		assertThat(refusal("list_issues", Map.of("from", "P1X")))
			.isEqualTo("from must be an ISO-8601 instant such as 2026-12-01T00:00:00Z, or a duration such as PT1H, P7D or "
					+ "P2W; got 'P1X'.");
		assertThat(refusal("list_issues", Map.of("to", "yesterday")))
			.isEqualTo("to must be an ISO-8601 instant such as 2026-12-01T00:00:00Z, or a duration such as PT1H, P7D or "
					+ "P2W; got 'yesterday'.");
		assertThat(refusal("list_issues", Map.of("from", "P1M")))
			.isEqualTo("from takes weeks, days, hours, minutes or seconds, such as P30D; got 'P1M'.");
		assertThat(refusal("list_issues", Map.of("from", "P3000000D")))
			.isEqualTo("from is out of range; use a time between 1970 and 9999; got 'P3000000D'.");
		assertThat(refusal("list_issues", Map.of("to", "1969-12-31T23:59:59Z")))
			.isEqualTo("to is out of range; use a time between 1970 and 9999; got '1969-12-31T23:59:59Z'.");
	}

	@Test
	void aWindowThatDoesNotRunForwardsShowsBothItsEnds() {
		String to = "2026-12-01T00:00:00Z";
		Map<String, String> startByFrom = Map.of("2026-12-02T00:00:00Z", "2026-12-02T00:00:00Z", to, to, "PT0S", to, "P-2D",
				"2026-12-03T00:00:00Z");

		startByFrom.forEach((from, start) -> assertThat(refusal("list_issues", Map.of("from", from, "to", to)))
			.isEqualTo("from (" + start + ") must be before to (2026-12-01T00:00:00Z)."));
	}

	@Test
	void anUptimeWindowThatEndsBeforeWhatIsReadSaysHowFarBackItMayEnd() {
		String to = Instant.now().minus(Duration.ofDays(91)).truncatedTo(ChronoUnit.SECONDS).toString();

		for (String tool : List.of("list_uptime_incidents", "list_failed_uptime_checks")) {
			assertThat(refusal(tool, Map.of("monitor_id", monitorId, "to", to))).isEqualTo("to (" + to
					+ ") is more than 90 days back, which is as far as Uptime Checks and Incidents are read; pass a later to.");
		}
	}

	@Test
	void anIdNothingHasNamesTheToolThatListsThem() {
		assertThat(refusal("get_issue", Map.of("issue_id", UNKNOWN_ID)))
			.isEqualTo("No Issue has the id 999999999999. list_issues lists them; retention may have removed it.");
		assertThat(refusal("get_event_payload", Map.of("event_id", EVENT_ID))).isEqualTo("No Event has the id " + EVENT_ID
				+ ". get_issue and get_trace return Event ids; retention may have removed it.");
		assertThat(refusal("get_trace", Map.of("trace_id", "F".repeat(32))))
			.isEqualTo("Nothing received carries the Trace ID " + "f".repeat(32)
					+ ". It may not have been sampled, or retention may have removed it.");
		for (String tool : List.of("list_uptime_incidents", "list_failed_uptime_checks")) {
			assertThat(refusal(tool, Map.of("monitor_id", UNKNOWN_ID)))
				.isEqualTo("No Uptime Monitor has the id 999999999999. list_uptime_monitors lists them.");
		}
		assertThat(refusal("list_failed_uptime_checks", Map.of("monitor_id", monitorId, "incident_id", UNKNOWN_ID)))
			.isEqualTo("No Incident has the id 999999999999. list_uptime_incidents lists a Monitor's Incidents.");
	}

	@Test
	void anIncidentOfAnotherMonitorNamesTheMonitorToPass() {
		long other = monitor();
		long incident = jdbc
			.sql("INSERT INTO uptime_incident (monitor_id, opened_at, last_error) VALUES (?, ?, 'timeout') RETURNING id")
			.param(other)
			.param(Timestamp.from(AT))
			.query(Long.class)
			.single();

		assertThat(refusal("list_failed_uptime_checks", Map.of("monitor_id", monitorId, "incident_id", incident)))
			.isEqualTo("Incident " + incident + " belongs to Uptime Monitor " + other + ", not " + monitorId
					+ "; pass monitor_id " + other + ".");
	}

	@Test
	void aCursorFromAnotherQueryOrNoToolSaysWhatToPass() {
		transaction("http.server");
		transaction("http.server");
		Map<String, Object> group = Map.of("project_slug", "shop", "name", "GET /orders", "limit", 1);
		String cursor = client.callTool(token, "list_transactions", group).path("next_cursor").asString();

		assertThat(refusal("list_transactions", with(with(group, "cursor", cursor), "sort", "start_ts")))
			.isEqualTo("This cursor belongs to a different query. Pass next_cursor with the same other inputs, or omit "
					+ "cursor for the first page.");
		for (String notFromTheTool : List.of(cursor, "nope")) {
			assertThat(refusal("list_issues", Map.of("cursor", notFromTheTool)))
				.isEqualTo("cursor is not a next_cursor from list_issues; omit it for the first page.");
		}
	}

	@Test
	void aGroupNameWithSeveralOpsListsThem() {
		transaction("http.server");
		transaction("navigation");
		transaction(null);

		assertThat(refusal("list_transactions", Map.of("project_slug", "shop", "name", "GET /orders")))
			.isEqualTo("The Transaction Group name 'GET /orders' has several ops in this window: http.server, navigation, "
					+ "(none). Pass one as op.");
	}

	@Test
	void aMalformedAttributeFilterShowsTheFormItsInputTakes() {
		for (Call call : logTools()) {
			for (String entry : List.of("=4711", "=", " = x")) {
				assertThat(refusal(call.tool(), with(call.arguments(), "attribute_filters", List.of("level", entry))))
					.isEqualTo("attribute_filters entry '" + entry.strip() + "' must be key=value or key.");
			}
			for (String entry : List.of("=4711", "order.id")) {
				assertThat(refusal(call.tool(),
						with(call.arguments(), "excluded_attribute_values", List.of("order.id=1", entry))))
					.isEqualTo("excluded_attribute_values entry '" + entry + "' must be key=value.");
			}
		}
	}

	@Test
	void anAttributeKeyFilteredTwiceOrBothWaysIsRefused() {
		for (Call call : logTools()) {
			for (String again : List.of("order.id=2", "order.id", "order.id=1")) {
				assertThat(refusal(call.tool(),
						with(call.arguments(), "attribute_filters", List.of("order.id=1", "level=2", again))))
					.isEqualTo("attribute_filters names 'order.id' twice. A key takes one value to match.");
			}
			for (String matched : List.of("order.id=1", "order.id")) {
				assertThat(refusal(call.tool(), with(with(call.arguments(), "attribute_filters", matched),
						"excluded_attribute_values", List.of("level=2", "order.id=3"))))
					.isEqualTo("'order.id' is in both attribute_filters and excluded_attribute_values. A key takes one value "
							+ "to match or any number to leave out, not both.");
			}
		}
	}

	@Test
	void attributeFiltersOnDifferentKeysAndSeveralValuesLeftOutAreAccepted() {
		for (Call call : logTools()) {
			Map<String, Object> arguments = with(with(call.arguments(), "attribute_filters", List.of("a=1", "b", "c=")),
					"excluded_attribute_values", List.of("order.id=1", "order.id=2", "d=x=y"));
			assertThat(client.callTool(token, call.tool(), arguments).path("caveats").size()).isPositive();
		}
	}

	@Test
	void aPayloadKeyThatIsAbsentListsTheKeysThereAre() {
		long issue = jdbc.sql("""
				INSERT INTO issue (project_id, fingerprint, title, level, status, first_seen, last_seen, event_count,
				                   users_affected)
				VALUES (?, 'fp-1', 'boom', 'error', 'unresolved', ?, ?, 1, 0) RETURNING id
				""").param(shop).param(Timestamp.from(AT)).param(Timestamp.from(AT)).query(Long.class).single();
		jdbc.sql("""
				INSERT INTO event (id, project_id, issue_id, environment, "timestamp", level, data)
				VALUES (?, ?, ?, 'prod', ?, 'error', '{"tags": {}, "user": {}}'::jsonb)
				""").param(UUID.fromString(EVENT_ID)).param(shop).param(issue).param(Timestamp.from(AT)).update();

		assertThat(refusal("get_event_payload", Map.of("event_id", EVENT_ID, "keys", List.of("tags", "nope"))))
			.isEqualTo("The payload has no key 'nope'. Its keys: tags, user.");

		jdbc.sql("UPDATE event SET data = '{}'::jsonb").update();
		assertThat(refusal("get_event_payload", Map.of("event_id", EVENT_ID, "keys", "tags")))
			.isEqualTo("The payload has no key 'tags'. Its keys: none.");
	}

	@Test
	void aRefusalThatRepeatsALongInputIsCut() {
		String slug = "s".repeat(6_000);

		assertThat(refusal("list_issues", Map.of("project_slugs", slug)))
			.isEqualTo("No Project has the slug '" + "s".repeat(4_975) + "…[+1049 chars, not retrievable]");
	}

	@Test
	void noRefusalCarriesTextFromALibraryOrTheDatabase() {
		List<Call> refused = new ArrayList<>();
		for (Object wrong : List.of("many", 2.5, 0, 1e300, true, List.of(1), Map.of("a", 1), "9".repeat(40))) {
			refused.add(new Call("list_issues", Map.of("limit", wrong)));
			refused.add(new Call("list_uptime_monitors", Map.of("days", wrong)));
		}
		for (Object wrong : List.of("first", 2.5, "9".repeat(40), List.of(1))) {
			refused.add(new Call("get_issue", Map.of("issue_id", wrong)));
			refused.add(new Call("list_failed_uptime_checks", Map.of("monitor_id", wrong)));
		}
		for (Object wrong : List.of(7, List.of("a"), Map.of("a", 1), "nul\0")) {
			refused.add(new Call("list_issues", Map.of("title_contains", wrong)));
			refused.add(new Call("list_issues", Map.of("sort", wrong)));
			refused.add(new Call("list_issues", Map.of("from", wrong)));
			refused.add(new Call("list_issues", Map.of("cursor", wrong)));
			refused.add(new Call("get_trace", Map.of("trace_id", wrong)));
			refused.add(new Call("get_event_payload", Map.of("event_id", wrong)));
		}
		for (Object wrong : List.of(7, List.of(7), List.of(" "), "[\"shop\"]", "{}", "nul\0", List.of("nul\0"))) {
			refused.add(new Call("list_issues", Map.of("project_slugs", wrong)));
			refused.add(new Call("list_log_records", Map.of("attribute_filters", wrong)));
		}
		for (String wrong : List.of("P", "PT", "P1DT", "P99999999999999D", "PT9223372036854775807S", "P1M", "P1Y", "PT0S",
				"P-1D", "2026-13-01T00:00:00Z", "+300000-01-01T00:00:00Z", "1969-01-01T00:00:00Z", "9".repeat(40))) {
			refused.add(new Call("list_issues", Map.of("from", wrong, "to", "2026-12-01T00:00:00Z")));
		}
		for (String wrong : List.of("%%%", "bm9wZQ", "eJwDAAAAAAE")) {
			refused.add(new Call("list_issues", Map.of("cursor", wrong)));
		}
		refused.add(new Call("list_issues", Map.of("status", "any")));
		refused.add(new Call("list_issues", Map.of("project", "shop")));
		refused.add(new Call("list_projects", Map.of("limit", 1)));
		refused.add(new Call("get_issue", Map.of()));
		refused.add(new Call("get_trace", Map.of("trace_id", "xyz")));
		refused.add(new Call("get_event_payload", Map.of("event_id", "1-2-3-4-5")));
		refused.add(new Call("list_log_records", Map.of("attribute_filters", "=1")));
		refused.add(new Call("list_log_records", Map.of("excluded_attribute_values", "a")));
		refused.add(new Call("list_log_records", Map.of("attribute_filters", List.of("a", "a"))));
		refused.add(new Call("list_log_records", Map.of("attribute_filters", "a", "excluded_attribute_values", "a=1")));

		assertThat(refused).allSatisfy(call -> assertThat(refusal(call.tool(), call.arguments())).endsWith(".")
			.doesNotContain("SQL", "Exception", "PreparedStatement")
			.doesNotContainPattern(JAVA_CLASS_NAME));
		assertThat(List.of("java.lang.Long", "got a LinkedHashMap"))
			.allSatisfy(leak -> assertThat(leak).containsPattern(JAVA_CLASS_NAME));
	}

	private static List<Call> logTools() {
		return List.of(new Call("list_log_records", Map.of()),
				new Call("list_log_attribute_values", Map.of("key", "order.id")));
	}

	private static Map<String, Object> with(Map<String, Object> arguments, String name, Object value) {
		Map<String, Object> extended = new HashMap<>(arguments);
		extended.put(name, value);
		return extended;
	}

	private String refusal(String tool, Map<String, Object> arguments) {
		return client.refusal(token, tool, arguments);
	}

	private long project(String slug) {
		return jdbc.sql("INSERT INTO project (slug, name, platform) VALUES (?, ?, 'java') RETURNING id")
			.param(slug)
			.param(slug)
			.query(Long.class)
			.single();
	}

	private void environment(long project, String name) {
		jdbc.sql("INSERT INTO environment (project_id, name) VALUES (?, ?)").param(project).param(name).update();
	}

	private void release(long project, String version, Instant createdAt) {
		jdbc.sql("INSERT INTO release (project_id, version, created_at) VALUES (?, ?, ?)")
			.param(project)
			.param(version)
			.param(Timestamp.from(createdAt))
			.update();
	}

	private long monitor() {
		return jdbc.sql("""
				INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, next_check_at)
				VALUES (?, 'prod', 'https://example.invalid/health', 60, now() + interval '1 day') RETURNING id
				""").param(shop).query(Long.class).single();
	}

	private void transaction(String op) {
		jdbc.sql("""
				INSERT INTO txn (id, project_id, environment, trace_id, span_id, name, op, start_ts, end_ts, duration_ms,
				                 status, data)
				VALUES (gen_random_uuid(), ?, 'prod', ?, '00000000000000aa', 'GET /orders', ?, ?, ?, 5, 'ok', '{}'::jsonb)
				""")
			.param(shop)
			.param("a".repeat(32))
			.param(op)
			.param(Timestamp.from(AT))
			.param(Timestamp.from(AT))
			.update();
	}

}
