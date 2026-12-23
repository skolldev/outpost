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
	void getIssueReadsAnExceptionSentAsABareArray() {
		postEnvelope(goErrorEnvelope());
		long issueId = awaitIssue();
		connect();

		JsonNode exception = callTool(Map.of("issue_id", issueId)).path("exception");

		assertThat(exception.path("type").asString()).isEqualTo("*fmt.wrapError");
		assertThat(exception.path("value").asString()).isEqualTo("checkout: no stock");
		assertThat(exception.path("chained_exception_count").asInt(-1)).isEqualTo(1);
		assertThat(exception.path("frames")).singleElement()
			.satisfies(frame -> assertThat(frame.path("abs_path").asString()).isEqualTo("/srv/shop/main.go"));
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
				"frames nearest the throw site", "breadcrumbs immediately before", "Log Records closest to the Event"));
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
	void anEventWhoseFramesAndBreadcrumbsAreNoListsStillShowsTheRestOfItsIssue() {
		postEnvelope(envelope("event", """
				{"event_id":"%s","timestamp":"%s","platform":"other","level":"error","environment":"prod",\
				"breadcrumbs":{"values":{"0":{"message":"POST /api/checkout"}}},\
				"exception":{"values":[{"type":"IllegalStateException","value":"no customer",\
				"stacktrace":{"frames":{"0":{"function":"checkout","in_app":true}}}}]}}""".formatted(hexId(), base)));
		seedLog(base.minusSeconds(1), "handling checkout");
		long issueId = awaitIssue();
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(context.path("issue").path("title").asString()).isEqualTo("IllegalStateException: no customer");
		assertThat(context.path("exception").path("value").asString()).isEqualTo("no customer");
		assertThat(context.path("exception").path("frames_total").asInt(-1)).isZero();
		assertThat(context.path("exception").path("frames")).isEqualTo(mapper.readTree("[]"));
		assertThat(context.path("breadcrumbs")).isEqualTo(mapper.readTree("[]"));
		assertThat(logBodies(context)).containsExactly("handling checkout");
		assertThat(caveats(context)).contains(leftOut("breadcrumbs, frames"));
	}

	@Test
	void whatAFrameCannotBeReadAsIsLeftOutAndNamedAndTheRestIsShown() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		connect();

		JsonNode odd = withFrames(issueId, """
				{"function": ["load", "Customer"], "module": {"name": "orders"}, "filename": 7, "in_app": "yes",
				 "lineno": 1e30, "colno": "4", "context_line": "failing"},
				{"function": "half", "in_app": 0.5},
				{"function": "main", "in_app": true, "lineno": 3000000000, "colno": 12.5,
				 "pre_context": {"0": "before"}, "post_context": "after", "context_line": "failing"}""");

		assertThat(odd.path("exception").path("frames")).isEqualTo(mapper.readTree("""
				[{"function": "main", "in_app": true, "lineno": 3000000000, "colno": 12, "context_line": "failing"},
				 {"function": "half"},
				 {"function": "[\\"load\\",\\"Customer\\"]", "module": "{\\"name\\":\\"orders\\"}", "filename": "7",
				  "context_line": "failing"}]"""));
		assertThat(caveats(odd)).contains(leftOut("colno, in_app, lineno, post_context, pre_context"))
			.noneSatisfy(caveat -> assertThat(caveat).startsWith("Source lines"));

		JsonNode ordinary = withFrames(issueId, """
				{"function": "main", "in_app": "true", "lineno": 2147483647, "colno": null, "pre_context": []},
				{"function": "lib", "in_app": 0}, {"function": "unknown", "in_app": null}""");

		assertThat(ordinary.path("exception").path("frames")).isEqualTo(mapper.readTree("""
				[{"function": "unknown"}, {"function": "lib", "in_app": false},
				 {"function": "main", "in_app": true, "lineno": 2147483647}]"""));
		assertThat(caveats(ordinary)).noneSatisfy(caveat -> assertThat(caveat).contains("cannot be read"));
	}

	@Test
	void anExceptionOrBreadcrumbTextSentAsAListIsShownAsItsJson() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		data(issueId, """
				{"exception": {"values": [{"type": ["Outer"], "value": {"code": 7}, "module": []}]},
				 "breadcrumbs": [{"timestamp": ["noon"], "type": {}, "category": ["a"], "level": 3, "message": ["b", 1]}]}""");
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(context.path("exception").path("type").asString()).isEqualTo("[\"Outer\"]");
		assertThat(context.path("exception").path("value").asString()).isEqualTo("{\"code\":7}");
		assertThat(context.path("exception").path("module").asString()).isEqualTo("[]");
		assertThat(context.path("breadcrumbs")).isEqualTo(mapper.readTree("""
				[{"timestamp": "[\\"noon\\"]", "type": "{}", "category": "[\\"a\\"]", "level": "3",
				  "message": "[\\"b\\",1]"}]"""));
	}

	@Test
	void breadcrumbsThatAreNoListAreNamedOnlyWhenTheyHeldSomething() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		connect();

		for (String unreadable : List.of("{\"0\": {\"message\": \"a\"}}", "\"clicked\"", "7",
				"{\"values\": \"clicked\"}", "{\"values\": {\"0\": {}}}")) {
			data(issueId, "{\"breadcrumbs\": " + unreadable + "}");
			JsonNode context = callTool(Map.of("issue_id", issueId));
			assertThat(context.path("breadcrumbs")).as(unreadable).isEmpty();
			assertThat(caveats(context)).as(unreadable).contains(leftOut("breadcrumbs"));
		}
		for (String nothing : List.of("null", "[]", "{}", "{\"values\": null}", "{\"values\": []}", "{\"values\": {}}")) {
			data(issueId, "{\"breadcrumbs\": " + nothing + "}");
			assertThat(caveats(callTool(Map.of("issue_id", issueId)))).as(nothing)
				.noneSatisfy(caveat -> assertThat(caveat).contains("cannot be read"));
		}
	}

	@Test
	void anExceptionThatIsNoListIsNamedAndTheRestIsShown() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		connect();

		for (String unreadable : List.of("{\"values\": {\"0\": {\"type\": \"E\"}}}", "{\"type\": \"E\"}", "\"E\"")) {
			data(issueId, "{\"breadcrumbs\": [{\"message\": \"a\"}], \"exception\": " + unreadable + "}");
			JsonNode context = callTool(Map.of("issue_id", issueId));
			assertThat(context.has("exception")).as(unreadable).isFalse();
			assertThat(context.path("breadcrumbs")).as(unreadable).hasSize(1);
			assertThat(caveats(context)).as(unreadable).contains(leftOut("exception"));
		}
	}

	private static String leftOut(String fields) {
		return "The Event carries these fields in a form that cannot be read, so they are left out: " + fields
				+ ". get_event_payload returns them as they were sent.";
	}

	private JsonNode withFrames(long issueId, String frames) {
		data(issueId, "{\"exception\": {\"values\": [{\"type\": \"E\", \"stacktrace\": {\"frames\": [" + frames + "]}}]}}");
		return callTool(Map.of("issue_id", issueId));
	}

	private void data(long issueId, String json) {
		jdbc.sql("UPDATE event SET data = ?::jsonb WHERE issue_id = ?").param(json).param(issueId).update();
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
	void theAppFramesNearestTheThrowSiteCarryTheSourceLinesAroundTheFailingOne() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		String frames = IntStream.range(0, 8)
			.mapToObj(i -> """
					{"function": "frame%d", "in_app": %s, "context_line": "failing",
					 "pre_context": ["b7", "b6", "b5", "b4", "b3", "b2", "b1"],
					 "post_context": ["a1", "a2", "a3", "a4", "a5", "a6"]}""".formatted(i, i != 6))
			.collect(Collectors.joining(",", "[", "]"));
		jdbc.sql("UPDATE event SET data = jsonb_set(data, '{exception,values,0,stacktrace,frames}', ?::jsonb) "
				+ "WHERE issue_id = ?")
			.param(frames)
			.param(issueId)
			.update();
		connect();

		List<JsonNode> returned = callTool(Map.of("issue_id", issueId)).path("exception").path("frames").valueStream().toList();

		assertThat(returned).hasSize(8).allSatisfy(frame -> assertThat(frame.path("context_line").asString()).isEqualTo("failing"));
		assertThat(returned.getFirst().path("pre_context")).isEqualTo(mapper.readTree("""
				["b5", "b4", "b3", "b2", "b1"]"""));
		assertThat(returned.getFirst().path("post_context")).isEqualTo(mapper.readTree("""
				["a1", "a2", "a3", "a4", "a5"]"""));
		assertThat(returned.stream().filter(frame -> frame.has("pre_context")).map(frame -> frame.path("function").asString()))
			.containsExactly("frame7", "frame5", "frame4", "frame3", "frame2");
		assertThat(returned.stream().filter(frame -> frame.has("post_context"))).hasSize(5);
	}

	@Test
	void sourceLinesLeftOutAreDisclosedAndCompleteOnesAreNot() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		connect();
		String whole = frame(true, 5, 5);

		assertThat(sourceLineCaveats(issueId, whole, whole, whole, whole, whole)).isEmpty();
		assertThat(sourceLineCaveats(issueId, frame(false, 0, 0), frame(true, 0, 0))).isEmpty();
		for (List<String> cut : List.of(List.of(frame(true, 6, 5)), List.of(frame(true, 5, 6)),
				List.of(frame(false, 1, 0)), List.of(frame(false, 0, 1)),
				List.of(whole, whole, whole, whole, whole, whole))) {
			assertThat(sourceLineCaveats(issueId, cut.toArray(String[]::new))).as("%s", cut).singleElement()
				.isEqualTo("Source lines around a frame are returned only for the 5 in_app frames nearest the throw site, "
						+ "at most 5 on each side. get_event_payload returns them all.");
		}
		String[] fortyOne = IntStream.range(0, 41).mapToObj(i -> i == 0 ? whole : frame(false, 0, 0)).toArray(String[]::new);
		assertThat(sourceLineCaveats(issueId, fortyOne)).isEmpty();
		fortyOne[1] = frame(false, 1, 0);
		assertThat(sourceLineCaveats(issueId, fortyOne)).hasSize(1);
	}

	private static String frame(boolean inApp, int linesBefore, int linesAfter) {
		return """
				{"function": "f", "in_app": %s, "context_line": "failing", "pre_context": [%s], "post_context": [%s]}"""
			.formatted(inApp, String.join(",", java.util.Collections.nCopies(linesBefore, "\"b\"")),
					String.join(",", java.util.Collections.nCopies(linesAfter, "\"a\"")));
	}

	private List<String> sourceLineCaveats(long issueId, String... frames) {
		jdbc.sql("UPDATE event SET data = jsonb_set(data, '{exception,values,0,stacktrace,frames}', ?::jsonb) "
				+ "WHERE issue_id = ?")
			.param("[" + String.join(",", frames) + "]")
			.param(issueId)
			.update();
		return caveats(callTool(Map.of("issue_id", issueId))).stream().filter(caveat -> caveat.startsWith("Source lines")).toList();
	}

	@Test
	void aFrameWithoutSourceLinesHasNoFieldsForThem() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		connect();

		assertThat(callTool(Map.of("issue_id", issueId)).path("exception").path("frames").get(0).propertyNames())
			.doesNotContain("pre_context", "post_context");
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
	void aLogBodyOfExactlyTheLimitIsReturnedWhole() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		seedLog(base.minusSeconds(1), "x".repeat(LogSearchTool.MAX_BODY_CHARS));
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(logBodies(context)).singleElement()
			.satisfies(body -> assertThat(body).hasSize(LogSearchTool.MAX_BODY_CHARS));
	}

	@Test
	void aLogBodyOneCharacterOverTheLimitIsCutAndMarked() {
		postEnvelope(errorEnvelope());
		long issueId = awaitIssue();
		seedLog(base.minusSeconds(1), "x".repeat(LogSearchTool.MAX_BODY_CHARS + 1));
		connect();

		JsonNode context = callTool(Map.of("issue_id", issueId));

		assertThat(logBodies(context)).singleElement()
			.isEqualTo("x".repeat(LogSearchTool.MAX_BODY_CHARS) + "…[+1 chars, not retrievable]");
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
		assertThat(logWindow(longest)).isEqualTo(Duration.ofMinutes(60));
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

	private String goErrorEnvelope() {
		return envelope("event", """
				{"event_id":"%s","timestamp":"%s","platform":"go","level":"error","environment":"prod",\
				"exception":[{"type":"*errors.errorString","value":"no stock"},\
				{"type":"*fmt.wrapError","value":"checkout: no stock","stacktrace":{"frames":[\
				{"module":"main","function":"main","abs_path":"/srv/shop/main.go","lineno":19,"in_app":true}]}}]}"""
			.formatted(hexId(), base));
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
