package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.McpTestClient;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class ToolTransportsIntegrationTest {

	private static final String TRACE_ID = "c0ffee00c0ffee00c0ffee00c0ffee00";

	private static final String CHECKOUT = "POST /api/checkout — übersicht";

	private static final List<String> TABLES = List.of("uptime_check", "uptime_incident", "uptime_monitor", "span",
			"txn", "log_record", "log_attribute_key", "event", "issue", "release", "environment", "project", "api_token");

	private record Answer(HttpStatus status, String text) {
	}

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	@Autowired
	DataSource dataSource;

	McpTestClient client;

	String token;

	Instant at;

	long issueId;

	UUID eventId;

	long monitorId;

	long incidentId;

	@BeforeAll
	void seed() {
		TABLES.forEach(table -> jdbc.sql("DELETE FROM " + table).update());
		at = Instant.now().truncatedTo(ChronoUnit.SECONDS).minusSeconds(60);
		long shop = project("shop");
		project("billing");
		jdbc.sql("INSERT INTO environment (project_id, name) VALUES (?, 'prod')").param(shop).update();
		jdbc.sql("INSERT INTO release (project_id, version) VALUES (?, 'shop@1.0.0')").param(shop).update();
		seedTelemetry(shop);
		seedUptime(shop);
		token = ApiTokenRows.insert(jdbc, "transports", ApiTokenService.SCOPE_TELEMETRY_READ);
		client = new McpTestClient(port, mapper).connect(token);
	}

	@Test
	void everyToolListsOnlyWhatAnAgentNeedsToCallIt() {
		JsonNode tools = client.rpc(token, "tools/list", Map.of()).path("tools");

		assertThat(tools.size()).isEqualTo(13);
		assertThat(tools.valueStream()).allSatisfy(tool -> {
			assertThat(tool.propertyNames()).containsExactlyInAnyOrder("name", "description", "inputSchema",
					"annotations");
			assertThat(tool.path("annotations")).isEqualTo(mapper.readTree("""
					{"readOnlyHint": true, "openWorldHint": false}"""));
			JsonNode schema = tool.path("inputSchema");
			assertThat(schema.path("type").asString()).isEqualTo("object");
			assertThat(schema.path("additionalProperties")).isEqualTo(mapper.readTree("false"));
			assertThat(schema.has("properties")).isTrue();
			assertThat(schema.findValues("$schema")).isEmpty();
			assertThat(schema.findValues("format")).isEmpty();
		});
	}

	@Test
	void aSchemaCarriesItsDefaultsBoundsAndChoices() {
		assertThat(schema("list_issues").path("properties").path("limit")).isEqualTo(mapper.readTree("""
				{"type": "integer", "default": 25, "minimum": 1, "maximum": 50,
				 "description": "Issues to return. Defaults to 25, at most 50."}"""));
		JsonNode status = schema("list_issues").path("properties").path("status");
		assertThat(status.path("enum")).isEqualTo(mapper.readTree("""
				["unresolved", "resolved", "muted"]"""));
		assertThat(status.path("default").asString()).isEqualTo("unresolved");
		assertThat(schema("list_issues").path("properties").path("from").path("default").asString()).isEqualTo("P14D");
		assertThat(schema("list_issues").path("properties").path("project_slugs").path("items"))
			.isEqualTo(mapper.readTree("""
					{"type": "string"}"""));
		assertThat(bounds("list_log_records", "limit")).containsExactly(25, 1, 100);
		assertThat(bounds("list_transactions", "limit")).containsExactly(10, 1, 50);
		assertThat(bounds("performance_overview", "limit")).containsExactly(20, 1, 100);
		assertThat(bounds("list_uptime_incidents", "limit")).containsExactly(20, 1, 100);
		assertThat(bounds("list_failed_uptime_checks", "limit")).containsExactly(10, 1, 50);
		assertThat(bounds("get_issue", "log_window_minutes")).containsExactly(5, 1, 60);
		assertThat(bounds("list_uptime_monitors", "days")).containsExactly(7, 1, 90);
	}

	@Test
	void aSchemaNamesItsRequiredInputsOnlyWhenItHasSome() {
		assertThat(schema("list_transactions").path("required")).isEqualTo(mapper.readTree("""
				["project_slug", "name"]"""));
		assertThat(schema("get_trace").path("required")).isEqualTo(mapper.readTree("""
				["trace_id"]"""));
		assertThat(schema("list_log_attribute_values").path("required")).isEqualTo(mapper.readTree("""
				["key"]"""));
		assertThat(schema("list_log_attribute_keys").path("properties").propertyNames())
			.containsExactlyInAnyOrder("project_slugs", "from");
		assertThat(schema("list_issues").has("required")).isFalse();
		assertThat(schema("list_projects")).isEqualTo(mapper.readTree("""
				{"type": "object", "properties": {}, "additionalProperties": false}"""));
	}

	@Test
	void everyToolAnswersWithTheSameBytesOnBothTransports() {
		String from = at.minusSeconds(3600).toString();
		String to = at.plusSeconds(3600).toString();
		Map<String, Object> window = Map.of("from", from, "to", to);
		Map<String, Map<String, Object>> calls = Map.ofEntries(Map.entry("list_projects", Map.of()),
				Map.entry("list_issues", window),
				Map.entry("get_issue", Map.of("issue_id", issueId, "from", from, "to", to)),
				Map.entry("get_event_payload", Map.of("event_id", eventId.toString())), Map.entry("list_log_records", window),
				Map.entry("list_log_attribute_keys", Map.of("from", from)),
				Map.entry("list_log_attribute_values", Map.of("key", "order.id", "from", from, "to", to)), Map.entry("get_trace", Map.of("trace_id", TRACE_ID)),
				Map.entry("performance_overview", window),
				Map.entry("list_transactions",
						Map.of("project_slug", "shop", "name", CHECKOUT, "op", "http.server", "from", from, "to", to)),
				Map.entry("list_uptime_monitors", Map.of()),
				Map.entry("list_uptime_incidents", window),
				Map.entry("list_failed_uptime_checks",
						Map.of("monitor_id", monitorId, "from", from, "to", to)));

		List<String> listed = client.rpc(token, "tools/list", Map.of())
			.path("tools")
			.valueStream()
			.map(tool -> tool.path("name").asString())
			.toList();
		assertThat(calls.keySet()).containsExactlyInAnyOrderElementsOf(listed);
		calls.forEach((tool, arguments) -> {
			Answer overHttp = overHttp(tool, arguments);
			assertThat(overHttp.status()).as("%s: %s", tool, overHttp.text()).isEqualTo(HttpStatus.OK);
			String overMcp = overMcp(tool, arguments, false);
			if (tool.equals("list_uptime_monitors")) {
				assertThat(withoutWindowEnd(overHttp.text())).as(tool).isEqualTo(withoutWindowEnd(overMcp));
			}
			else {
				assertThat(overHttp.text()).as(tool).isEqualTo(overMcp);
			}
			assertThat(overHttp.text()).as("%s is compact", tool).startsWith("{\"").doesNotContain("\n");
		});
	}

	private static String withoutWindowEnd(String uptimeMonitors) {
		String without = uptimeMonitors.replaceFirst("\"to\":\"[^\"]+\"", "");
		assertThat(without).isNotEqualTo(uptimeMonitors);
		return without;
	}

	@Test
	void anInputTheToolDoesNotTakeIsRefusedWithTheOnesItTakes() {
		assertThat(refusal("list_issues", Map.of("project_slug", "shop"))).isEqualTo("Unknown input 'project_slug'. "
				+ "list_issues takes: project_slugs, environments, status, release, title_contains, from, to, sort, limit, cursor.");
		assertThat(refusal("list_projects", Map.of("limit", 5)))
			.isEqualTo("Unknown input 'limit'. list_projects takes no inputs.");
	}

	@Test
	void nullAnEmptyListAndABlankStringMeanOmitted() {
		Map<String, Object> omitted = new HashMap<>();
		omitted.put("project_slugs", List.of());
		omitted.put("environments", null);
		omitted.put("release", "");
		omitted.put("limit", null);
		omitted.put("from", " ");
		omitted.put("sort", "");

		answers("list_issues", omitted).forEach(result -> {
			assertThat(result.path("issues").size()).isEqualTo(1);
			assertThat(result.path("caveats").toString()).contains("limit was not supplied", "from was not supplied");
		});
	}

	@Test
	void aRequiredInputThatIsMissingOrBlankIsRefused() {
		assertThat(refusal("get_trace", Map.of())).isEqualTo("trace_id is required: 32-character hex Trace ID.");
		assertThat(refusal("list_transactions", Map.of("project_slug", "shop", "name", " ")))
			.startsWith("name is required: ");
	}

	@Test
	void aWholeNumberMayArriveAsDigitsInAString() {
		for (Object two : List.of(2, "2", " 2 ", 2.0)) {
			answers("list_log_records", Map.of("limit", two, "project_slugs", List.of("shop")))
				.forEach(result -> assertThat(result.path("log_records").size()).as("%s", two).isEqualTo(2));
		}
		answers("list_log_records", Map.of("limit", "1"))
			.forEach(result -> assertThat(result.path("log_records").size()).isEqualTo(1));
		answers("get_issue", Map.of("issue_id", String.valueOf(issueId)))
			.forEach(result -> assertThat(result.path("issue").path("id").asLong()).isEqualTo(issueId));
	}

	@Test
	void twentyFiveAsAStringIsReadAsTheLimitTwentyFive() {
		answers("list_issues", Map.of("limit", "25")).forEach(result -> {
			assertThat(result.path("issues").size()).isEqualTo(1);
			assertThat(result.path("caveats").toString()).doesNotContain("limit was not supplied");
		});
	}

	@Test
	void anythingElseForAWholeNumberIsRefused() {
		assertThat(refusal("list_issues", Map.of("limit", "many")))
			.isEqualTo("limit must be an integer from 1 to 50; got \"many\".");
		for (Object wrong : List.of(2.5, "2.5", "+2", "٢", true, List.of(2), 1e300, "9".repeat(19), "9".repeat(40))) {
			assertThat(refusal("list_issues", Map.of("limit", wrong))).as("%s", wrong)
				.startsWith("limit must be an integer from 1 to 50; got ");
		}
		assertThat(refusal("get_issue", Map.of("issue_id", "SHOP-1")))
			.isEqualTo("issue_id must be an integer; got \"SHOP-1\".");
	}

	@Test
	void aWholeNumberOutsideItsBoundsIsRefusedRatherThanClamped() {
		assertThat(refusal("list_issues", Map.of("limit", 500)))
			.isEqualTo("limit must be an integer from 1 to 50; got 500.");
		assertThat(refusal("list_issues", Map.of("limit", 51))).startsWith("limit must be");
		assertThat(refusal("list_issues", Map.of("limit", 0))).startsWith("limit must be");
		assertThat(refusal("list_issues", Map.of("limit", 4_294_967_297L))).startsWith("limit must be");
		assertThat(refusal("performance_overview", Map.of("limit", 101)))
			.isEqualTo("limit must be an integer from 1 to 100; got 101.");
		assertThat(refusal("list_uptime_monitors", Map.of("days", 91)))
			.isEqualTo("days must be an integer from 1 to 90; got 91.");
		assertThat(refusal("get_issue", Map.of("issue_id", issueId, "log_window_minutes", 61)))
			.isEqualTo("log_window_minutes must be an integer from 1 to 60; got 61.");

		answers("list_issues", Map.of("limit", 50))
			.forEach(result -> assertThat(result.path("issues").size()).isEqualTo(1));
		answers("list_issues", Map.of("limit", 1))
			.forEach(result -> assertThat(result.path("issues").size()).isEqualTo(1));
	}

	@Test
	void aBareStringIsReadAsAListOfOne() {
		answers("list_issues", Map.of("project_slugs", "shop"))
			.forEach(result -> assertThat(result.path("issues").size()).isEqualTo(1));
		answers("list_issues", Map.of("project_slugs", "billing"))
			.forEach(result -> assertThat(result.path("issues").size()).isZero());
	}

	@Test
	void jsonInsideAStringAndListsOfAnythingButStringsAreRefused() {
		assertThat(refusal("list_issues", Map.of("project_slugs", "[\"shop\"]"))).isEqualTo(
				"project_slugs must be a list of strings, such as [\"shop\"]; got \"[\\\"shop\\\"]\".");
		for (Object wrong : List.of(" {\"slug\": \"shop\"}", 7, Map.of("slug", "shop"), List.of("shop", 7),
				List.of("shop", " "))) {
			assertThat(refusal("list_issues", Map.of("project_slugs", wrong))).as("%s", wrong)
				.startsWith("project_slugs must be a list of strings");
		}
		assertThat(refusal("list_issues", Map.of("title_contains", List.of("customer"))))
			.isEqualTo("title_contains must be a string; got [\"customer\"].");
	}

	@Test
	void anIssueCountsTheApplicationUsersItAffectedInTheListAndOnItsOwn() {
		answers("list_issues", Map.of()).forEach(result -> assertThat(result.path("issues").get(0)
			.path("application_users_affected").asLong()).isEqualTo(3));
		answers("get_issue", Map.of("issue_id", issueId))
			.forEach(result -> assertThat(result.path("issue").path("application_users_affected").asLong()).isEqualTo(3));
	}

	@Test
	void aPageOfIssuesTooLargeToReturnEndsEarlyAndTheNextPageGoesOnFromThere() {
		long project = project("verbose");
		for (int i = 0; i < 12; i++) {
			jdbc.sql("""
					INSERT INTO issue (project_id, fingerprint, title, level, status, first_seen, last_seen, event_count)
					VALUES (?, ?, ?, 'error', 'unresolved', ?, ?, 1)
					""")
				.param(project)
				.param("verbose-" + i)
				.param(i + " " + "é".repeat(1_000))
				.param(Timestamp.from(at))
				.param(Timestamp.from(at))
				.update();
		}
		try {
			Map<String, Object> verbose = Map.of("project_slugs", "verbose", "limit", 50);
			JsonNode first = answers("list_issues", verbose).getFirst();
			assertThat(first.path("issues").size()).isEqualTo(7);
			assertThat(first.path("issues").toString().getBytes(StandardCharsets.UTF_8).length).isLessThan(17_500);
			assertThat(first.path("caveats").toString()).contains("More Issues matched than the 7 returned")
				.doesNotContain("raise limit");
			assertThat(answers("list_issues", Map.of("project_slugs", "verbose", "limit", 2)).getFirst().path("caveats")
				.toString()).contains("raise limit to at most 50");

			JsonNode second = answers("list_issues", Map.of("project_slugs", "verbose", "limit", 50, "cursor",
					first.path("next_cursor").asString()))
				.getFirst();
			assertThat(second.path("issues").size()).isEqualTo(5);
			assertThat(second.has("next_cursor")).isFalse();
			assertThat(Stream.of(first, second)
				.flatMap(page -> page.path("issues").valueStream())
				.map(issue -> issue.path("id").asLong())
				.distinct()).hasSize(12);

			jdbc.sql("UPDATE issue SET title = repeat('x', 18000) WHERE project_id = ?").param(project).update();
			assertThat(answers("list_issues", verbose).getFirst().path("issues").size()).isEqualTo(1);
		}
		finally {
			jdbc.sql("DELETE FROM issue WHERE project_id = ?").param(project).update();
			jdbc.sql("DELETE FROM project WHERE id = ?").param(project).update();
		}
	}

	@Test
	void rowsFitUpToTheByteBudgetCountingTheCommaAfterEach() {
		ToolSupport support = new ToolSupport(dataSource, mapper, 1);
		String fillsHalf = "x".repeat(8_747);

		assertThat(support.rowsThatFit(List.of(fillsHalf, fillsHalf), 50)).isEqualTo(2);
		assertThat(support.rowsThatFit(List.of(fillsHalf, fillsHalf + "x"), 50)).isEqualTo(1);
	}

	@Test
	void aFullPageOfIssuesDoesNotAdviseALimitHigherThanThereIs() {
		long project = project("crowded");
		jdbc.sql("""
				INSERT INTO issue (project_id, fingerprint, title, level, status, first_seen, last_seen, event_count)
				SELECT ?, 'crowded-' || g, 'Crowded', 'error', 'unresolved', ?, ?, 1 FROM generate_series(1, 51) g
				""").param(project).param(Timestamp.from(at)).param(Timestamp.from(at)).update();
		try {
			answers("list_issues", Map.of("project_slugs", "crowded", "limit", 50)).forEach(result -> {
				assertThat(result.path("issues").size()).isEqualTo(50);
				assertThat(result.path("caveats").toString()).contains("More Issues matched than the 50 returned")
					.doesNotContain("raise limit");
			});
		}
		finally {
			jdbc.sql("DELETE FROM issue WHERE project_id = ?").param(project).update();
			jdbc.sql("DELETE FROM project WHERE id = ?").param(project).update();
		}
	}

	@Test
	void titleContainsAlsoMatchesTheCulprit() {
		answers("list_issues", Map.of("title_contains", "orderservice"))
			.forEach(result -> assertThat(result.path("issues").size()).isEqualTo(1));
	}

	@Test
	void aValueThatIsNotOneOfTheChoicesIsRefused() {
		assertThat(refusal("list_issues", Map.of("status", "any")))
			.isEqualTo("status must be one of unresolved, resolved, muted; got 'any'.");
		answers("list_issues", Map.of("status", " resolved "))
			.forEach(result -> assertThat(result.path("issues").size()).isZero());
	}

	@Test
	void everyStringIsTrimmed() {
		answers("list_issues", Map.of("project_slugs", List.of(" shop "), "environments", " prod ", "release",
				" shop@1.0.0\n", "title_contains", " customer "))
			.forEach(result -> assertThat(result.path("issues").size()).isEqualTo(1));
		answers("list_transactions", Map.of("project_slug", " shop ", "name", " " + CHECKOUT, "op", "http.server "))
			.forEach(result -> {
				assertThat(result.path("transactions").size()).isEqualTo(5);
				assertThat(result.path("project_slug").asString()).isEqualTo("shop");
				assertThat(result.path("name").asString()).isEqualTo(CHECKOUT);
				assertThat(result.path("op").asString()).isEqualTo("http.server");
			});
	}

	@Test
	void aNulCharacterIsRefused() {
		for (Object wrong : List.of("cust\0omer", "\0")) {
			assertThat(refusal("list_issues", Map.of("title_contains", wrong)))
				.isEqualTo("title_contains contains a NUL character, which no stored value can hold; remove it.");
		}
		assertThat(refusal("list_issues", Map.of("project_slugs", "shop\0"))).startsWith("project_slugs contains a NUL");
		assertThat(refusal("list_issues", Map.of("project_slugs", List.of("shop\0"))))
			.startsWith("project_slugs contains a NUL");
	}

	@Test
	void aTraceIdIsFoundWhateverItsCaseAndRefusedWhenItIsNot32HexCharacters() {
		String upperCase = TRACE_ID.toUpperCase(Locale.ROOT);
		answers("get_trace", Map.of("trace_id", upperCase))
			.forEach(result -> assertThat(result.path("transactions_received").asInt()).isEqualTo(1));
		answers("list_log_records", Map.of("trace_id", upperCase))
			.forEach(result -> assertThat(result.path("log_records").size()).isEqualTo(2));
		answers("list_log_attribute_values", Map.of("key", "order.id", "trace_id", upperCase))
			.forEach(result -> assertThat(result.path("sampled_records").asInt()).isEqualTo(2));

		assertThat(refusal("get_trace", Map.of("trace_id", "C0FFEE")))
			.isEqualTo("trace_id must be 32 hex characters; got 'C0FFEE'.");
		assertThat(refusal("list_log_records", Map.of("trace_id", "g".repeat(32)))).startsWith("trace_id must be 32 hex");
	}

	@Test
	void anEventIdMayLeaveOutItsDashesButNotItsDigits() {
		String dashed = eventId.toString();
		for (String accepted : List.of(dashed, dashed.replace("-", ""), dashed.toUpperCase(Locale.ROOT))) {
			answers("get_event_payload", Map.of("event_id", accepted))
				.forEach(result -> assertThat(result.path("id").asString()).isEqualTo(dashed));
		}
		assertThat(refusal("get_event_payload", Map.of("event_id", "1-2-3-4-5"))).isEqualTo(
				"event_id must be a UUID: 32 hex characters, with or without dashes; got '1-2-3-4-5'.");
	}

	@Test
	void fromTakesADurationInWeeksDaysAndClockTime() {
		Map<String, Duration> accepted = Map.of("P2W", Duration.ofDays(14), "p1w2d", Duration.ofDays(9), "PT1H",
				Duration.ofHours(1), "P1DT12H", Duration.ofHours(36));
		accepted.forEach((from, expected) -> answers("list_issues", Map.of("from", from)).forEach(result -> {
			JsonNode window = result.path("window");
			assertThat(Duration.between(Instant.parse(window.path("from").asString()),
					Instant.parse(window.path("to").asString())))
				.as(from)
				.isEqualTo(expected);
		}));
	}

	@Test
	void fromInMonthsOrYearsIsRefused() {
		for (String from : List.of("P1M", "P1Y", "P1Y-12M2D")) {
			assertThat(refusal("list_issues", Map.of("from", from))).isEqualTo(
					"from takes weeks, days, hours, minutes or seconds, such as P30D; got '" + from + "'");
		}
	}

	@Test
	void aTimeThatCannotBeReadIsRefused() {
		for (String from : List.of("P", "P1DT", "PTH", "P99999999999999D", "yesterday", "2026-08-29")) {
			assertThat(refusal("list_issues", Map.of("from", from))).as(from)
				.startsWith("from must be an ISO-8601 instant in UTC")
				.endsWith("got '" + from + "'");
		}
		for (String from : List.of("PT0S", "P-2D", "P0W")) {
			assertThat(refusal("list_issues", Map.of("from", from))).as(from).contains("must be positive");
		}
		assertThat(refusal("list_issues", Map.of("to", "PT1H"))).startsWith("to must be an ISO-8601 instant in UTC");
	}

	@Test
	void aTimePostgresCannotStoreIsRefusedBeforeAnyStatementRuns() {
		for (String from : List.of("P3000000D", "PT9223372036854775807S", "P1DT9223372036854775807S",
				"1969-12-31T23:59:59Z", "+300000-01-01T00:00:00Z")) {
			assertThat(refusal("list_issues", Map.of("from", from, "project_slugs", "nope"))).as(from)
				.isEqualTo("from is out of range; use a time between 1970 and 9999; got '" + from + "'");
		}
		assertThat(refusal("list_issues", Map.of("to", "+10000-01-01T00:00:00Z", "project_slugs", "nope")))
			.isEqualTo("to is out of range; use a time between 1970 and 9999; got '+10000-01-01T00:00:00Z'");
		assertThat(refusal("get_issue", Map.of("issue_id", -1, "from", "P3000000D")))
			.startsWith("from is out of range");

		answers("list_issues", Map.of("from", "1970-01-01T00:00:00Z", "to", "9999-12-31T23:59:59.999Z"))
			.forEach(result -> assertThat(result.path("issues").size()).isEqualTo(1));
	}

	@Test
	void aWindowWiderThanTheToolReadsIsStillClamped() {
		answers("performance_overview", Map.of("from", "P60D"))
			.forEach(result -> assertThat(Duration.between(Instant.parse(result.path("window").path("from").asString()),
					Instant.parse(result.path("window").path("to").asString())))
				.isEqualTo(Duration.ofDays(30)));
	}

	@Test
	void aCursorTheToolDidNotReturnIsRefused() {
		String withoutASeparator = Base64.getUrlEncoder().encodeToString("nope".getBytes(StandardCharsets.UTF_8));
		String withoutATime = Base64.getUrlEncoder().encodeToString("nope|1".getBytes(StandardCharsets.UTF_8));
		for (String tool : List.of("list_issues", "list_log_records")) {
			for (String cursor : List.of("%%%", withoutASeparator, withoutATime)) {
				assertThat(refusal(tool, Map.of("cursor", cursor))).isEqualTo("cursor '" + cursor + "' is not a "
						+ "next_cursor this Tool returned; pass next_cursor back unchanged, or omit cursor for the first page");
			}
		}
	}

	@Test
	void aCancelledStatementIsServiceUnavailableAndSaysToNarrowTheRequest() throws Exception {
		Set<String> answers = new HashSet<>();
		try (Connection lock = dataSource.getConnection(); Statement statement = lock.createStatement()) {
			lock.setAutoCommit(false);
			statement.execute("LOCK TABLE log_attribute_key IN ACCESS EXCLUSIVE MODE");
			ResultSet backend = statement.executeQuery("SELECT pg_backend_pid()");
			backend.next();
			int locker = backend.getInt(1);
			try {
				CompletableFuture<Answer> overHttp = CompletableFuture
					.supplyAsync(() -> overHttp("list_log_attribute_keys", Map.of()));
				cancelWhatWaitsFor(locker);
				Answer answer = overHttp.get(10, TimeUnit.SECONDS);
				assertThat(answer.status()).as(answer.text()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
				answers.add(sentence(answer));

				CompletableFuture<String> overMcp = CompletableFuture
					.supplyAsync(() -> overMcp("list_log_attribute_keys", Map.of(), true));
				cancelWhatWaitsFor(locker);
				answers.add(overMcp.get(10, TimeUnit.SECONDS));
			}
			finally {
				lock.rollback();
				lock.setAutoCommit(true);
			}
		}
		assertThat(answers).singleElement()
			.satisfies(sentence -> assertThat(sentence).startsWith("the query was cancelled after running for 15 seconds")
				.contains("Narrow the request")
				.doesNotContain("SELECT"));
	}

	@Test
	void aStatementIsCancelledOnceItHasRunForTheLimit() {
		ToolSupport oneSecond = new ToolSupport(dataSource, mapper, 1);

		assertThatThrownBy(() -> oneSecond.jdbc().queryForList("SELECT pg_sleep(5)"))
			.isInstanceOf(StatementTimeoutException.class)
			.hasMessageStartingWith("the query was cancelled after running for 1 seconds");
	}

	@Test
	void anUnexpectedFailureIsAFixedSentenceWhoseReferenceFindsTheStackTrace(CapturedOutput output) {
		jdbc.sql("ALTER TABLE log_attribute_key RENAME TO log_attribute_key_away").update();
		Answer overHttp;
		String overMcp;
		try {
			overHttp = overHttp("list_log_attribute_keys", Map.of());
			overMcp = overMcp("list_log_attribute_keys", Map.of(), true);
		}
		finally {
			jdbc.sql("ALTER TABLE log_attribute_key_away RENAME TO log_attribute_key").update();
		}

		assertThat(overHttp.status()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
		for (String sentence : List.of(sentence(overHttp), overMcp)) {
			Matcher matcher = Pattern
				.compile("Outpost failed to answer \\(reference ([0-9a-f]{8})\\)\\. Calling again may work\\.")
				.matcher(sentence);
			assertThat(matcher.matches()).as(sentence).isTrue();
			assertThat(output.getAll()).containsSubsequence("Tool list_log_attribute_keys failed (reference "
					+ matcher.group(1) + ")", "BadSqlGrammarException", "at dev.outpost.query.LogAttributeKeysTool.call");
		}
	}

	@Test
	void aBodyThatIsNotAJsonObjectIsABadRequestWithItsOwnSentence() {
		for (String body : List.of("[]", "null", "\"shop\"", "7", "{", "{\"limit\": 1} {}", "nonsense")) {
			Answer answer = postBody("list_issues", body);

			assertThat(answer.status()).as(body).isEqualTo(HttpStatus.BAD_REQUEST);
			assertThat(sentence(answer)).as(body)
				.isEqualTo("The body must be a JSON object of inputs, such as {} or {\"project_slugs\": [\"shop\"]}.");
		}
	}

	@Test
	void noBodyAtAllMeansNoInputs() {
		Answer answer = postBody("list_projects", null);

		assertThat(answer.status()).as(answer.text()).isEqualTo(HttpStatus.OK);
		assertThat(mapper.readTree(answer.text()).path("projects").size()).isEqualTo(2);
	}

	private void cancelWhatWaitsFor(int locker) throws InterruptedException {
		Instant deadline = Instant.now().plusSeconds(10);
		while (jdbc.sql("SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE ? = ANY(pg_blocking_pids(pid))")
			.param(locker)
			.query(Boolean.class)
			.list()
			.isEmpty()) {
			assertThat(Instant.now()).as("nothing waited for the lock").isBefore(deadline);
			Thread.sleep(20);
		}
	}

	private List<JsonNode> answers(String tool, Map<String, Object> arguments) {
		Answer overHttp = overHttp(tool, arguments);
		assertThat(overHttp.status()).as("%s: %s", tool, overHttp.text()).isEqualTo(HttpStatus.OK);
		return Stream.of(overHttp.text(), overMcp(tool, arguments, false)).map(mapper::readTree).toList();
	}

	private String refusal(String tool, Map<String, Object> arguments) {
		Answer overHttp = overHttp(tool, arguments);
		assertThat(overHttp.status()).as("%s %s: %s", tool, arguments, overHttp.text()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(sentence(overHttp)).isEqualTo(overMcp(tool, arguments, true));
		return sentence(overHttp);
	}

	private String sentence(Answer answer) {
		JsonNode body = mapper.readTree(answer.text());
		assertThat(body.propertyNames()).containsExactly("error");
		return body.path("error").asString();
	}

	private JsonNode schema(String name) {
		return client.rpc(token, "tools/list", Map.of())
			.path("tools")
			.valueStream()
			.filter(tool -> name.equals(tool.path("name").asString()))
			.findFirst()
			.orElseThrow()
			.path("inputSchema");
	}

	private List<Integer> bounds(String tool, String input) {
		JsonNode declared = schema(tool).path("properties").path(input);
		return List.of(declared.path("default").asInt(), declared.path("minimum").asInt(),
				declared.path("maximum").asInt());
	}

	private String overMcp(String tool, Map<String, Object> arguments, boolean refused) {
		JsonNode result = client.rpc(token, "tools/call", Map.of("name", tool, "arguments", arguments));
		assertThat(result.path("isError").asBoolean(false)).as("%s: %s", tool, result).isEqualTo(refused);
		assertThat(result.propertyNames()).as(tool).containsExactlyInAnyOrder("content", "isError");
		assertThat(result.path("content").size()).as(tool).isEqualTo(1);
		return result.path("content").get(0).path("text").asString();
	}

	private Answer overHttp(String tool, Map<String, Object> arguments) {
		return postBody(tool, mapper.writeValueAsString(arguments));
	}

	private Answer postBody(String tool, String body) {
		HttpHeaders headers = new HttpHeaders();
		headers.setContentType(MediaType.APPLICATION_JSON);
		headers.setBearerAuth(token);
		ResponseEntity<byte[]> response = client.rest()
			.exchange(client.url("/api/agent/tools/" + tool), HttpMethod.POST, new HttpEntity<>(body, headers),
					byte[].class);
		assertThat(response.getHeaders().getContentType()).isNotNull()
			.satisfies(type -> assertThat(type.isCompatibleWith(MediaType.APPLICATION_JSON)).isTrue());
		return new Answer(HttpStatus.valueOf(response.getStatusCode().value()),
				new String(response.getBody(), StandardCharsets.UTF_8));
	}

	private long project(String slug) {
		return jdbc.sql("INSERT INTO project (slug, name, platform) VALUES (?, ?, 'java') RETURNING id")
			.param(slug)
			.param(slug)
			.query(Long.class)
			.single();
	}

	private void seedTelemetry(long project) {
		Timestamp when = Timestamp.from(at);
		issueId = jdbc.sql("""
				INSERT INTO issue (project_id, fingerprint, title, culprit, level, status, first_seen, last_seen, event_count,
				                   users_affected)
				VALUES (?, 'fp-1', 'IllegalStateException: no customer', 'OrderService', 'error', 'unresolved', ?, ?, 1, 3)
				RETURNING id
				""").param(project).param(when).param(when).query(Long.class).single();
		jdbc.sql("INSERT INTO issue_env_stats (issue_id, environment, event_count, last_seen) VALUES (?, 'prod', 1, ?)")
			.param(issueId)
			.param(when)
			.update();
		jdbc.sql("""
				INSERT INTO issue_release_stats (issue_id, project_id, release, event_count, last_seen)
				VALUES (?, ?, 'shop@1.0.0', 1, ?)
				""").param(issueId).param(project).param(when).update();
		eventId = UUID.fromString("0f4c2f4e-9b3a-4a1e-8f2b-6d5c1a2b3c4d");
		jdbc.sql("""
				INSERT INTO event (id, project_id, issue_id, environment, release, "timestamp", trace_id, level, message,
				                   exception_type, data)
				VALUES (?, ?, ?, 'prod', 'shop@1.0.0', ?, ?, 'error', 'no customer', 'IllegalStateException',
				        '{"tags": {"handled": "no"}}'::jsonb)
				""").param(eventId).param(project).param(issueId).param(when).param(TRACE_ID).update();
		UUID transaction = UUID.randomUUID();
		for (int i = 0; i < 5; i++) {
			jdbc.sql("""
					INSERT INTO txn (id, project_id, environment, release, trace_id, span_id, name, op, start_ts, end_ts,
					                 duration_ms, status, data)
					VALUES (?, ?, 'prod', 'shop@1.0.0', ?, ?, ?, 'http.server', ?, ?, ?, 'ok', '{}'::jsonb)
					""")
				.param(i == 0 ? transaction : UUID.randomUUID())
				.param(project)
				.param(i == 0 ? TRACE_ID : "%032x".formatted(i))
				.param("%016x".formatted(i + 1))
				.param(CHECKOUT)
				.param(when)
				.param(when)
				.param(100 + i)
				.update();
		}
		jdbc.sql("""
				INSERT INTO span (id, txn_id, project_id, trace_id, span_id, parent_span_id, op, description, start_ts,
				                  end_ts, duration_ms, status, data)
				VALUES (gen_random_uuid(), ?, ?, ?, '00000000000000ff', '0000000000000001', 'db', 'SELECT 1', ?, ?, 4,
				        'ok', '{}'::jsonb)
				""").param(transaction).param(project).param(TRACE_ID).param(when).param(when).update();
		for (String level : List.of("info", "error")) {
			jdbc.sql("""
					INSERT INTO log_record (id, project_id, environment, "timestamp", trace_id, level, severity_number,
					                        body, attributes, release)
					VALUES (gen_random_uuid(), ?, 'prod', ?, ?, ?, 9, ?, '{"order.id": "4711"}'::jsonb, 'shop@1.0.0')
					""").param(project).param(when).param(TRACE_ID).param(level).param(level + " checkout").update();
		}
		jdbc.sql("INSERT INTO log_attribute_key (project_id, key, last_seen, record_count) VALUES (?, 'order.id', ?, 2)")
			.param(project)
			.param(when)
			.update();
	}

	private void seedUptime(long project) {
		monitorId = jdbc.sql("""
				INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, next_check_at)
				VALUES (?, 'prod', 'https://example.invalid/health', 60, now() + interval '1 day') RETURNING id
				""").param(project).query(Long.class).single();
		incidentId = jdbc.sql("""
				INSERT INTO uptime_incident (monitor_id, opened_at, last_error) VALUES (?, ?, 'timeout') RETURNING id
				""").param(monitorId).param(Timestamp.from(at)).query(Long.class).single();
		jdbc.sql("""
				INSERT INTO uptime_check (monitor_id, checked_at, success, latency_ms, error, failure_kind, incident_id)
				VALUES (?, ?, false, 42, 'timeout', 'timeout', ?)
				""").param(monitorId).param(Timestamp.from(at)).param(incidentId).update();
	}

}
