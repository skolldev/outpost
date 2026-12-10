package dev.outpost.bench;

import static dev.outpost.bench.ScenarioFilter.EVENT_DETAIL;
import static dev.outpost.bench.ScenarioFilter.ISSUES;
import static dev.outpost.bench.ScenarioFilter.ISSUES_SATURATION;
import static dev.outpost.bench.ScenarioFilter.LOGS;
import static dev.outpost.bench.ScenarioFilter.RELEASES;
import static dev.outpost.bench.ScenarioFilter.TRACES;
import static dev.outpost.bench.ScenarioFilter.TRACE_DETAIL;
import static dev.outpost.bench.ScenarioFilter.UPTIME;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import dev.outpost.db.PartitionManager;
import dev.outpost.query.QueryGuard;
import dev.outpost.query.QueryPlans;
import dev.outpost.support.PlanFacts;
import dev.outpost.support.TelemetrySeeder;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(BenchContainerConfiguration.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
@Tag("benchmark")
@Tag("retrieval")
class RetrievalBenchmark {

	private static final Duration STEP_DURATION = Duration.ofSeconds(10);

	private static final int MAX_SCENARIO_RATE = 20;

	private static final double TARGET_CONCURRENCY = 4;

	private static final int MIN_SAMPLES = 20;

	private static final long DRIVABLE_MILLIS = LoadDriver.REQUEST_TIMEOUT.toMillis() / 2;

	private static final Duration PROBE_TIMEOUT = Duration.ofMinutes(3);

	private static final Duration QUIESCE_TIMEOUT = Duration.ofMinutes(3);

	private static final int[] SATURATION_MULTIPLES = { 1, 2, 4, 8, 16 };

	private static final int ISSUE_PAGE_SIZE = 50;

	private static final int LOG_PAGE_SIZE = 100;

	private static final int TRACE_PAGE_SIZE = 50;

	private static final int DEEP_ISSUE_PAGE = 50;

	private static final int DEEP_LOG_PAGE = 50;

	private static final int DEEP_TRACE_PAGE = 20;

	private static final int UI_WINDOW_DAYS = 14;

	private static final int ANY_SIZE = -1;

	private static final RetrievalReport REPORT = new RetrievalReport("Outpost retrieval benchmark");

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	@Autowired
	ObjectMapper mapper;

	final LoadDriver driver = new LoadDriver();

	final HttpClient http = HttpClient.newHttpClient();

	TelemetrySeeder.Seeded seeded;

	ScenarioFilter scenarios;

	String session;

	long datasetRows;

	@BeforeAll
	void seedOnce() {
		scenarios = ScenarioFilter.ofRetrievalBenchmark();
		double scale = Double.parseDouble(System.getProperty("outpost.bench.scale", "1.0"));
		TelemetrySeeder.Scale target = TelemetrySeeder.Scale.DEFAULT.times(scale);
		Instant startedAt = Instant.now();
		seeded = new TelemetrySeeder(jdbc, partitions).seed(target);
		datasetRows = seeded.events() + seeded.logs() + seeded.txns() + seeded.spans();
		session = login();

		REPORT.condition("bench_scale", scale);
		REPORT.condition("scenarios", scenarios.describe());
		REPORT.condition("dataset_rows", datasetRows);
		REPORT.condition("events", seeded.events());
		REPORT.condition("log_records", seeded.logs());
		REPORT.condition("transactions", seeded.txns());
		REPORT.condition("spans", seeded.spans());
		REPORT.condition("issues", seeded.issues());
		REPORT.condition("retention_window_days", target.windowDays());
		REPORT.condition("seed_seconds", Duration.between(startedAt, Instant.now()).toSeconds());
		seeded.settings().forEach(REPORT::condition);
	}

	@AfterAll
	void writeReport() {
		driver.close();
		http.close();
		if (seeded != null) {
			REPORT.write();
		}
	}

	@Test
	@Order(1)
	void issueList() throws Exception {
		assumeSelected(ISSUES);
		measure(ISSUES, "page 1", "/issues", "issues", ISSUE_PAGE_SIZE,
				issuePagePlan(QueryPlans.issueList(null, null, null, null, null, null, null, "last_seen", null)));
		measure(ISSUES, "sort=count", "/issues?sort=count", "issues", ISSUE_PAGE_SIZE,
				issuePagePlan(QueryPlans.issueList(null, null, null, null, null, null, null, "count", null)));
		measure(ISSUES, "query=", "/issues?query=order", "issues", ANY_SIZE,
				issuePagePlan(QueryPlans.issueList(null, null, null, null, null, null, "order", "last_seen", null)));
		measure(ISSUES, "release=", "/issues?release=" + seeded.release(), "issues", ANY_SIZE, issuePagePlan(
				QueryPlans.issueList(null, null, null, seeded.release(), null, null, null, "last_seen", null)));
		measure(ISSUES, "environment=", "/issues?environment=" + seeded.environment(), "issues", ANY_SIZE,
				issuePagePlan(QueryPlans.issueList(null, List.of(seeded.environment()), null, null, null, null, null,
						"last_seen", null)));
		measure(ISSUES, "project=", "/issues?project=" + seeded.projectId(), "issues", ANY_SIZE,
				issuePagePlan(QueryPlans.issueList(List.of(seeded.projectId()), null, null, null, null, null, null,
						"last_seen", null)));
	}

	private PlanFacts issuePagePlan(QueryPlans.Built list) {
		List<Long> ids = QueryPlans.issueIdsOnPage(jdbc, list);
		assertThat(ids).as("issues matched by the scenario's own list query").isNotEmpty();
		return sum(List.of(list, QueryPlans.sparkline(ids, QueryPlans.sparklineSince()),
				QueryPlans.environmentRollup(ids)));
	}

	@Test
	@Order(2)
	void issueDeepPagination() throws Exception {
		assumeSelected(ISSUES);
		CursorWalk walk = walk("/issues", "issues", DEEP_ISSUE_PAGE);
		measure(ISSUES, "page " + walk.depth(), "/issues?cursor=" + walk.cursor(), "issues",
				pageSizeReached(walk, ISSUE_PAGE_SIZE), issuePagePlan(
						QueryPlans.issueList(null, null, null, null, null, null, null, "last_seen", walk.cursor())));
	}

	@Test
	void logStream() throws Exception {
		assumeSelected(LOGS);
		measure(LOGS, "page 1", "/logs", "logs", LOG_PAGE_SIZE,
				QueryPlans.logs(null, null, null, null, null, null, null, null, null, null));
		Instant from = uiWindowStart();
		measure(LOGS, "page 1, 14d", "/logs?from=" + encode(from.toString()), "logs", LOG_PAGE_SIZE,
				QueryPlans.logs(null, null, null, null, null, null, null, from, null, null));
		measure(LOGS, "page 1, 14d, project=", logsInWindow(from), "logs", LOG_PAGE_SIZE, QueryPlans
			.logs(List.of(seeded.projectId()), null, null, null, null, null, null, from, null, null));
		measure(LOGS, "query=", "/logs?query=" + encode(seeded.bodyNeedle()), "logs", ANY_SIZE,
				QueryPlans.logs(null, null, null, null, null, seeded.bodyNeedle(), null, null, null, null));
		String attr = seeded.attributeKey() + "=" + seeded.attributeValue();
		measure(LOGS, "attr=", "/logs?attr=" + encode(attr), "logs", ANY_SIZE,
				QueryPlans.logs(null, null, null, null, null, null, List.of(attr), null, null, null));
		measure(LOGS, "trace_id=", "/logs?trace_id=" + seeded.traceId(), "logs", ANY_SIZE,
				QueryPlans.logs(null, null, null, seeded.traceId(), null, null, null, null, null, null));
	}

	@Test
	void logAttributeSuggestions() throws Exception {
		assumeSelected(LOGS);
		Instant from = uiWindowStart();
		measure(LOGS, "attribute keys, 14d", "/logs/attribute-keys?from=" + encode(from.toString()), "keys",
				ANY_SIZE, QueryPlans.logAttributeKeys(null, from));
		measure(LOGS, "attribute values, 14d", "/logs/attribute-values?key=logger.name&from=" + encode(from.toString()),
				"values", ANY_SIZE, QueryPlans.logAttributeValues("logger.name", null, null, from));
		measure(LOGS, "attribute values, 14d, project=", "/logs/attribute-values?key=logger.name&project="
				+ seeded.projectId() + "&from=" + encode(from.toString()), "values", ANY_SIZE,
				QueryPlans.logAttributeValues("logger.name", List.of(seeded.projectId()), null, from));
	}

	@Test
	void logDeepPagination() throws Exception {
		assumeSelected(LOGS);
		CursorWalk walk = walk("/logs", "logs", DEEP_LOG_PAGE);
		measure(LOGS, "page " + walk.depth(), "/logs?cursor=" + walk.cursor(), "logs",
				pageSizeReached(walk, LOG_PAGE_SIZE),
				QueryPlans.logs(null, null, null, null, null, null, null, null, null, walk.cursor()));

		Instant from = uiWindowStart();
		CursorWalk scoped = walk(logsInWindow(from), "logs", DEEP_LOG_PAGE);
		measure(LOGS, "page " + scoped.depth() + ", 14d, project=",
				logsInWindow(from) + "&cursor=" + scoped.cursor(), "logs", pageSizeReached(scoped, LOG_PAGE_SIZE),
				QueryPlans.logs(List.of(seeded.projectId()), null, null, null, null, null, null, from, null,
						scoped.cursor()));
	}

	private String logsInWindow(Instant from) {
		return "/logs?project=" + seeded.projectId() + "&from=" + encode(from.toString());
	}

	private static Instant uiWindowStart() {
		return Instant.now().minus(UI_WINDOW_DAYS, ChronoUnit.DAYS);
	}

	@Test
	void traceSearch() throws Exception {
		assumeSelected(TRACES);
		measureTraces("page 1", "/traces", TRACE_PAGE_SIZE, traceStatements(null, null, null));
		measureTraces("has_errors=true", "/traces?has_errors=true", ANY_SIZE, traceStatements(true, null, null));
		Instant from = uiWindowStart();
		measureTraces("page 1, 14d", tracesInWindow(from), TRACE_PAGE_SIZE, traceStatements(null, from, null));
		measureTraces("has_errors=true, 14d", tracesInWindow(from) + "&has_errors=true", ANY_SIZE,
				traceStatements(true, from, null));
	}

	private static String tracesInWindow(Instant from) {
		return "/traces?from=" + encode(from.toString());
	}

	@Test
	void traceDeepPagination() throws Exception {
		assumeSelected(TRACES);
		measureTracesAtDepth("page %d", "/traces", null, null);
		measureTracesAtDepth("has_errors=true, page %d", "/traces?has_errors=true", true, null);
		Instant from = uiWindowStart();
		measureTracesAtDepth("page %d, 14d", tracesInWindow(from), null, from);
	}

	private void measureTracesAtDepth(String step, String path, Boolean hasErrors, Instant from) throws Exception {
		CursorWalk walk = walk(path, "traces", DEEP_TRACE_PAGE);
		measureTraces(step.formatted(walk.depth()),
				path + (path.contains("?") ? "&" : "?") + "cursor=" + walk.cursor(),
				pageSizeReached(walk, TRACE_PAGE_SIZE), traceStatements(hasErrors, from, walk.cursor()));
	}

	private List<QueryPlans.Built> traceStatements(Boolean hasErrors, Instant from, String cursor) {
		return QueryPlans.traceSearchStatements(jdbc, null, null, null, null, null, null, hasErrors, from, null,
				cursor);
	}

	private void measureTraces(String step, String path, int expectedRows, List<QueryPlans.Built> statements)
			throws Exception {
		PlanFacts plan = sum(statements);
		assertThat(plan.tempBlocks())
			.as("temp-file blocks for trace search, %s — a page must not sort to disk (#133)%n%s", step, plan.plan())
			.isZero();
		QueryGuard.assertNoJit(plan, "trace search, " + step);
		measure(TRACES, step, path, "traces", expectedRows, plan);
	}

	@Test
	void traceDetail() throws Exception {
		assumeSelected(TRACE_DETAIL);
		measure(TRACE_DETAIL, "4-table fan-out", "/traces/" + seeded.traceId(), "transactions", ANY_SIZE,
				sum(QueryPlans.traceDetail(seeded.traceId())), "spans", "errors", "logs");
	}

	@Test
	void otherPages() throws Exception {
		assumeSelected(RELEASES, UPTIME, EVENT_DETAIL);
		if (scenarios.selects(RELEASES)) {
			measure(RELEASES, "list", "/releases?project=" + seeded.projectId(), null, ANY_SIZE,
					QueryPlans.releaseList(seeded.projectId()));
		}
		if (scenarios.selects(UPTIME)) {
			measure(UPTIME, "overview", "/uptime/overview", null, ANY_SIZE, PlanFacts.NONE);
		}
		if (scenarios.selects(EVENT_DETAIL)) {
			measure(EVENT_DETAIL, "+ 2 neighbours", "/events/" + seeded.eventId(), null, ANY_SIZE,
					sum(QueryPlans.eventDetail(seeded.eventId(), seeded.issueId(), seeded.eventTimestamp())));
		}
	}

	private void assumeSelected(String... anyOf) {
		assumeTrue(List.of(anyOf).stream().anyMatch(scenarios::selects),
				() -> "-Pbench.scenario=" + scenarios.describe() + " leaves out " + String.join(", ", anyOf));
	}

	@Test
	@Order(Integer.MAX_VALUE)
	void issueListSaturationLadder() throws Exception {
		assumeSelected(ISSUES_SATURATION);
		PlanFacts plan = issuePagePlan(QueryPlans.issueList(null, null, null, null, null, null, null, "last_seen", null));
		Probe probe = validate(ISSUES_SATURATION, "/issues", "issues", ISSUE_PAGE_SIZE);
		int base = Math.max(1, (int) Math.round(1000.0 / Math.max(probe.millis(), 1)));

		for (int multiple : SATURATION_MULTIPLES) {
			int rate = base * multiple;
			LoadDriver.Result result = driver.run(new LoadDriver.Step(rate, STEP_DURATION), () -> request("/issues"));
			System.out.printf("issue list @ %4d/s → p50 %8.1f ms, p99 %8.1f ms, %d non-200%n", rate, result.p50Millis(),
					result.p99Millis(), result.offered() - result.status(200));
			REPORT.add(new RetrievalReport.Row(ISSUES_SATURATION, rate + "/s", result, datasetRows, ISSUE_PAGE_SIZE,
					plan));
			quiesce(probe);
		}
	}

	private void quiesce(Probe reference) throws Exception {
		long deadline = System.nanoTime() + QUIESCE_TIMEOUT.toNanos();
		while (System.nanoTime() < deadline) {
			long startedAt = System.nanoTime();
			http.send(probeRequest("/issues"), HttpResponse.BodyHandlers.discarding());
			long millis = (System.nanoTime() - startedAt) / 1_000_000;
			if (millis <= Math.max(reference.millis() * 2, 100)) {
				return;
			}
		}
		System.out.printf("note: server still slow %s after a saturation step; later rows may carry its backlog%n",
				QUIESCE_TIMEOUT);
	}

	private PlanFacts sum(List<QueryPlans.Built> queries) {
		PlanFacts total = PlanFacts.NONE;
		for (QueryPlans.Built query : queries) {
			total = total.merge(query.explain(jdbc));
		}
		return total;
	}

	private void measure(String scenario, String step, String path, String listKey, int expectedRows,
			QueryPlans.Built plan) throws Exception {
		measure(scenario, step, path, listKey, expectedRows, plan.explain(jdbc));
	}

	private void measure(String scenario, String step, String path, String listKey, int expectedRows, PlanFacts plan,
			String... alsoNonEmpty) throws Exception {
		Probe probe = validate(scenario + " " + step, path, listKey, expectedRows, alsoNonEmpty);
		if (probe.millis() > DRIVABLE_MILLIS) {
			System.out.printf("%-14s %-18s TOO SLOW TO DRIVE — one request took %d ms; reporting that sample alone%n",
					scenario, step, probe.millis());
			REPORT.add(new RetrievalReport.Row(scenario, step + " (single sample)", probe.asResult(), datasetRows,
					probe.rows(), plan));
			return;
		}
		LoadDriver.Result result = driver.run(stepFor(probe), () -> request(path));

		assertThat(result.failures()).as("driver/socket failures during %s %s", scenario, step).isZero();
		assertThat(result.shed()).as("requests shed by the load driver during %s %s", scenario, step).isZero();
		assertThat(result.offered() - result.status(200)).as("non-200 responses during %s %s", scenario, step).isZero();

		System.out.printf("%-14s %-18s %3d/s  p50 %7.1f ms  p99 %7.1f ms  %5d rows  %9d blocks%n", scenario, step,
				result.targetRate(), result.p50Millis(), result.p99Millis(), probe.rows(), plan.logicalIo());
		REPORT.add(new RetrievalReport.Row(scenario, step, result, datasetRows, probe.rows(), plan));
	}

	private static LoadDriver.Step stepFor(Probe probe) {
		double seconds = Math.max(probe.millis(), 1) / 1000.0;
		int rate = (int) Math.clamp(Math.round(TARGET_CONCURRENCY / seconds), 1, MAX_SCENARIO_RATE);
		long duration = Math.max(STEP_DURATION.toSeconds(), Math.ceilDiv(MIN_SAMPLES, rate));
		return new LoadDriver.Step(rate, Duration.ofSeconds(duration));
	}

	private record Probe(long rows, long millis) {

		LoadDriver.Result asResult() {
			return new LoadDriver.Result(1, 1, 1, 1, Map.of(200, 1L), Map.of(), 0, millis, millis, millis, millis);
		}
	}

	private Probe validate(String what, String path, String listKey, int expectedRows, String... alsoNonEmpty)
			throws Exception {
		long startedAt = System.nanoTime();
		HttpResponse<String> response = http.send(probeRequest(path), HttpResponse.BodyHandlers.ofString());
		long millis = (System.nanoTime() - startedAt) / 1_000_000;
		assertThat(response.statusCode()).as("status for %s", what).isEqualTo(200);

		JsonNode body = mapper.readTree(response.body());
		for (String key : alsoNonEmpty) {
			assertNonEmptyList(body, key, what);
		}
		if (listKey == null) {
			if (!body.isArray()) {
				return new Probe(1, millis);
			}
			assertThat(body.size()).as("rows returned by %s — an empty page is fast and meaningless", what).isPositive();
			return new Probe(body.size(), millis);
		}
		JsonNode list = assertNonEmptyList(body, listKey, what);
		if (expectedRows != ANY_SIZE) {
			assertThat(list.size()).as("page size for %s", what).isEqualTo(expectedRows);
		}
		return new Probe(list.size(), millis);
	}

	private static JsonNode assertNonEmptyList(JsonNode body, String listKey, String what) {
		JsonNode list = body.get(listKey);
		assertThat(list).as("`%s` in the response for %s", listKey, what).isNotNull();
		assertThat(list.size()).as("`%s` rows returned by %s — an empty page is fast and meaningless", listKey, what)
			.isPositive();
		return list;
	}

	private CursorWalk walk(String path, String listKey, int target) throws Exception {
		CursorWalk walk = CursorWalk.to(target, cursor -> {
			String url = cursor == null ? path : path + (path.contains("?") ? "&" : "?") + "cursor=" + cursor;
			HttpResponse<String> response = http.send(probeRequest(url), HttpResponse.BodyHandlers.ofString());
			assertThat(response.statusCode()).as("status walking %s", path).isEqualTo(200);

			JsonNode body = mapper.readTree(response.body());
			JsonNode next = body.get("next_cursor");
			return new CursorWalk.Page(idsOf(body.get(listKey)),
					next == null || next.isNull() ? null : next.asString());
		});
		if (walk.depth() < target) {
			System.out.printf("note: %s ran out of rows at page %d of a requested %d%n", path, walk.depth(), target);
		}
		System.out.printf("walked %s to page %d%n", path, walk.depth());
		return walk;
	}

	private static int pageSizeReached(CursorWalk walk, int pageSize) {
		return walk.pageIsFull() ? pageSize : ANY_SIZE;
	}

	private static List<String> idsOf(JsonNode list) {
		List<String> ids = new ArrayList<>();
		for (JsonNode row : list) {
			ids.add(row.get("id").asString());
		}
		return ids;
	}

	private HttpRequest request(String path) {
		return requestWithin(path, LoadDriver.REQUEST_TIMEOUT);
	}

	private HttpRequest probeRequest(String path) {
		return requestWithin(path, PROBE_TIMEOUT);
	}

	private HttpRequest requestWithin(String path, Duration timeout) {
		return HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/internal" + path))
			.timeout(timeout)
			.header("Cookie", session)
			.GET()
			.build();
	}

	private String login() {
		try {
			HttpResponse<String> response = http.send(
					HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/internal/auth/login"))
						.header("Content-Type", "application/json")
						.POST(HttpRequest.BodyPublishers
							.ofString("{\"email\":\"admin@test.local\",\"password\":\"test-password\"}"))
						.build(),
					HttpResponse.BodyHandlers.ofString());
			assertThat(response.statusCode()).as("login").isEqualTo(200);
			String cookie = response.headers().firstValue("set-cookie").orElseThrow();
			return cookie.split(";")[0];
		}
		catch (Exception e) {
			throw new IllegalStateException("could not authenticate the benchmark", e);
		}
	}

	private static String encode(String value) {
		return java.net.URLEncoder.encode(value, java.nio.charset.StandardCharsets.UTF_8);
	}

}
