package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.db.PartitionManager;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.GuardDataset;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.McpSurfaceLimits;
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
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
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

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class McpSurfaceCapsTest {

	private record Call(String tool, Map<String, Object> arguments) {
	}

	private static final Path ADR = Path
		.of("../docs/adr/0056-mcp-tool-definitions-are-byte-capped.md");

	private static final Path BASELINE = Path.of("config/mcp-surface-baseline.txt");

	private static final String WIDEST_WINDOW = "P90D";

	private static final int LONGEST_STORED_EXCERPT = 2048;

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	TelemetrySeeder.Seeded seeded;

	long monitor;

	String token;

	Map<String, Integer> measured;

	@BeforeAll
	void measure() throws IOException {
		seeded = GuardDataset.seedUnlessUnwrittenSinceLastSeed(jdbc, partitions);
		seedAFullPageOfTransactionsInOneGroup();
		seedAFullPageOfMutedIssues();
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
		assertNothingIsOver(limits());
	}

	@Test
	void everyToolIsCalledAtItsWidest() {
		assertThat(itemsUnder(McpSurfaceLimits.response("")))
			.containsExactlyInAnyOrderElementsOf(itemsUnder(McpSurfaceLimits.tool("")));
	}

	@Test
	@Tag("mcp-surface-baseline")
	void lowersTheBaselineToTheseMeasurements() throws IOException {
		McpSurfaceLimits lowered = limits().loweredTo(measured);
		Files.writeString(BASELINE, lowered.baselineText());
		assertNothingIsOver(lowered);
	}

	private static McpSurfaceLimits limits() throws IOException {
		return McpSurfaceLimits.read(Files.readString(ADR), Files.exists(BASELINE) ? Files.readString(BASELINE) : "");
	}

	private void assertNothingIsOver(McpSurfaceLimits limits) {
		String report = limits.report(measured);
		assertThat(report).withFailMessage("%s", report).isEmpty();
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
			for (Call call : widestCalls()) {
				sizes.merge(McpSurfaceLimits.response(call.tool()), bytes(resultText(client, call)), Math::max);
			}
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
		return List.of(new Call("list_projects", Map.of()),
				new Call("find_issues", Map.of("from", WIDEST_WINDOW, "limit", IssueSearchTool.MAX_LIMIT)),
				new Call("find_issues",
						Map.of("from", WIDEST_WINDOW, "limit", IssueSearchTool.MAX_LIMIT, "status", "muted")),
				new Call("get_issue_context", Map.of("issue_id", seeded.issueId(), "from", WIDEST_WINDOW,
						"log_window_minutes", IssueContextTool.MAX_LOG_WINDOW_MINUTES)),
				new Call("get_event_raw", Map.of("event_id", largestEvent())),
				new Call("search_logs", Map.of("from", WIDEST_WINDOW, "limit", LogSearchTool.MAX_LIMIT)),
				new Call("list_log_attributes", Map.of("from", WIDEST_WINDOW)),
				new Call("list_log_attributes",
						Map.of("from", WIDEST_WINDOW, "key", TelemetrySeeder.ATTRIBUTE_KEY)),
				new Call("get_trace", Map.of("trace_id", largestTrace())),
				new Call("performance_overview",
						Map.of("from", WIDEST_WINDOW, "limit", TransactionGroupController.maxGroups())),
				new Call("find_transactions",
						Map.of("project_slug", "seed-0", "name", TelemetrySeeder.KNOWN_TRANSACTION_NAME, "op",
								TelemetrySeeder.KNOWN_TRANSACTION_OP, "from", WIDEST_WINDOW, "limit",
								TransactionSearchTool.MAX_LIMIT)),
				new Call("uptime_status", Map.of("days", UptimeStatusService.WINDOW_DAYS)),
				new Call("list_uptime_incidents", Map.of("monitor_id", monitor, "limit", UptimeIncidentsTool.MAX_LIMIT)),
				new Call("find_failed_uptime_checks",
						Map.of("monitor_id", monitor, "limit", UptimeFailedChecksTool.MAX_LIMIT)));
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
				WHERE id IN (SELECT id FROM issue WHERE id <> ? ORDER BY id LIMIT ?)
				""").param(seeded.issueId()).param(IssueSearchTool.MAX_LIMIT).update();
	}

	private static int jsonBytes(Object value) throws IOException {
		return McpJsonDefaults.getMapper().writeValueAsBytes(value).length;
	}

	private static int bytes(String text) {
		return text.getBytes(StandardCharsets.UTF_8).length;
	}

}
