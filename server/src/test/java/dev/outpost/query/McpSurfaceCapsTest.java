package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.db.PartitionManager;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.GuardDataset;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.McpSurfaceLimits;
import dev.outpost.support.ResultFields;
import dev.outpost.support.TelemetrySeeder;
import dev.outpost.uptime.UptimeStatusService;
import io.modelcontextprotocol.client.McpClient;
import io.modelcontextprotocol.client.McpSyncClient;
import io.modelcontextprotocol.client.transport.HttpClientStreamableHttpTransport;
import io.modelcontextprotocol.json.McpJsonDefaults;
import io.modelcontextprotocol.spec.McpSchema;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.SortedSet;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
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
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class McpSurfaceCapsTest {

	private record Call(String tool, Class<?> result, Map<String, Object> arguments) {
	}

	private static final Path ADR = Path
		.of("../docs/adr/0056-mcp-tool-definitions-are-byte-capped.md");

	private static final String WIDEST_WINDOW = "P90D";

	private static final int LONGEST_STORED_EXCERPT = 2048;

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	@Autowired
	ObjectMapper mapper;

	TelemetrySeeder.Seeded seeded;

	long monitor;

	String token;

	Map<String, Integer> measured;

	SortedSet<String> fieldsNoResponseFilledIn = new TreeSet<>();

	@BeforeAll
	void measure() throws IOException {
		seeded = GuardDataset.seedUnlessUnwrittenSinceLastSeed(jdbc, partitions);
		seedAFullPageOfTransactionsInOneGroup();
		seedAFullPageOfMutedIssues();
		seedAFullStackAndBreadcrumbsOnTheLatestEvent();
		seedTheSpanOfEachErrorInTheLargestTrace();
		seedMorePagesOfSpansInTheLargestTrace();
		seedAKeyTooLargeToReturnInTheLargestEvent();
		seedMoreReleasesThanAProjectLists();
		monitor = jdbc.sql("SELECT min(id) FROM uptime_monitor").query(Long.class).single();
		seedAFullPageOfIncidentsWithTheirFailedChecks();
		seedAnOpenIncidentAndTheWholeDailyHistoryOnEveryMonitor();
		token = ApiTokenRows.insert(jdbc, "surface-caps", ApiTokenService.SCOPE_TELEMETRY_READ);
		measured = measureSurface();
	}

	@AfterAll
	void leaveTheSharedDatabaseEmpty() {
		new TelemetrySeeder(jdbc, partitions).clear();
		jdbc.sql("DELETE FROM api_token").update();
	}

	@Test
	void nothingOnTheMcpSurfaceIsOverItsLimit() throws IOException {
		String report = McpSurfaceLimits.read(Files.readString(ADR)).report(measured);
		assertThat(report).withFailMessage("%s", report).isEmpty();
	}

	@Test
	void everyToolIsCalledAtItsWidest() {
		assertThat(itemsUnder(McpSurfaceLimits.response("")))
			.containsExactlyInAnyOrderElementsOf(itemsUnder(McpSurfaceLimits.tool("")));
	}

	@Test
	void everyResultFieldIsFilledInSomewhereSoNoResponseIsMeasuredThinnerThanItGets() {
		assertThat(fieldsNoResponseFilledIn).isEmpty();
	}

	private List<String> itemsUnder(String prefix) {
		return measured.keySet()
			.stream()
			.filter(item -> item.startsWith(prefix))
			.map(item -> item.substring(prefix.length()))
			.toList();
	}

	private Map<String, Integer> measureSurface() throws IOException {
		Map<String, Integer> sizes = new TreeMap<>();
		sizes.put(McpSurfaceLimits.AGENT_API, bytes(agentApiBody()));
		try (McpSyncClient client = connect()) {
			sizes.put(McpSurfaceLimits.INSTRUCTIONS, bytes(client.getServerInstructions()));
			McpSchema.ListToolsResult tools = client.listTools();
			sizes.put(McpSurfaceLimits.TOOLS_LIST, jsonBytes(tools));
			for (McpSchema.Tool tool : tools.tools()) {
				sizes.put(McpSurfaceLimits.tool(tool.name()), jsonBytes(tool));
			}
			SortedSet<String> filledIn = new TreeSet<>();
			for (Call call : Stream.concat(widestCalls().stream(), callsWhoseFieldsTheWidestOnesLeaveOut().stream()).toList()) {
				String text = resultText(client, call);
				sizes.merge(McpSurfaceLimits.response(call.tool()), bytes(text), Math::max);
				ResultFields.declaredBy(call.result())
					.forEach(field -> fieldsNoResponseFilledIn.add(call.tool() + " " + field));
				ResultFields.filledIn(mapper.readTree(text)).forEach(field -> filledIn.add(call.tool() + " " + field));
			}
			fieldsNoResponseFilledIn.removeAll(filledIn);
			fieldsNoResponseFilledIn.removeIf(field -> field.endsWith(" matched_at_least")
					&& filledIn.contains(field.replace(" matched_at_least", " matched")));
		}
		return sizes;
	}

	private McpSyncClient connect() {
		McpSyncClient client = McpClient
			.sync(HttpClientStreamableHttpTransport.builder("http://localhost:" + port)
				.httpRequestCustomizer((request, method, uri, body, context) -> request.header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
				.build())
			.build();
		client.initialize();
		return client;
	}

	private List<Call> widestCalls() {
		return List.of(new Call("list_projects", ProjectListTool.ProjectListResult.class, Map.of()),
				new Call("list_issues", IssueSearchTool.IssueSearchResult.class, Map.of("from", WIDEST_WINDOW, "limit", IssueSearchTool.MAX_LIMIT)),
				new Call("list_issues", IssueSearchTool.IssueSearchResult.class,
						Map.of("from", WIDEST_WINDOW, "limit", IssueSearchTool.MAX_LIMIT, "status", "muted")),
				new Call("get_issue", IssueContextTool.IssueContextResult.class, Map.of("issue_id", seeded.issueId(), "from", WIDEST_WINDOW,
						"log_window_minutes", IssueContextTool.MAX_LOG_WINDOW_MINUTES)),
				new Call("get_event_payload", EventRawTool.EventRawResult.class, Map.of("event_id", largestEvent())),
				new Call("list_log_records", LogSearchTool.LogSearchResult.class, Map.of("from", WIDEST_WINDOW, "limit", LogSearchTool.MAX_LIMIT)),
				new Call("list_log_attribute_keys", LogAttributeKeysTool.LogAttributeKeysResult.class, Map.of("from", WIDEST_WINDOW)),
				new Call("list_log_attribute_values", LogAttributeValuesTool.LogAttributeValuesResult.class,
						Map.of("from", WIDEST_WINDOW, "key", TelemetrySeeder.ATTRIBUTE_KEY)),
				new Call("get_trace", TraceTool.TraceResult.class, Map.of("trace_id", largestTrace())),
				new Call("performance_overview", PerformanceOverviewTool.PerformanceOverviewResult.class,
						Map.of("from", WIDEST_WINDOW, "limit", TransactionGroupController.maxGroups())),
				new Call("list_transactions", TransactionSearchTool.TransactionSearchResult.class,
						Map.of("project_slug", "seed-0", "name", TelemetrySeeder.KNOWN_TRANSACTION_NAME, "op",
								TelemetrySeeder.KNOWN_TRANSACTION_OP, "from", WIDEST_WINDOW, "limit",
								TransactionSearchTool.MAX_LIMIT)),
				new Call("list_uptime_monitors", UptimeStatusTool.UptimeStatusResult.class, Map.of("days", UptimeStatusService.WINDOW_DAYS)),
				new Call("list_uptime_incidents", UptimeIncidentsTool.UptimeIncidentsResult.class, Map.of("from", WIDEST_WINDOW, "limit", UptimeIncidentsTool.MAX_LIMIT)),
				new Call("list_failed_uptime_checks", UptimeFailedChecksTool.UptimeFailedChecksResult.class,
						Map.of("monitor_id", monitor, "from", WIDEST_WINDOW, "limit", UptimeFailedChecksTool.MAX_LIMIT)));
	}

	private List<Call> callsWhoseFieldsTheWidestOnesLeaveOut() {
		long incident = jdbc.sql("SELECT max(incident_id) FROM uptime_check").query(Long.class).single();
		return List.of(
				new Call("performance_overview", PerformanceOverviewTool.PerformanceOverviewResult.class,
						Map.of("from", WIDEST_WINDOW, "limit", 1)),
				new Call("list_log_records", LogSearchTool.LogSearchResult.class,
						Map.of("from", WIDEST_WINDOW, "project_slugs", List.of("seed-0"), "environments",
								List.of("production"), "release", "app@1.0.0")),
				new Call("list_failed_uptime_checks", UptimeFailedChecksTool.UptimeFailedChecksResult.class,
						Map.of("monitor_id", monitor, "incident_id", incident)),
				new Call("list_failed_uptime_checks", UptimeFailedChecksTool.UptimeFailedChecksResult.class,
						Map.of("monitor_id", monitor, "limit", 1)),
				new Call("list_log_records", LogSearchTool.LogSearchResult.class, Map.of("levels", "nothing-logs-at-this")),
				new Call("list_log_attribute_keys", LogAttributeKeysTool.LogAttributeKeysResult.class,
						Map.of("from", "PT0.001S")),
				new Call("list_uptime_incidents", UptimeIncidentsTool.UptimeIncidentsResult.class,
						Map.of("from", "P1D", "to", Instant.now().minus(Duration.ofDays(80)).toString())));
	}

	private String resultText(McpSyncClient client, Call call) {
		McpSchema.CallToolResult result = client
			.callTool(McpSchema.CallToolRequest.builder(call.tool()).arguments(call.arguments()).build());
		assertThat(result.isError()).as("%s", result).isNotEqualTo(true);
		assertThat(result.content()).as(call.tool()).singleElement().isInstanceOf(McpSchema.TextContent.class);
		return ((McpSchema.TextContent) result.content().getFirst()).text();
	}

	private String agentApiBody() {
		HttpHeaders headers = new HttpHeaders();
		headers.setBearerAuth(token);
		ResponseEntity<byte[]> response = new HttpTestClient().exchange("http://localhost:" + port + "/api/agent",
				HttpMethod.GET, new HttpEntity<>(headers), byte[].class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return new String(response.getBody(), StandardCharsets.UTF_8);
	}

	private String largestTrace() {
		return jdbc.sql("""
				SELECT trace_id FROM (
				    SELECT trace_id FROM txn
				    UNION ALL SELECT trace_id FROM span
				    UNION ALL SELECT trace_id FROM event
				    UNION ALL SELECT trace_id FROM log_record
				) t GROUP BY trace_id ORDER BY count(*) DESC, trace_id LIMIT 1
				""").query(String.class).single();
	}

	private String largestEvent() {
		return jdbc.sql("SELECT id::text FROM event ORDER BY octet_length(data::text) DESC, id LIMIT 1")
			.query(String.class)
			.single();
	}

	private void seedAFullPageOfTransactionsInOneGroup() {
		jdbc.sql("""
				INSERT INTO txn (id, project_id, environment, release, trace_id, span_id, name, op, start_ts, end_ts,
				                 duration_ms, status, data)
				SELECT gen_random_uuid(), ?, 'production', 'app@1.0.0', lpad(to_hex(g), 32, 'f'),
				       lpad(to_hex(g), 16, 'f'), ?, ?, now() - make_interval(hours => g),
				       now() - make_interval(hours => g) + interval '120 ms', 120, 'ok', '{}'::jsonb
				FROM generate_series(1, ?) g
				""")
			.param(seeded.projectId())
			.param(TelemetrySeeder.KNOWN_TRANSACTION_NAME)
			.param(TelemetrySeeder.KNOWN_TRANSACTION_OP)
			.param(TransactionSearchTool.MAX_LIMIT)
			.update();
	}

	private void seedAFullPageOfIncidentsWithTheirFailedChecks() {
		jdbc.sql("""
				WITH failed AS (
				    SELECT id, checked_at FROM uptime_check
				    WHERE monitor_id = ? AND NOT success
				    ORDER BY checked_at DESC LIMIT ?
				), opened AS (
				    INSERT INTO uptime_incident (monitor_id, opened_at, closed_at, last_error)
				    SELECT ?, checked_at, checked_at + interval '5 minutes', 'timeout'
				    FROM failed
				    RETURNING id, opened_at
				)
				UPDATE uptime_check c
				SET incident_id = opened.id, status_code = 503, failure_kind = 'http_status',
				    error = 'HTTP 503', requested_url = 'https://example.invalid/health/1',
				    final_url = 'https://example.invalid/unavailable', response_excerpt = repeat('x', ?),
				    response_headers = '{"content-type":"text/html","content-length":"2048","server":"nginx"}'
				FROM failed JOIN opened ON opened.opened_at = failed.checked_at
				WHERE c.id = failed.id
				""")
			.param(monitor)
			.param(UptimeIncidentsTool.MAX_LIMIT)
			.param(monitor)
			.param(LONGEST_STORED_EXCERPT)
			.update();
	}

	private void seedAnOpenIncidentAndTheWholeDailyHistoryOnEveryMonitor() {
		jdbc.sql("INSERT INTO uptime_incident (monitor_id, last_error) SELECT id, 'timeout' FROM uptime_monitor").update();
		jdbc.sql("""
				INSERT INTO uptime_check_daily (monitor_id, day, total, failures, success_latency_sum_ms)
				SELECT m.id, (now() AT TIME ZONE 'UTC')::date - d, 288, 3, 285 * 70
				FROM uptime_monitor m CROSS JOIN generate_series(0, ?) d
				ON CONFLICT DO NOTHING
				""").param(UptimeStatusService.WINDOW_DAYS - 1).update();
	}

	private void seedAFullPageOfMutedIssues() {
		jdbc.sql("""
				UPDATE issue SET status = 'muted', drops_new_events = true, dropped_event_count = 1000, last_dropped_at = now()
				WHERE id IN (SELECT id FROM issue ORDER BY id LIMIT ?)
				""").param(IssueSearchTool.MAX_LIMIT).update();
	}

	private void seedAFullStackAndBreadcrumbsOnTheLatestEvent() {
		jdbc.sql("""
				UPDATE event SET symbolication_status = 'partial', data = data || jsonb_build_object(
				    'breadcrumbs', (SELECT jsonb_agg(jsonb_build_object('timestamp', now(), 'type', 'http',
				        'category', 'request', 'level', 'info', 'message', 'GET /api/orders/' || g))
				        FROM generate_series(1, ? + 1) g),
				    'exception', jsonb_set(data -> 'exception', '{values,0,stacktrace,frames}',
				        (SELECT jsonb_agg(jsonb_build_object('module', 'dev.outpost.OrderService',
				            'function', 'loadCustomer', 'in_app', true, 'lineno', g, 'colno', 17,
				            'filename', 'OrderService.java',
				            'abs_path', '/srv/app/src/main/java/dev/outpost/OrderService.java',
				            'context_line', 'Customer customer = customers.findById(order.customerId());',
				            'pre_context', jsonb_build_array('Order order = orders.findById(id);'),
				            'post_context', jsonb_build_array('return customer;')))
				        FROM generate_series(1, ? + 1) g)))
				WHERE id = (SELECT id FROM event WHERE issue_id = ? ORDER BY "timestamp" DESC, id DESC LIMIT 1)
				""")
			.param(IssueContextTool.MAX_BREADCRUMBS)
			.param(IssueContextTool.MAX_STACK_FRAMES)
			.param(seeded.issueId())
			.update();
	}

	private void seedTheSpanOfEachErrorInTheLargestTrace() {
		jdbc.sql("""
				UPDATE event SET data = jsonb_set(data, '{contexts,trace}', '{"span_id":"00000000000003e9"}')
				WHERE trace_id = ?
				""").param(largestTrace()).update();
	}

	private void seedMorePagesOfSpansInTheLargestTrace() {
		jdbc.sql("""
				INSERT INTO span (id, txn_id, project_id, trace_id, span_id, parent_span_id, op, description, start_ts, end_ts,
				                  duration_ms, status)
				SELECT gen_random_uuid(), gen_random_uuid(), ?, ?, lpad(to_hex(g), 16, 'a'), lpad(to_hex(g), 16, 'b'),
				       'db.sql.query', 'SELECT * FROM orders WHERE id = $1', now(), now(), 40, 'ok'
				FROM generate_series(1, 500) g
				""").param(seeded.projectId()).param(largestTrace()).update();
	}

	private void seedAKeyTooLargeToReturnInTheLargestEvent() {
		jdbc.sql("UPDATE event SET data = data || jsonb_build_object('request', jsonb_build_object('data', repeat('r', 30000))) "
				+ "WHERE id = ?::uuid").param(largestEvent()).update();
	}

	private void seedMoreReleasesThanAProjectLists() {
		jdbc.sql("INSERT INTO release (project_id, version) SELECT p.id, 'app@2.0.' || g FROM project p, generate_series(1, ?) g")
			.param(ProjectListTool.MAX_RECENT_RELEASES)
			.update();
		jdbc.sql("""
				INSERT INTO release_first_seen (project_id, release, environment, first_seen)
				SELECT r.project_id, r.version, e.name, now()
				FROM release r JOIN environment e ON e.project_id = r.project_id
				WHERE starts_with(r.version, 'app@2.0.') AND r.version <> 'app@2.0.1'
				""").update();
		jdbc.sql("UPDATE release SET first_seen_not_retained = true WHERE version = 'app@2.0.1'").update();
	}

	private static int jsonBytes(Object value) throws IOException {
		return McpJsonDefaults.getMapper().writeValueAsBytes(value).length;
	}

	private static int bytes(String text) {
		return text.getBytes(StandardCharsets.UTF_8).length;
	}

}
