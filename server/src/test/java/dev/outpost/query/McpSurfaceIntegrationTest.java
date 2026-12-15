package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.ingest.IngestQueue;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.IngestDrain;
import dev.outpost.support.McpTestClient;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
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
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class McpSurfaceIntegrationTest {

	private static final String TRACE_ID = "c0ffee00c0ffee00c0ffee00c0ffee00";
	private static final String BACKEND_SPAN = "cccc000000000001";

	private static final String PROTOCOL_VERSION = "2025-06-18";

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	@Autowired
	IngestQueue ingestQueue;

	McpTestClient client;

	Instant base;

	long projectId;
	String projectKey;
	String readToken;
	String writeOnlyToken;

	@BeforeEach
	void setUp() {
		client = new McpTestClient(port, mapper);
		jdbc.sql("DELETE FROM span").update();
		jdbc.sql("DELETE FROM txn").update();
		jdbc.sql("DELETE FROM log_record").update();
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		jdbc.sql("DELETE FROM api_token").update();
		projectId = jdbc.sql("INSERT INTO project (slug, name, platform) VALUES ('shop', 'Shop', 'java') RETURNING id")
			.query(Long.class)
			.single();
		projectKey = "0123456789abcdef0123456789abcdef";
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)")
			.param(projectId)
			.param(projectKey)
			.update();
		readToken = ApiTokenRows.insert(jdbc, "agent", ApiTokenService.SCOPE_TELEMETRY_READ);
		writeOnlyToken = ApiTokenRows.insert(jdbc, "ci", ApiTokenService.SCOPE_ARTIFACTS_WRITE);
		base = Instant.now();
	}

	@Test
	void mcpRefusesATokenWithoutTelemetryRead() {
		ResponseEntity<String> response = post(initialize(), writeOnlyToken);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(response.getHeaders().getFirst("WWW-Authenticate")).contains("telemetry:read");
	}

	@Test
	void mcpRefusesAnUnknownTokenAndNoTokenAtAll() {
		assertThat(post(initialize(), "outpost_deadbeef").getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(post(initialize(), null).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
	}

	@Test
	void telemetryReadDoesNotOpenTheUploadSurface() {
		HttpHeaders headers = new HttpHeaders();
		headers.setBearerAuth(readToken);
		ResponseEntity<String> response = client.rest().exchange(
				client.url("/api/0/organizations/outpost/chunk-upload/"),
				HttpMethod.GET, new HttpEntity<>(headers), String.class);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
	}

	private static final List<String> TOOLS = List.of("list_projects", "list_issues", "get_issue",
			"get_event_payload", "list_log_records", "list_log_attribute_keys", "list_log_attribute_values", "get_trace",
			"performance_overview", "list_transactions", "list_uptime_monitors", "list_uptime_incidents",
			"list_failed_uptime_checks");

	@Test
	void theHandshakeNamesTheServerAndAdvertisesToolsOnly() {
		ResponseEntity<String> response = post(initialize(), readToken);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getHeaders().getFirst("Mcp-Session-Id")).isNotBlank();
		JsonNode result = client.unwrap(response.getBody()).path("result");
		assertThat(result.path("serverInfo").path("name").asString()).isEqualTo("outpost");
		assertThat(result.path("capabilities").path("tools")).isNotEmpty();
		assertThat(result.path("capabilities").propertyNames())
			.doesNotContain("resources", "prompts", "completions");
	}

	@Test
	void aClientListsEveryToolThisSurfaceOffersAndNoOthers() {
		connect();

		JsonNode tools = rpc("tools/list", Map.of()).path("tools");

		assertThat(tools.valueStream().map(tool -> tool.path("name").asString()).toList())
			.containsExactlyInAnyOrderElementsOf(TOOLS);
		assertThat(tools.valueStream().toList()).allSatisfy(tool -> {
			assertThat(tool.path("annotations").path("readOnlyHint").asBoolean())
				.as("%s is not annotated read-only", tool.path("name").asString())
				.isTrue();
		});
	}

	@Test
	void enumeratedParametersAdvertiseTheirValuesInTheSchema() {
		connect();

		JsonNode tools = rpc("tools/list", Map.of()).path("tools");
		assertThat(enumValues(tools, "list_issues", "status")).containsExactly("unresolved", "resolved", "muted");
		assertThat(enumValues(tools, "list_issues", "sort")).containsExactly("last_seen", "events_received_all_time", "first_seen");
		assertThat(enumValues(tools, "list_transactions", "sort")).containsExactly("duration_ms", "start_ts");
		assertThat(enumValues(tools, "performance_overview", "sort")).containsExactly("total_ms", "p95_ms", "p50_ms",
				"transactions_received");
	}

	private static List<String> enumValues(JsonNode tools, String tool, String parameter) {
		return tools.valueStream()
			.filter(candidate -> tool.equals(candidate.path("name").asString()))
			.findFirst()
			.orElseThrow()
			.path("inputSchema")
			.path("properties")
			.path(parameter)
			.path("enum")
			.valueStream()
			.map(JsonNode::asString)
			.toList();
	}

	@Test
	void getIssueAdvertisesItsSchema() {
		connect();

		JsonNode tool = rpc("tools/list", Map.of()).path("tools")
			.valueStream()
			.filter(candidate -> "get_issue".equals(candidate.path("name").asString()))
			.findFirst()
			.orElseThrow();
		JsonNode properties = tool.path("inputSchema").path("properties");
		assertThat(properties.propertyNames()).containsExactlyInAnyOrder("issue_id", "environment",
				"log_window_minutes", "from", "to");
		assertThat(tool.path("inputSchema").path("required")).singleElement()
			.satisfies(required -> assertThat(required.asString()).isEqualTo("issue_id"));
	}

	@Test
	void getIssueReturnsTheIssueItsEventStackLogsAndTrace() {
		postEnvelope(errorEnvelope());
		postEnvelope(logEnvelope());
		postEnvelope(transactionEnvelope());
		long issueId = awaitIssue();
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(context.path("issue").path("id").asLong()).isEqualTo(issueId);
		assertThat(context.path("issue").path("project_slug").asString()).isEqualTo("shop");
		assertThat(context.path("issue").propertyNames()).containsExactlyInAnyOrder("id", "project_slug", "title",
				"culprit", "level", "status", "first_seen", "last_seen", "events_received_all_time",
				"application_users_affected", "first_release", "last_release");
		assertThat(context.path("issue").path("events_received_all_time").asLong()).isEqualTo(1);

		assertThat(context.path("latest_event").propertyNames()).containsExactlyInAnyOrder("id", "timestamp",
				"environment", "release", "level", "application_user", "trace_id", "symbolication_status");
		assertThat(context.path("latest_event").path("application_user").asString()).isEqualTo("customer-7");
		assertThat(context.path("latest_event").path("trace_id").asString()).isEqualTo(TRACE_ID);
		assertThat(context.path("exception").path("type").asString()).isEqualTo("IllegalStateException");
		assertThat(context.path("exception").path("frames_total").asInt()).isEqualTo(2);
		assertThat(context.path("exception").path("chained_exception_count").asInt(-1)).isZero();
		assertThat(functions(context)).containsExactly("loadCustomer", "checkout");
		assertThat(context.path("exception").path("frames").get(0).path("in_app").asBoolean(false)).isTrue();
		assertThat(context.path("exception").path("frames").get(0).path("lineno").asInt()).isEqualTo(88);
		assertThat(context.path("breadcrumbs")).singleElement()
			.satisfies(crumb -> assertThat(crumb.path("message").asString()).isEqualTo("POST /api/checkout"));

		assertThat(context.path("log_records")).singleElement()
			.satisfies(log -> assertThat(log.path("body").asString()).isEqualTo("handling checkout"));
		assertThat(caveats(context)).noneSatisfy(caveat -> assertThat(caveat).containsAnyOf("not symbolicated",
				"frames nearest the throw site", "breadcrumbs immediately before", "Log Records closest to the Event",
				"cut off"));
		assertThat(logWindow(context)).isEqualTo(Duration.ofMinutes(5));

		assertThat(context.path("trace").path("trace_id").asString()).isEqualTo(TRACE_ID);
		assertThat(context.path("trace").propertyNames()).containsExactlyInAnyOrder("trace_id", "root_transaction",
				"transactions_received", "spans_received", "error_events_received");
		JsonNode root = context.path("trace").path("root_transaction");
		assertThat(root.propertyNames()).containsExactlyInAnyOrder("name", "op", "project_slug", "span_status",
				"start_ts", "end_ts", "duration_ms");
		assertThat(root.path("name").asString()).isEqualTo("POST /api/checkout");
		assertThat(root.path("op").asString()).isEqualTo("http.server");
		assertThat(root.path("project_slug").asString()).isEqualTo("shop");
		assertThat(root.path("span_status").asString()).isEqualTo("internal_error");
		assertThat(Duration.between(Instant.parse(root.path("start_ts").asString()),
				Instant.parse(root.path("end_ts").asString())))
			.isEqualTo(Duration.ofMillis(200));
		assertThat(root.path("duration_ms").asDouble()).isEqualTo(200.0);
		assertThat(context.path("trace").path("transactions_received").asLong()).isEqualTo(1);
		assertThat(context.path("trace").path("spans_received").asLong()).isEqualTo(1);
		assertThat(context.path("trace").path("error_events_received").asLong()).isEqualTo(1);
	}

	@Test
	void theRawEventPayloadIsNotReturnedAndTheOmissionIsNamed() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(context.has("data")).isFalse();
		assertThat(caveats(context)).anySatisfy(caveat -> assertThat(caveat)
			.contains("The raw event payload is not returned whole")
			.containsSubsequence("contexts, ", "tags"));
		assertThat(caveats(context)).anySatisfy(
				caveat -> assertThat(caveat).contains("log_window_minutes was not supplied"));
	}

	@Test
	void anUnsymbolicatedStackIsDisclosedOnTheEventAndInACaveat() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		jdbc.sql("UPDATE event SET symbolication_status = 'missing_sourcemap' WHERE issue_id = ?")
			.param(issueId)
			.update();
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(context.path("latest_event").path("symbolication_status").asString())
			.isEqualTo("missing_sourcemap");
		assertThat(caveats(context)).anySatisfy(caveat -> assertThat(caveat)
			.contains("not symbolicated")
			.contains("missing_sourcemap")
			.contains("uploading source maps for release shop@1.0.0"));
	}

	@Test
	void anUnsymbolicatedStackWithoutAReleaseSaysSourceMapsUploadedLaterDoNotReachIt() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		connect();
		for (String release : Arrays.asList(null, "")) {
			jdbc.sql("UPDATE event SET symbolication_status = 'missing_sourcemap', release = ? WHERE issue_id = ?")
				.param(release)
				.param(issueId)
				.update();

			assertThat(caveats(callTool(Map.of("issue_id", issueId)))).anySatisfy(caveat -> assertThat(caveat)
				.contains("not symbolicated", "The Event carries no release")
				.doesNotContain("release null", "This is recoverable"));
		}
	}

	@Test
	void chainedExceptionsAreCountedWithoutTheOneReturned() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		jdbc.sql("""
				UPDATE event SET data = jsonb_set(data, '{exception,values}',
				    '[{"type": "Root"}, {"type": "Middle"}, {"type": "Outer"}]') WHERE issue_id = ?
				""").param(issueId).update();
		connect();

		JsonNode exception = callTool(Map.of("issue_id", issueId)).path("exception");

		assertThat(exception.path("type").asString()).isEqualTo("Outer");
		assertThat(exception.path("chained_exception_count").asInt()).isEqualTo(2);
	}

	@Test
	void aBreadcrumbTimeSentAsANumberIsReadAsAnInstantAndOneSentAsTextIsKept() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		jdbc.sql("""
				UPDATE event SET data = jsonb_set(data, '{breadcrumbs,values}',
				    '[{"timestamp": 1797000000.25}, {"timestamp": 1797000000}, {"timestamp": "2026-12-11T14:40:00+02:00"},
				      {"timestamp": 1797000000000}, {"timestamp": -1}, {"message": "untimed"}]')
				WHERE issue_id = ?
				""").param(issueId).update();
		connect();

		JsonNode breadcrumbs = callTool(Map.of("issue_id", issueId)).path("breadcrumbs");

		assertThat(breadcrumbs.valueStream().map(crumb -> crumb.path("timestamp").asString("absent")).toList())
			.containsExactly("2026-12-11T14:40:00.250Z", "2026-12-11T14:40:00Z", "2026-12-11T14:40:00+02:00",
					"1797000000000", "-1", "absent");
	}

	@Test
	void logRecordsComeFromTheEventsEnvironmentOnly() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		seedLog(base.minusSeconds(2), "in prod");
		seedLog("staging", base.minusSeconds(1), "in staging");
		connect();

		assertThat(logBodies(callTool(Map.of("issue_id", issueId)))).containsExactly("in prod");
	}

	@Test
	void aPartiallySymbolicatedStackIsDisclosedInACaveat() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		jdbc.sql("UPDATE event SET symbolication_status = 'partial' WHERE issue_id = ?").param(issueId).update();
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(caveats(context)).anySatisfy(caveat -> assertThat(caveat)
			.contains("not symbolicated")
			.contains("symbolication_status=partial"));
	}

	@Test
	void aDeepStackKeepsTheFramesNearestTheThrowSiteAndSaysHowManyItDropped() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		String frames = IntStream.range(0, IssueContextTool.MAX_STACK_FRAMES + 1)
			.mapToObj(i -> "{\"function\":\"frame" + i + "\"}")
			.collect(Collectors.joining(",", "[", "]"));
		jdbc.sql("UPDATE event SET data = jsonb_set(data, '{exception,values,0,stacktrace,frames}', ?::jsonb) "
				+ "WHERE issue_id = ?")
			.param(frames)
			.param(issueId)
			.update();
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(context.path("exception").path("frames_total").asInt()).isEqualTo(41);
		assertThat(functions(context)).hasSize(40).startsWith("frame40").endsWith("frame1");
		assertThat(caveats(context)).anySatisfy(caveat -> assertThat(caveat)
			.contains("Only the 40 frames nearest the throw site are returned, of 41 in the stack."));
	}

	@Test
	void manyBreadcrumbsKeepTheLatestAndSayHowManyWereRecorded() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		String crumbs = IntStream.range(0, IssueContextTool.MAX_BREADCRUMBS + 1)
			.mapToObj(i -> "{\"message\":\"crumb" + i + "\"}")
			.collect(Collectors.joining(",", "[", "]"));
		jdbc.sql("UPDATE event SET data = jsonb_set(data, '{breadcrumbs,values}', ?::jsonb) WHERE issue_id = ?")
			.param(crumbs)
			.param(issueId)
			.update();
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(context.path("breadcrumbs").valueStream().map(crumb -> crumb.path("message").asString()).toList())
			.hasSize(20)
			.startsWith("crumb1")
			.endsWith("crumb20");
		assertThat(caveats(context)).anySatisfy(caveat -> assertThat(caveat)
			.contains("Only the 20 breadcrumbs immediately before the Event are returned, of 21 recorded."));
	}

	@Test
	void logRecordsComeBackOldestFirst() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		seedLog(base.minusSeconds(1), "second");
		seedLog(base.minusSeconds(2), "first");
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(logBodies(context)).containsExactly("first", "second");
	}

	@Test
	void moreLogRecordsThanTheCapKeepTheOnesClosestToTheEventAndSaySo() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		for (int i = 1; i <= IssueContextTool.MAX_LOG_RECORDS + 1; i++) {
			seedLog(base.minusSeconds(i), "log" + i);
		}
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(logBodies(context)).hasSize(25).startsWith("log25").endsWith("log1");
		assertThat(caveats(context))
			.anySatisfy(caveat -> assertThat(caveat).contains("Only the 25 Log Records closest to the Event"));
	}

	@Test
	void aLogBodyOfExactlyTheLimitIsReturnedWholeWithoutACaveat() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		seedLog(base.minusSeconds(1), "x".repeat(LogSearchTool.MAX_BODY_CHARS));
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(logBodies(context)).singleElement()
			.satisfies(body -> assertThat(body).hasSize(LogSearchTool.MAX_BODY_CHARS));
		assertThat(caveats(context)).noneSatisfy(caveat -> assertThat(caveat).contains("cut off"));
	}

	@Test
	void aLogBodyOneCharacterOverTheLimitIsCutOffAndSaysSo() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		seedLog(base.minusSeconds(1), "x".repeat(LogSearchTool.MAX_BODY_CHARS + 1));
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(logBodies(context)).singleElement()
			.satisfies(body -> assertThat(body).hasSize(LogSearchTool.MAX_BODY_CHARS));
		assertThat(caveats(context)).anySatisfy(caveat -> assertThat(caveat)
			.contains("longer than 2000 characters and was cut off"));
	}

	@Test
	void anUnknownIssueIsAToolErrorRatherThanAProtocolError() {
		connect();

		String message = client.callToolExpectingError(readToken, "get_issue",
				Map.of("issue_id", 987654321L));

		assertThat(message).contains("987654321");
	}

	@Test
	void theLogWindowEndsAtTheEventAndLeavesOutWhatWasLoggedAfterIt() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		Instant eventAt = jdbc.sql("SELECT \"timestamp\" FROM event WHERE issue_id = ?")
			.param(issueId)
			.query(Timestamp.class)
			.single()
			.toInstant();
		seedLog(eventAt, "at the event");
		seedLog(eventAt.plusMillis(500), "half a second after the event");
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(context.path("log_records").valueStream().map(r -> r.path("body").asString()).toList())
			.containsExactly("at the event");
		assertThat(Instant.parse(context.path("log_window").path("to").asString())).isEqualTo(eventAt);
		assertThat(context.path("log_window").path("from").asString())
			.isEqualTo(eventAt.minus(Duration.ofMinutes(5)).toString());
		assertThat(context.path("log_window").propertyNames()).containsExactlyInAnyOrder("from", "to",
				"minutes_before_event");
		assertThat(context.path("log_window").path("minutes_before_event").asInt()).isEqualTo(5);
	}

	@Test
	void theShortestAndLongestAllowedLogWindowsAreUsedAsGiven() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		connect();

		JsonNode shortest = callTool(Map.of("issue_id", issueId, "log_window_minutes", 1));
		JsonNode longest = callTool(Map.of("issue_id", issueId, "log_window_minutes", 60));

		assertThat(logWindow(shortest)).isEqualTo(Duration.ofMinutes(1));
		assertThat(caveats(shortest)).noneSatisfy(caveat -> assertThat(caveat).contains("log_window_minutes was"));
		assertThat(logWindow(longest)).isEqualTo(Duration.ofMinutes(60));
		assertThat(caveats(longest)).noneSatisfy(caveat -> assertThat(caveat).contains("log_window_minutes was"));
	}

	private List<String> functions(JsonNode context) {
		return context.path("exception").path("frames").valueStream().map(f -> f.path("function").asString()).toList();
	}

	private List<String> logBodies(JsonNode context) {
		return context.path("log_records").valueStream().map(log -> log.path("body").asString()).toList();
	}

	private static Duration logWindow(JsonNode context) {
		JsonNode window = context.path("log_window");
		return Duration.between(Instant.parse(window.path("from").asString()),
				Instant.parse(window.path("to").asString()));
	}

	private void seedLog(Instant timestamp, String body) {
		seedLog("prod", timestamp, body);
	}

	private void seedLog(String environment, Instant timestamp, String body) {
		jdbc.sql("""
				INSERT INTO log_record (id, project_id, environment, "timestamp", level, body)
				VALUES (?, ?, ?, ?, 'info', ?)
				""")
			.param(UUID.randomUUID())
			.param(projectId)
			.param(environment)
			.param(Timestamp.from(timestamp))
			.param(body)
			.update();
	}

	private void connect() {
		client.connect(readToken);
	}

	private JsonNode rpc(String method, Map<String, Object> params) {
		return client.rpc(readToken, method, params);
	}

	private JsonNode callTool(Map<String, Object> arguments) {
		return client.callTool(readToken, "get_issue", arguments);
	}

	private List<String> caveats(JsonNode context) {
		return context.path("caveats").valueStream().map(JsonNode::asString).toList();
	}

	private ResponseEntity<String> post(Map<String, Object> body, String token) {
		return client.post(body, token);
	}

	private Map<String, Object> initialize() {
		return client.initialize();
	}

	private String errorEnvelope() {
		String event = """
				{"event_id":"%s","timestamp":"%s","platform":"java","level":"error","environment":"prod",\
				"release":"shop@1.0.0","tags":{"handled":"no"},"user":{"id":"customer-7"},\
				"contexts":{"runtime":{"name":"OpenJDK"},"trace":{"trace_id":"%s","span_id":"%s"}},\
				"breadcrumbs":{"values":[{"timestamp":"%s","type":"http","category":"request",\
				"level":"info","message":"POST /api/checkout"}]},\
				"exception":{"values":[{"type":"IllegalStateException","value":"order 4711 has no customer",\
				"module":"java.lang","stacktrace":{"frames":[\
				{"module":"dev.demo.CheckoutController","function":"checkout","in_app":true,"lineno":41},\
				{"module":"dev.demo.OrderService","function":"loadCustomer","in_app":true,"lineno":88}]}}]}}"""
			.formatted(hexId(), base, TRACE_ID, BACKEND_SPAN, base.minusSeconds(3));
		return envelope("event", event);
	}

	private String transactionEnvelope() {
		Instant start = base.minusMillis(200);
		Instant end = base;
		String txn = """
				{"type":"transaction","transaction":"POST /api/checkout","platform":"java","environment":"prod",\
				"release":"shop@1.0.0","start_timestamp":%s,"timestamp":%s,\
				"contexts":{"trace":{"trace_id":"%s","span_id":"%s","op":"http.server","status":"internal_error"}},\
				"spans":[{"trace_id":"%s","span_id":"cccc000000000002","parent_span_id":"%s","op":"db.sql.query",\
				"description":"SELECT * FROM orders WHERE id = ?","start_timestamp":%s,"timestamp":%s,\
				"status":"ok"}]}"""
			.formatted(start.toEpochMilli() / 1000.0, end.toEpochMilli() / 1000.0, TRACE_ID, BACKEND_SPAN, TRACE_ID,
					BACKEND_SPAN, start.toEpochMilli() / 1000.0, end.toEpochMilli() / 1000.0);
		return envelope("transaction", txn);
	}

	private String logEnvelope() {
		String payload = """
				{"items":[{"timestamp":%s,"trace_id":"%s","span_id":"%s","level":"info","severity_number":9,\
				"body":"handling checkout","attributes":{"sentry.environment":{"value":"prod","type":"string"}}}]}"""
			.formatted(base.minusSeconds(2).toEpochMilli() / 1000.0, TRACE_ID, BACKEND_SPAN);
		return "{\"sent_at\":\"" + Instant.now() + "\"}\n"
				+ "{\"type\":\"log\",\"item_count\":1,\"content_type\":\"application/vnd.sentry.items.log+json\",\"length\":"
				+ payload.getBytes(StandardCharsets.UTF_8).length + "}\n" + payload + "\n";
	}

	private String envelope(String type, String payload) {
		return "{\"sent_at\":\"" + Instant.now() + "\"}\n" + "{\"type\":\"" + type + "\",\"length\":"
				+ payload.getBytes(StandardCharsets.UTF_8).length + "}\n" + payload + "\n";
	}

	private void postEnvelope(String envelope) {
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", "application/x-sentry-envelope");
		ResponseEntity<String> response = client.rest().exchange(
				client.url("/api/" + projectId + "/envelope/?sentry_key=" + projectKey), HttpMethod.POST,
				new HttpEntity<>(envelope.getBytes(StandardCharsets.UTF_8), headers), String.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
	}

	private long awaitIssue() {
		try {
			IngestDrain.awaitIdle(ingestQueue::outstanding, Duration.ofSeconds(10));
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			throw new AssertionError("interrupted while waiting for ingest to drain", e);
		}
		return jdbc.sql("SELECT id FROM issue ORDER BY id").query(Long.class).list().getFirst();
	}

	private String hexId() {
		return UUID.randomUUID().toString().replace("-", "");
	}
}
