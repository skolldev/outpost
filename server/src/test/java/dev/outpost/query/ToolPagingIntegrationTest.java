package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.db.PartitionManager;
import dev.outpost.ingest.IngestQueue;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.IngestDrain;
import dev.outpost.support.McpTestClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import java.util.zip.InflaterInputStream;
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
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class ToolPagingIntegrationTest {

	private static final int RESPONSE_CAP = 20_000;

	private static final int MORE_PAGES_THAN_ANY_TEST_NEEDS = 60;

	private static final String TRACE_ID = "ab".repeat(16);

	private static final String PUBLIC_KEY = "0123456789abcdef0123456789abcdef";

	private static final String ANOTHER_QUERY = "This cursor belongs to a different query. Pass next_cursor with the same "
			+ "other inputs, or omit cursor for the first page.";

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	@Autowired
	PartitionManager partitions;

	@Autowired
	IngestQueue ingestQueue;

	McpTestClient client;

	String token;

	Instant at;

	long shop;

	@BeforeEach
	void setUp() {
		for (String table : List.of("uptime_check", "uptime_check_daily", "uptime_incident", "uptime_monitor", "span",
				"txn", "log_record", "log_attribute_key", "event", "issue", "release", "environment", "project",
				"api_token")) {
			jdbc.sql("DELETE FROM " + table).update();
		}
		at = Instant.now().truncatedTo(ChronoUnit.SECONDS).minusSeconds(3600);
		shop = project("shop");
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)").param(shop).param(PUBLIC_KEY).update();
		token = ApiTokenRows.insert(jdbc, "paging", ApiTokenService.SCOPE_TELEMETRY_READ);
		for (String table : PartitionManager.TABLES) {
			partitions.ensurePartitions(table, List.of(at, at.minus(Duration.ofDays(7))));
		}
		client = new McpTestClient(port, mapper).connect(token);
	}

	@Test
	void issuesPageToTheEndInEveryOrderWithoutRepeatsEvenWhereStatusesTie() {
		issues(8, "Crash");
		jdbc.sql("UPDATE issue SET status = 'resolved' WHERE title IN ('Crash 2', 'Crash 4', 'Crash 6')").update();
		jdbc.sql("UPDATE issue SET status = 'muted' WHERE title = 'Crash 8'").update();
		List<Long> expected = jdbc.sql("SELECT id FROM issue WHERE status <> 'muted' ORDER BY id DESC")
			.query(Long.class).list();

		for (String sort : List.of("last_seen", "first_seen", "events_received_all_time")) {
			List<JsonNode> pages = pages("list_issues", Map.of("sort", sort, "limit", 3), "issues");

			assertThat(pages).as(sort).hasSize(3);
			assertThat(pages).allSatisfy(page -> assertThat(page.path("matched").asInt()).isEqualTo(7));
			assertThat(ids(pages, "issues")).as(sort).containsExactlyElementsOf(expected);
			assertThat(pages.stream().flatMap(page -> page.path("issues").valueStream())
				.map(issue -> issue.path("status").asString())).containsExactly("unresolved", "resolved",
						"unresolved", "resolved", "unresolved", "resolved", "unresolved");
		}
	}

	@Test
	void eachIssueSortMergesTheTwoStatusesBeforeCuttingThePage() {
		issues(3, "Crash");
		jdbc.sql("""
				UPDATE issue SET status = 'resolved', first_seen = first_seen - interval '10 seconds',
				    last_seen = last_seen + interval '10 seconds' WHERE title = 'Crash 1'
				""").update();
		jdbc.sql("UPDATE issue SET first_seen = first_seen - interval '20 seconds', event_count = 9 WHERE title = 'Crash 2'")
			.update();
		jdbc.sql("UPDATE issue SET status = 'resolved', last_seen = last_seen + interval '1 second', event_count = 3 "
				+ "WHERE title = 'Crash 3'").update();

		Map.of("first_seen", List.of("Crash 3", "Crash 1", "Crash 2"),
				"last_seen", List.of("Crash 1", "Crash 3", "Crash 2"),
				"events_received_all_time", List.of("Crash 2", "Crash 3", "Crash 1")).forEach((sort, expected) -> {
					List<JsonNode> pages = pages("list_issues", Map.of("sort", sort, "limit", 1), "issues");
					assertThat(pages.stream().map(page -> page.path("issues").get(0).path("title").asString()))
						.as(sort).containsExactlyElementsOf(expected);
				});
	}

	@Test
	void issueCursorsKeepBothStatusesUnlessTheFirstPageSelectedOne() {
		issues(3, "Crash");
		jdbc.sql("UPDATE issue SET status = 'resolved' WHERE title = 'Crash 2'").update();
		String cursor = cursor(call("list_issues", Map.of("limit", 1)));

		assertThat(call("list_issues", Map.of("cursor", cursor, "status", "both")).path("issues")).hasSize(2);
		assertThat(error("list_issues", Map.of("cursor", cursor, "status", "unresolved"))).isEqualTo(ANOTHER_QUERY);
		assertThat(call("list_issues", Map.of("status", "unresolved")).path("matched").asInt()).isEqualTo(2);
		assertThat(call("list_issues", Map.of("status", "resolved")).path("matched").asInt()).isEqualTo(1);
	}

	@Test
	void aListCountsExactlyUpToTenThousandAndSaysAtLeastBeyondThat() {
		issues(10_000, "Crash");
		JsonNode exact = call("list_issues", Map.of("limit", 1));
		assertThat(exact.path("matched").asInt()).isEqualTo(10_000);
		assertThat(exact.has("matched_at_least")).isFalse();

		issues(1, "One more");
		jdbc.sql("UPDATE issue SET status = 'resolved' WHERE title = 'One more 1'").update();
		JsonNode more = call("list_issues", Map.of("limit", 1));
		assertThat(more.path("matched_at_least").asInt()).isEqualTo(10_000);
		assertThat(more.has("matched")).isFalse();
		assertThat(more.path("returned").asInt()).isEqualTo(1);

		assertThat(call("list_issues", Map.of("title_contains", "One more")).path("matched").asInt()).isEqualTo(1);
	}

	@Test
	void anEventForAnUnreadIssueIsReportedOnTheLaterPagesThatMayMissItHoweverLateItArrives() throws InterruptedException {
		for (String fault : List.of("one", "two", "three", "four")) {
			ingest(fault, at);
		}
		JsonNode first = call("list_issues", Map.of("limit", 2));
		assertThat(caveats(first)).isEmpty();
		JsonNode undisturbed = call("list_issues", Map.of("limit", 2, "cursor", cursor(first)));
		assertThat(caveats(undisturbed)).isEmpty();

		JsonNode unread = undisturbed.path("issues").get(0);
		ingest(unread.path("title").asString().replace("Boom: ", ""), at.plusSeconds(60));

		jdbc.sql("UPDATE issue SET status = 'resolved' WHERE id = ?").param(unread.path("id").asLong()).update();
		JsonNode second = call("list_issues", Map.of("limit", 2, "cursor", cursor(first)));
		assertThat(second.path("issues").valueStream().map(issue -> issue.path("id").asLong()))
			.doesNotContain(unread.path("id").asLong());
		assertThat(caveats(second)).containsExactly("1 matching Issues received Events after the first page was read and "
				+ "may be missing from these pages; omit cursor to read from the start.");
		assertThat(caveats(call("list_issues", Map.of("limit", 2)))).isEmpty();

		JsonNode others = call("list_issues", Map.of("limit", 1, "environments", "production"));
		ingest("five", at.plusSeconds(120));
		assertThat(caveats(call("list_issues", Map.of("limit", 1, "environments", "production", "cursor", cursor(others)))))
			.singleElement()
			.satisfies(caveat -> assertThat(caveat).startsWith("1 matching Issues received Events"));
		assertThat(caveats(call("list_issues", Map.of("limit", 1, "title_contains", "nothing")))).singleElement()
			.satisfies(caveat -> assertThat(caveat).contains("No Issue matched"));
	}

	@Test
	void theWindowStaysWhereTheFirstPagePutIt() {
		issues(3, "Crash");
		logs(3, "a line");

		for (String tool : List.of("list_issues", "list_log_records")) {
			JsonNode first = call(tool, Map.of("limit", 1, "from", "PT2H"));
			JsonNode second = call(tool, Map.of("limit", 1, "from", "PT2H", "cursor", cursor(first)));

			assertThat(second.path("window")).as(tool).isEqualTo(first.path("window"));
			assertThat(windowLength(second)).as(tool).isEqualTo(Duration.ofHours(2));
		}
	}

	@Test
	void aCursorFromAnotherSortFilterOrToolIsRefused() {
		issues(3, "Crash");
		logs(3, "a line");
		String cursor = cursor(call("list_issues", Map.of("limit", 1)));

		assertThat(error("list_issues", Map.of("sort", "first_seen", "cursor", cursor))).isEqualTo(ANOTHER_QUERY);
		assertThat(error("list_issues", Map.of("project_slugs", "shop", "cursor", cursor))).isEqualTo(ANOTHER_QUERY);
		assertThat(error("list_log_records", Map.of("cursor", cursor)))
			.isEqualTo("cursor is not a next_cursor from list_log_records; omit it for the first page.");
	}

	@Test
	void issuesWithLongTitlesEndEachPageEarlyAndStillPageToTheEnd() {
		issues(12, "é".repeat(1_500));

		List<JsonNode> pages = pages("list_issues", Map.of("limit", 50), "issues");

		assertThat(pages).hasSizeGreaterThan(1);
		assertThat(ids(pages, "issues")).hasSize(12).doesNotHaveDuplicates();
		assertThat(pages.getFirst().toString()).doesNotContain("chars");
	}

	@Test
	void anIssueTooLongForAPageOfItsOwnIsCutAndPointsOn() {
		issues(3, "t".repeat(30_000));

		List<JsonNode> pages = pages("list_issues", Map.of("limit", 50), "issues");

		assertThat(pages).hasSize(3).allSatisfy(page -> assertThat(page.path("issues").get(0).path("title").asString())
			.matches("t{10000,}( \\d)?…\\[\\+\\d+ chars]"));
		assertThat(ids(pages, "issues")).hasSize(3).doesNotHaveDuplicates();
	}

	@Test
	void logRecordsPageToTheEndWithinTheBudgetWithoutRepeats() {
		logs(60, "line ".repeat(100));

		List<JsonNode> pages = pages("list_log_records", Map.of("limit", 100), "log_records");

		assertThat(pages).hasSizeGreaterThan(1).allSatisfy(page -> {
			assertThat(page.path("matched").asInt()).isEqualTo(60);
			assertThat(page.path("same_on_this_page").path("project_slug").asString()).isEqualTo("shop");
		});
		assertThat(pages.stream()
			.flatMap(page -> page.path("log_records").valueStream())
			.map(record -> record.path("timestamp").asString())
			.toList()).hasSize(60).doesNotHaveDuplicates();
	}

	@Test
	void sharedLogFieldsDescribeOnlyTheReturnedPage() {
		logs(3, "Redis");
		jdbc.sql("UPDATE log_record SET project_id = ? WHERE body = 'Redis' AND timestamp < ?")
			.param(project("worker"))
			.param(Timestamp.from(at.minusSeconds(1)))
			.update();

		List<JsonNode> pages = pages("list_log_records", Map.of("limit", 2), "log_records");

		assertThat(pages).hasSize(2);
		assertThat(pages.getFirst().path("matched").asInt()).isEqualTo(3);
		assertThat(pages.getFirst().path("same_on_this_page").path("project_slug").asString()).isEqualTo("shop");
		assertThat(pages.getLast().has("same_on_this_page")).isFalse();
		assertThat(pages.getLast().path("log_records").get(0).path("project_slug").asString()).isEqualTo("worker");
		assertThat(call("list_log_records", Map.of("body_contains", "unseen")).path("returned").asInt(-1)).isZero();
	}

	@Test
	void aLogBodyPastItsCapEndsSayingHowMuchIsGone() {
		logs(1, "x".repeat(2_000));
		assertThat(call("list_log_records", Map.of()).path("log_records").get(0).path("body").asString())
			.isEqualTo("x".repeat(2_000));

		jdbc.sql("UPDATE log_record SET body = repeat('y', 2001)").update();
		assertThat(call("list_log_records", Map.of()).path("log_records").get(0).path("body").asString())
			.isEqualTo("y".repeat(2_000) + "…[+1 chars, not retrievable]");
	}

	@Test
	void aLogRecordWithEnormousAttributesIsCutToFitItsPage() {
		logs(2, "x".repeat(5_000));
		jdbc.sql("""
				UPDATE log_record SET attributes = (SELECT jsonb_object_agg('key' || g, repeat('v', 4000))
				                                    FROM generate_series(1, 20) g)
				""").update();

		List<JsonNode> pages = pages("list_log_records", Map.of(), "log_records");

		assertThat(pages).hasSize(2).allSatisfy(page -> {
			JsonNode record = page.path("log_records").get(0);
			assertThat(record.path("attributes").size()).isEqualTo(20);
			assertThat(record.path("attributes").path("key1").asString()).matches("v+…\\[\\+\\d+ chars, not retrievable]");
			assertThat(Instant.parse(record.path("timestamp").asString())).isBefore(Instant.now());
		});
	}

	@Test
	void aLogCursorKeepsTheTraceWindowEvenWhenTheUsualDefaultIsSpelledOut() {
		log(at, "info", "latest", TRACE_ID);
		log(at.minusSeconds(1), "info", "earlier", TRACE_ID);
		Map<String, Object> trace = Map.of("trace_id", TRACE_ID, "limit", 1);
		Map<String, Object> fortnight = with(trace, "from", "P14D");
		String retained = cursor(call("list_log_records", trace));
		String recent = cursor(call("list_log_records", fortnight));

		assertThat(error("list_log_records", with(fortnight, "cursor", retained))).isEqualTo(ANOTHER_QUERY);
		assertThat(error("list_log_records", with(trace, "cursor", recent))).isEqualTo(ANOTHER_QUERY);
		assertThat(call("list_log_records", with(trace, "cursor", retained)).path("log_records")).hasSize(1);
		String unfiltered = cursor(call("list_log_records", Map.of("limit", 1)));
		assertThat(call("list_log_records", Map.of("from", "P14D", "cursor", unfiltered)).path("log_records")).hasSize(1);
	}

	@Test
	void aTraceIdWithoutAStartReadsEveryLogRecordStillKept() {
		Instant old = at.minus(Duration.ofDays(60));
		partitions.ensurePartitions(PartitionManager.LOG_RECORD, List.of(old));
		log(old, "info", "long ago", TRACE_ID);
		log(at, "info", "just now", TRACE_ID);

		JsonNode whole = call("list_log_records", Map.of("trace_id", TRACE_ID));
		assertThat(whole.path("matched").asInt()).isEqualTo(2);
		assertThat(Instant.parse(whole.path("window").path("from").asString())).isBeforeOrEqualTo(old);
		jdbc.sql("UPDATE log_record SET attributes = '{\"order.id\": 7}'").update();
		JsonNode values = call("list_log_attribute_values", Map.of("trace_id", TRACE_ID, "key", "order.id"));
		assertThat(values.path("sampled_records").asInt()).isEqualTo(2);
		assertThat(values.path("window").path("from")).isEqualTo(whole.path("window").path("from"));

		assertThat(call("list_log_records", Map.of("trace_id", TRACE_ID, "from", "P14D")).path("matched").asInt())
			.isEqualTo(1);
		assertThat(call("list_log_records", Map.of()).path("matched").asInt()).isEqualTo(1);
		assertThat(call("list_log_records", Map.of("trace_id", TRACE_ID, "to", "1980-01-01T00:00:00Z")).path("matched")
			.asInt()).isZero();
	}

	@Test
	void anEmptyAnswerUnderALevelFilterNamesTheLevelsThereAre() {
		log(at, "warn", "slow", null);
		log(at, "info", "started", null);
		log(at.minus(Duration.ofDays(3)), "fatal", "outside the window", null);

		JsonNode result = call("list_log_records", Map.of("levels", "warning", "from", "PT12H"));
		assertThat(result.path("log_records")).isEmpty();
		assertThat(caveats(result)).singleElement()
			.satisfies(caveat -> assertThat(caveat).contains("No Log Record matched", "info, warn")
				.doesNotContain("fatal"));

		assertThat(caveats(call("list_log_records", Map.of("levels", "warning", "body_contains", "nowhere"))))
			.singleElement()
			.satisfies(caveat -> assertThat(caveat).contains("No Log Record matched").doesNotContain("info"));
		assertThat(caveats(call("list_log_records", Map.of("body_contains", "nowhere")))).singleElement()
			.satisfies(caveat -> assertThat(caveat).contains("No Log Record matched").doesNotContain("level"));
	}

	@Test
	void anAnswerThatCutAndLeftOutNothingHasNoCaveats() {
		issues(1, "Crash");
		logs(1, "a line");
		group(shop, "GET /orders", "http.server", 5, 100);
		long monitor = monitor("https://shop.example.invalid");
		incidents(monitor, 1, "HTTP 503");

		for (String tool : List.of("list_issues", "list_log_records", "performance_overview", "list_uptime_monitors",
				"list_uptime_incidents")) {
			assertThat(caveats(call(tool, Map.of()))).as(tool).isEmpty();
		}
		assertThat(caveats(call("list_transactions", Map.of("project_slug", "shop", "name", "GET /orders")))).isEmpty();
	}

	@Test
	void theLevelsComeFromTheNewestRecordsAndSayWhenThatIsNotAllOfThem() {
		jdbc.sql("""
				INSERT INTO log_record (id, project_id, environment, "timestamp", level, body)
				SELECT gen_random_uuid(), ?, 'production', ?, 'info', 'x' FROM generate_series(1, 9999) g
				""").param(shop).param(Timestamp.from(at)).update();
		assertThat(caveats(call("list_log_records", Map.of("levels", "warning")))).singleElement()
			.satisfies(caveat -> assertThat(caveat).endsWith("The other filters match Log Records at these levels, most "
					+ "common first: info."));

		log(at.minusSeconds(60), "info", "the last of the sample", null);
		log(at.minusSeconds(61), "warn", "older than the sample", null);
		assertThat(caveats(call("list_log_records", Map.of("levels", "warning")))).singleElement()
			.satisfies(caveat -> assertThat(caveat).endsWith("The newest 10000 Log Records the other filters match are at "
					+ "these levels, most common first: info. An older one may be at another level."));
	}

	@Test
	void aProjectWithThousandsOfEnvironmentsStillFits() {
		jdbc.sql("INSERT INTO environment (project_id, name) SELECT ?, 'pr-' || g FROM generate_series(10000, 12999) g")
			.param(shop)
			.update();

		JsonNode result = call("list_projects", Map.of());

		int listed = result.path("projects").get(0).path("environments").size();
		assertThat(listed).isBetween(1_000, 2_999);
		assertThat(caveats(result)).singleElement()
			.satisfies(caveat -> assertThat(caveat).contains("environments lists only the first " + listed));
	}

	@Test
	void anIncidentIsSaidToReachOutsideTheWindowOnlyWhenItDoes() {
		long monitor = monitor("https://shop.example.invalid");
		failedChecks(monitor, 5, "HTTP 503");
		incidents(monitor, 1, "HTTP 503");
		long incident = jdbc.sql("UPDATE uptime_check SET incident_id = (SELECT max(id) FROM uptime_incident) "
				+ "RETURNING incident_id").query(Long.class).list().getFirst();

		assertThat(caveats(call("list_failed_uptime_checks", Map.of("monitor_id", monitor, "incident_id", incident))))
			.isEmpty();
		assertThat(caveats(call("list_failed_uptime_checks", Map.of("monitor_id", monitor, "incident_id", incident, "from",
				at.minusSeconds(3).toString()))))
			.containsExactly("This Incident has 5 failed Uptime Checks, and 3 of them are in the window.");
	}

	@Test
	void transactionGroupsPageToTheEndInEveryOrderWithoutRepeats() {
		long billing = project("billing");
		for (String op : new String[] { "http.server", "(none)", "a|b", null }) {
			group(shop, "GET /same", op, 5, 100);
			group(billing, "GET /same", op, 5, 100);
		}
		group(shop, "GET /slower", "http.server", 6, 900);
		group(shop, "GET /rare", "http.server", 4, 900);

		for (String sort : List.of("total_ms", "p95_ms", "p50_ms", "transactions_received")) {
			List<JsonNode> pages = pages("performance_overview", Map.of("sort", sort, "limit", 2), "transaction_groups");

			assertThat(pages).as(sort).hasSize(5).allSatisfy(page -> {
				assertThat(page.path("matched").asInt()).isEqualTo(9);
				assertThat(page.path("groups_below_5_transactions").asInt()).isEqualTo(1);
			});
			List<String> groups = pages.stream()
				.flatMap(page -> page.path("transaction_groups").valueStream())
				.map(group -> group.path("project_slug") + " " + group.path("name") + " " + group.path("op"))
				.toList();
			assertThat(groups).as(sort).hasSize(9).doesNotHaveDuplicates();
			assertThat(groups.getFirst()).as(sort).contains("GET /slower");
			for (int i = 0; i < pages.size() - 1; i++) {
				assertThat(pages.get(i).path("next_group_keys")).as(sort)
					.containsExactlyElementsOf(pages.subList(i + 1, pages.size()).stream()
						.flatMap(page -> page.path("transaction_groups").valueStream())
						.map(ToolPagingIntegrationTest::groupKey).toList());
			}
		}
		assertThat(error("performance_overview", Map.of("sort", "p95_ms", "cursor",
				cursor(call("performance_overview", Map.of("limit", 1))))))
			.isEqualTo(ANOTHER_QUERY);
	}

	@Test
	void transactionGroupsPageWithoutGapsOrRepeatsInWhateverOrderTheirDurationsAreRead() {
		List<String> expected = IntStream.range(0, 40).mapToObj("route %02d"::formatted).toList();
		for (String name : expected) {
			for (double durationMillis : new double[] { 0.1, 0.2, 0.3, 0.7, 1234.567, 86_400_000.001 }) {
				group(shop, name, "http.server", 1, durationMillis);
			}
		}

		List<JsonNode> groups = new ArrayList<>();
		Map<String, Object> next = new HashMap<>(Map.of("limit", 3));
		do {
			storeTransactionsInAnotherOrder();
			JsonNode page = call("performance_overview", next);
			page.path("transaction_groups").forEach(groups::add);
			next.put("cursor", page.path("next_cursor").asString(""));
			assertThat(groups).as("groups listed so far").hasSizeLessThanOrEqualTo(expected.size());
		}
		while (!next.get("cursor").equals(""));

		assertThat(groups).extracting(group -> group.path("name").asString()).containsExactlyElementsOf(expected);
		assertThat(groups).allSatisfy(group -> {
			assertThat(group.path("total_ms").asDouble()).isEqualTo(86_401_235.868);
			assertThat(group.path("avg_ms").asDouble()).isEqualTo(86_401_235.868 / 6);
		});
	}

	private void storeTransactionsInAnotherOrder() {
		jdbc.sql("WITH stored AS (DELETE FROM txn RETURNING *) INSERT INTO txn SELECT * FROM stored ORDER BY random()")
			.update();
	}

	@Test
	void aCursorWhoseTotalEndsInOtherDigitsStillLeadsToTheNextGroup() {
		for (int i = 0; i < 3; i++) {
			group(shop, "route " + i, "http.server", 5, 300 - i);
		}
		String cursor = cursor(call("performance_overview", Map.of("limit", 1)));

		for (double total : new double[] { Math.nextUp(1500.0), Math.nextDown(1500.0) }) {
			JsonNode next = call("performance_overview", Map.of("cursor", withTotal(cursor, total)));

			assertThat(next.path("transaction_groups")).extracting(group -> group.path("name").asString())
				.as("%s", total)
				.containsExactly("route 1", "route 2");
		}
	}

	private String withTotal(String cursor, double total) {
		try (InflaterInputStream inflated = new InflaterInputStream(
				new ByteArrayInputStream(Base64.getUrlDecoder().decode(cursor)))) {
			String[] parts = new String(inflated.readAllBytes(), StandardCharsets.UTF_8).split("\\|", 4);
			ObjectNode position = (ObjectNode) mapper.readTree(parts[3]);
			assertThat(position.path("sort_value").asDouble()).isEqualTo(1500);
			return new PageCursor(parts[0], parts[1], Instant.parse(parts[2]), null)
				.after(position.put("sort_value", total).toString());
		}
		catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}

	@Test
	void aRankingPreviewsTheNextKeysWithoutCountingThemOrSkippingThemOnTheNextPage() {
		for (int i = 1; i <= 27; i++) {
			group(shop, "route " + i, "http.server", 5, 100 - i);
		}

		for (int limit : List.of(15, 20)) {
			List<JsonNode> pages = pages("performance_overview", Map.of("limit", limit), "transaction_groups");
			assertThat(pages).hasSize(2);
			assertThat(pages.getFirst().path("returned").asInt()).isEqualTo(limit);
			assertThat(pages.getFirst().path("next_group_keys")).containsExactlyElementsOf(
					pages.getLast().path("transaction_groups").valueStream()
						.map(ToolPagingIntegrationTest::groupKey)
						.toList());
			assertThat(pages.getLast().has("next_group_keys")).isFalse();
		}
	}

	private static JsonNode groupKey(JsonNode group) {
		return ((ObjectNode) group).deepCopy().retain("project_slug", "name", "op");
	}

	@Test
	void aLargeRankingPreviewsOnlyTheLeadingKeysThatFit() {
		for (int i = 1; i <= 120; i++) {
			group(shop, "path " + i, "http.server", 5, 200 - i);
		}

		List<JsonNode> pages = pages("performance_overview", Map.of("limit", 20), "transaction_groups");
		assertThat(pages).hasSize(6);
		JsonNode keys = pages.getFirst().path("next_group_keys");
		assertThat(keys).hasSizeBetween(1, 19);
		List<JsonNode> next = pages.get(1).path("transaction_groups").valueStream()
			.map(ToolPagingIntegrationTest::groupKey).toList();
		assertThat(keys).containsExactlyElementsOf(next.subList(0, keys.size()));
		assertThat(mapper.writeValueAsBytes(Map.of("next_group_keys", keys)).length - 1).isLessThanOrEqualTo(1024);
		int commasBeforeTheNextKey = keys.size();
		assertThat(mapper.writeValueAsBytes(Map.of("next_group_keys", next.subList(0, keys.size() + 1))).length - 1)
			.as("the next key fits only if the commas are not counted")
			.isGreaterThan(1024)
			.isLessThanOrEqualTo(1024 + commasBeforeTheNextKey);
	}

	@Test
	void thePreviewFitsOneKiBIncludingItsFieldNameAndStopsAtTheFirstKeyThatDoesNotFit() {
		String prefix = "📦".repeat(220);
		int bytes = mapper.writeValueAsBytes(Map.of("next_group_keys",
				List.of(Map.of("project_slug", "shop", "name", prefix, "op", "http.server")))).length - 1;
		String exact = prefix + "x".repeat(1024 - bytes);
		group(shop, "first", "http.server", 5, 400);
		group(shop, exact, "http.server", 5, 300);
		group(shop, exact + "x", "http.server", 5, 200);
		group(shop, "last", "http.server", 5, 100);

		List<JsonNode> pages = pages("performance_overview", Map.of("limit", 1), "transaction_groups");
		assertThat(pages.getFirst().path("next_group_keys")).extracting(key -> key.path("name").asString())
			.containsExactly(exact);
		assertThat(pages.get(1).has("next_group_keys")).isFalse();
		assertThat(pages.get(2).path("next_group_keys")).extracting(key -> key.path("name").asString())
			.containsExactly("last");
	}

	@Test
	void aPreviewCannotDisplaceOrShortenFullRowsNearTheResponseCap() {
		String large = "a".repeat(19_000);
		group(shop, "first", "http.server", 5, 400);
		group(shop, large, "http.server", 5, 300);
		group(shop, "b".repeat(700), "http.server", 5, 200);

		List<JsonNode> pages = pages("performance_overview", Map.of("limit", 100), "transaction_groups");
		assertThat(pages.getFirst().path("transaction_groups")).extracting(group -> group.path("name").asString())
			.containsExactly("first", large);
		assertThat(pages.getFirst().has("next_group_keys")).isFalse();
		assertThat(pages.getLast().path("transaction_groups")).extracting(group -> group.path("name").asString())
			.containsExactly("b".repeat(700));
	}

	@Test
	void transactionGroupsWithEnormousNamesStillFitAndPageToTheEnd() {
		for (String name : List.of("a", "b", "c")) {
			group(shop, name.repeat(30_000), "http.server", 5, 100);
		}

		List<JsonNode> pages = pages("performance_overview", Map.of("limit", 100), "transaction_groups");

		assertThat(pages).hasSize(3).allSatisfy(page -> assertThat(
				page.path("transaction_groups").get(0).path("name").asString())
			.matches("(a+|b+|c+)…\\[\\+\\d+ chars, not retrievable]"));
		assertThat(pages.stream()
			.map(page -> page.path("transaction_groups").get(0).path("name").asString().substring(0, 1))).containsExactly(
					"a", "b", "c");
	}

	@Test
	void anEmptyRankingSaysWhetherGroupsWereTooSmallOrThereWereNone() {
		assertThat(caveats(call("performance_overview", Map.of()))).singleElement()
			.satisfies(caveat -> assertThat(caveat).contains("No Transaction was received"));

		group(shop, "GET /rare", "http.server", 4, 900);
		assertThat(caveats(call("performance_overview", Map.of()))).singleElement()
			.satisfies(caveat -> assertThat(caveat).contains("fewer than 5 Transactions"));
	}

	@Test
	void transactionsPageToTheEndInBothOrdersWithoutRepeatsWhereDurationsTie() {
		group(shop, "GET /orders", "http.server", 7, 100);

		for (String sort : List.of("duration_ms", "start_ts")) {
			List<JsonNode> pages = pages("list_transactions",
					Map.of("project_slug", "shop", "name", "GET /orders", "sort", sort, "limit", 3), "transactions");

			assertThat(pages).as(sort)
				.hasSize(3)
				.allSatisfy(page -> assertThat(page.path("matched").asInt()).isEqualTo(7));
			assertThat(pages.stream()
				.flatMap(page -> page.path("transactions").valueStream())
				.map(transaction -> transaction.path("trace_id").asString())
				.toList()).as(sort).hasSize(7).doesNotHaveDuplicates();
		}
	}

	@Test
	void theOnlyOpANameHasIsUsedWhenNoneIsGiven() {
		group(shop, "GET /orders", "http.server", 3, 100);
		group(shop, "nightly", null, 2, 100);
		jdbc.sql("""
				INSERT INTO txn (id, project_id, environment, trace_id, span_id, name, op, start_ts, end_ts, duration_ms)
				VALUES (gen_random_uuid(), ?, 'production', ?, 'a', 'GET /orders', 'older.op', ?, ?, 1)
				""")
			.param(shop)
			.param(TRACE_ID)
			.param(Timestamp.from(at.minus(Duration.ofHours(20))))
			.param(Timestamp.from(at.minus(Duration.ofHours(20))))
			.update();

		JsonNode orders = call("list_transactions", Map.of("project_slug", "shop", "name", "GET /orders", "from", "PT2H"));
		assertThat(orders.path("op").asString()).isEqualTo("http.server");
		assertThat(orders.path("matched").asInt()).isEqualTo(3);
		JsonNode nightly = call("list_transactions", Map.of("project_slug", "shop", "name", "nightly"));
		assertThat(nightly.path("op").asString()).isEqualTo("(none)");
		assertThat(nightly.path("matched").asInt()).isEqualTo(2);
	}

	@Test
	void aNameWithSeveralOpsIsRefusedWithThemAndNoneNamesTheGroupWithoutOne() {
		group(shop, "GET /orders", "http.server", 3, 100);
		group(shop, "GET /orders", "navigation", 2, 100);
		group(shop, "GET /orders", null, 1, 100);
		group(project("billing"), "GET /orders", "elsewhere", 1, 100);

		assertThat(error("list_transactions", Map.of("project_slug", "shop", "name", "GET /orders")))
			.isEqualTo("The Transaction Group name 'GET /orders' has several ops in this window: http.server, navigation, "
					+ "(none). Pass one as op.");
		for (Map.Entry<String, Integer> op : Map.of("http.server", 3, "navigation", 2, "(none)", 1).entrySet()) {
			JsonNode group = call("list_transactions",
					Map.of("project_slug", "shop", "name", "GET /orders", "op", op.getKey()));
			assertThat(group.path("matched").asInt()).as(op.getKey()).isEqualTo(op.getValue());
			assertThat(group.path("op").asString()).isEqualTo(op.getKey());
		}

		JsonNode unknown = call("list_transactions", Map.of("project_slug", "shop", "name", "GET /nothing"));
		assertThat(unknown.path("matched").asInt()).isZero();
		assertThat(unknown.has("op")).isFalse();
		assertThat(caveats(unknown)).singleElement()
			.satisfies(caveat -> assertThat(caveat).contains("No Transaction matched"));
	}

	@Test
	void incidentsPageToTheEndWithoutRepeatsWhereTheyOpenedTogether() {
		long monitor = monitor("https://shop.example.invalid");
		incidents(monitor, 5, "HTTP 503");

		List<JsonNode> pages = pages("list_uptime_incidents", Map.of("limit", 2), "incidents");

		assertThat(pages).hasSize(3).allSatisfy(page -> assertThat(page.path("matched").asInt()).isEqualTo(5));
		assertThat(ids(pages, "incidents")).hasSize(5).doesNotHaveDuplicates();
		assertThat(error("list_uptime_incidents", Map.of("monitor_id", monitor, "cursor", cursor(pages.getFirst()))))
			.isEqualTo(ANOTHER_QUERY);
	}

	@Test
	void incidentsWithEnormousErrorsStillFitAndPageToTheEnd() {
		incidents(monitor("https://shop.example.invalid"), 3, "e".repeat(30_000));

		List<JsonNode> pages = pages("list_uptime_incidents", Map.of(), "incidents");

		assertThat(pages).hasSize(3)
			.allSatisfy(page -> assertThat(page.path("incidents").get(0).path("last_error").asString())
				.matches("e+…\\[\\+\\d+ chars, not retrievable]"));
	}

	@Test
	void failedChecksPageWithinTheBudgetAndStateOnceWhatEveryCheckShares() {
		long monitor = monitor("https://shop.example.invalid");
		failedChecks(monitor, 30, "HTTP 503");

		List<JsonNode> pages = pages("list_failed_uptime_checks", Map.of("monitor_id", monitor, "limit", 50),
				"failed_checks");

		assertThat(pages).hasSizeGreaterThan(1).allSatisfy(page -> {
			assertThat(page.path("matched").asInt()).isEqualTo(30);
			assertThat(page.path("same_on_this_page")).isEqualTo(mapper.readTree("""
					{"requested_url": "https://shop.example.invalid", "final_url": "https://shop.example.invalid/down",
					 "error": "HTTP 503"}"""));
			assertThat(page.path("failed_checks").get(0).propertyNames()).doesNotContain("requested_url", "final_url",
					"error");
		});
		assertThat(pages.stream()
			.flatMap(page -> page.path("failed_checks").valueStream())
			.map(check -> check.path("checked_at").asString())
			.toList()).hasSize(30).doesNotHaveDuplicates();
	}

	@Test
	void failedChecksKeepTheFieldsTheyDoNotShare() {
		long monitor = monitor("https://shop.example.invalid");
		failedChecks(monitor, 2, "HTTP 503");
		jdbc.sql("UPDATE uptime_check SET error = 'HTTP 500' WHERE id = (SELECT min(id) FROM uptime_check)").update();

		JsonNode two = call("list_failed_uptime_checks", Map.of("monitor_id", monitor));
		assertThat(two.path("same_on_this_page").propertyNames()).containsExactly("requested_url", "final_url");
		assertThat(two.path("failed_checks").valueStream().map(check -> check.path("error").asString()).toList())
			.containsExactlyInAnyOrder("HTTP 500", "HTTP 503");

		JsonNode one = call("list_failed_uptime_checks", Map.of("monitor_id", monitor, "limit", 1));
		assertThat(one.has("same_on_this_page")).isFalse();
		assertThat(one.path("failed_checks").get(0).path("requested_url").asString())
			.isEqualTo("https://shop.example.invalid");
	}

	@Test
	void monitorsListOnlyTheDaysWithFailedChecksAndCountThemAll() {
		long monitor = monitor("https://shop.example.invalid");
		for (int day = 0; day < 5; day++) {
			daily(monitor, day, 10, day == 1 || day == 3 ? 2 : 0);
		}

		JsonNode listed = call("list_uptime_monitors", Map.of("days", 7)).path("monitors").get(0);

		assertThat(listed.has("days")).isFalse();
		assertThat(listed.path("checks_received").asInt()).isEqualTo(50);
		assertThat(listed.path("checks_failed").asInt()).isEqualTo(4);
		assertThat(listed.path("successful_checks_pct").asDouble()).isEqualTo(92.0);
		assertThat(listed.path("days_with_failed_checks")).hasSize(2);
		assertThat(listed.path("days_with_failed_checks").get(0)).isEqualTo(mapper.readTree("""
				{"date": "%s", "checks_received": 10, "checks_failed": 2, "avg_latency_ms": 50}"""
			.formatted(LocalDate.now(ZoneOffset.UTC).minusDays(3))));
	}

	@Test
	void monitorsThatFailedEveryDayListTheirNewestDaysAndThenFewerMonitors() {
		for (int i = 0; i < 10; i++) {
			long monitor = monitor("https://" + i + ".example.invalid");
			for (int day = 0; day < 90; day++) {
				daily(monitor, day, 10, 1);
			}
		}

		JsonNode ninety = call("list_uptime_monitors", Map.of("days", 90));
		assertThat(ninety.path("monitors")).hasSize(10).allSatisfy(monitor -> {
			assertThat(monitor.path("checks_failed").asInt()).isEqualTo(90);
			JsonNode days = monitor.path("days_with_failed_checks");
			assertThat(days.size()).isBetween(5, 89);
			assertThat(days.get(days.size() - 1).path("date").asString())
				.isEqualTo(LocalDate.now(ZoneOffset.UTC).toString());
		});
		int days = ninety.path("monitors").get(0).path("days_with_failed_checks").size();
		assertThat(caveats(ninety)).singleElement()
			.satisfies(caveat -> assertThat(caveat).contains("only the " + days + " newest"));

		jdbc.sql("INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, next_check_at) "
				+ "SELECT ?, 'production', 'https://many.invalid/' || g, 60, now() + interval '1 day' FROM generate_series(1, 150) g")
			.param(shop)
			.update();
		JsonNode many = call("list_uptime_monitors", Map.of("days", 90));
		assertThat(many.path("monitors").size()).isBetween(20, 159);
		assertThat(caveats(many)).anySatisfy(caveat -> assertThat(caveat)
			.contains("Only " + many.path("monitors").size() + " of 160 Uptime Monitors").contains("project_slugs"));
	}

	@Test
	void manyProjectsAreListedWithFewerReleasesBeforeAnyIsLeftOut() {
		jdbc.sql("INSERT INTO project (slug, name) SELECT 'p-' || g, 'P ' || g FROM generate_series(1, 60) g").update();
		jdbc.sql("INSERT INTO release (project_id, version) SELECT p.id, p.slug || '@1.0.' || repeat('0', 40) || g "
				+ "FROM project p, generate_series(1, 11) g").update();

		JsonNode sixty = call("list_projects", Map.of());
		assertThat(sixty.path("projects")).hasSize(61)
			.allSatisfy(project -> assertThat(project.path("recent_releases").size()).isBetween(1, 9));
		int releases = sixty.path("projects").get(0).path("recent_releases").size();
		assertThat(caveats(sixty))
			.anySatisfy(caveat -> assertThat(caveat).contains("only the " + releases + " most recently created"));

		jdbc.sql("INSERT INTO project (slug, name) SELECT 'q-' || g, 'Q ' || g FROM generate_series(1, 500) g").update();
		JsonNode many = call("list_projects", Map.of());
		assertThat(many.path("projects").size()).isBetween(100, 560);
		assertThat(caveats(many)).anySatisfy(caveat -> assertThat(caveat)
			.contains("Only " + many.path("projects").size() + " of 561 Projects"));
	}

	@Test
	void aPayloadOverTheBudgetReturnsTheKeysThatFitAndSizesTheRest() {
		UUID event = event("{\"tags\": {\"handled\": \"no\"}, \"request\": {\"body\": \"" + "r".repeat(25_000)
				+ "\"}, \"extra\": [\"" + "e".repeat(15_000) + "\"], \"modules\": \"" + "m".repeat(12_000) + "\"}");

		JsonNode whole = call("get_event_payload", Map.of("event_id", event.toString()));
		assertThat(whole.path("data").propertyNames()).containsExactlyInAnyOrder("tags", "modules");
		assertThat(whole.path("omitted_keys")).isEqualTo(mapper.readTree("""
				{"extra": 15004, "request": 25011}"""));
		assertThat(caveats(whole)).singleElement().satisfies(caveat -> assertThat(caveat).contains("omitted_keys", "keys"));

		JsonNode extra = call("get_event_payload", Map.of("event_id", event.toString(), "keys", "extra"));
		assertThat(extra.path("data").propertyNames()).containsExactly("extra");
		assertThat(extra.path("data").path("extra").get(0).asString()).isEqualTo("e".repeat(15_000));
		assertThat(extra.has("omitted_keys")).isFalse();

		JsonNode request = call("get_event_payload", Map.of("event_id", event.toString(), "keys", List.of("request")));
		assertThat(request.path("data").path("request").path("body").asString())
			.matches("r{15000,}…\\[\\+\\d+ chars, not retrievable]");

		assertThat(error("get_event_payload", Map.of("event_id", event.toString(), "keys", List.of("tags", "nope"))))
			.isEqualTo("The payload has no key 'nope'. Its keys: tags, extra, modules, request.");
	}

	@Test
	void aKeyOfManySmallValuesIsCutAsTextRatherThanShredded() {
		UUID event = event("{\"exception\": ["
				+ IntStream.range(0, 2_000).mapToObj(i -> "{\"function\": \"frame" + i + "\"}").collect(Collectors.joining(","))
				+ "]}");

		JsonNode cut = call("get_event_payload", Map.of("event_id", event.toString()));

		assertThat(cut.path("data").path("exception").asString()).startsWith("[{\"function\":\"frame0\"},")
			.contains("frame400")
			.matches("(?s).*…\\[\\+\\d+ chars, not retrievable]");
	}

	@Test
	void aPayloadOfNothingButHugeKeysNamesThemAll() {
		UUID event = event("{\"a\": \"" + "a".repeat(30_000) + "\", \"b\": \"" + "b".repeat(30_000) + "\"}");

		JsonNode result = call("get_event_payload", Map.of("event_id", event.toString()));

		assertThat(result.path("data").isObject()).isTrue();
		assertThat(result.path("data")).isEmpty();
		assertThat(result.path("omitted_keys").propertyNames()).containsExactly("a", "b");
	}

	@Test
	void aPayloadOfThousandsOfKeysStillFits() {
		jdbc.sql("INSERT INTO project (slug, name) VALUES ('keys', 'Keys')").update();
		UUID event = event(IntStream.range(0, 3_000).mapToObj(i -> "\"key" + i + "\": \"" + "v".repeat(50) + "\"")
			.collect(Collectors.joining(",", "{", "}")));

		JsonNode result = call("get_event_payload", Map.of("event_id", event.toString()));

		assertThat(result.path("data").size()).isGreaterThan(50);
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("of 3000 keys"));
	}

	@Test
	void aTracePagesItsSpansWithoutRepeatsEvenWhereASpanIdRepeats() {
		transaction(TRACE_ID, "GET /orders");
		spans(TRACE_ID, 450, "SELECT 1");
		errorEvent(TRACE_ID, "boom");

		List<JsonNode> pages = pages("get_trace", Map.of("trace_id", TRACE_ID), "spans");

		assertThat(pages).hasSizeGreaterThan(2).allSatisfy(page -> {
			assertThat(page.path("spans_received").asInt()).isEqualTo(450);
			assertThat(page.path("spans").size()).isLessThanOrEqualTo(200);
			assertThat(page.has("log_records")).isFalse();
		});
		assertThat(pages.stream()
			.flatMap(page -> page.path("spans").valueStream())
			.map(span -> span.path("description").asString())
			.toList()).hasSize(450).doesNotHaveDuplicates();
		assertThat(pages.getFirst().path("transactions")).hasSize(1);
		assertThat(pages.getFirst().path("error_events")).hasSize(1);
		assertThat(pages.get(1).has("transactions")).isFalse();
		assertThat(pages.get(1).has("error_events")).isFalse();
		assertThat(caveats(pages.get(1))).anySatisfy(caveat -> assertThat(caveat).contains("first page"));
		assertThat(error("get_trace", Map.of("trace_id", "cd".repeat(16), "cursor", cursor(pages.getFirst()))))
			.isEqualTo(ANOTHER_QUERY);
	}

	@Test
	void aTraceWithMoreOfEverythingThanFitsStillReturnsSomeOfEach() {
		for (int i = 0; i < 120; i++) {
			transaction(TRACE_ID, "GET /orders/" + i);
			errorEvent(TRACE_ID, "boom " + "m".repeat(300));
		}
		spans(TRACE_ID, 300, "SELECT " + "s".repeat(200));

		JsonNode first = call("get_trace", Map.of("trace_id", TRACE_ID));

		assertThat(first.path("transactions_received").asInt()).isEqualTo(120);
		assertThat(first.path("error_events_received").asInt()).isEqualTo(120);
		assertThat(first.path("transactions").size()).isBetween(5, 99);
		assertThat(first.path("error_events").size()).isBetween(2, 49);
		assertThat(first.path("spans").size()).isGreaterThanOrEqualTo(10);
		assertThat(caveats(first))
			.anySatisfy(caveat -> assertThat(caveat)
				.contains("120 Transactions and only the earliest " + first.path("transactions").size()))
			.anySatisfy(caveat -> assertThat(caveat)
				.contains("120 error Events and only the earliest " + first.path("error_events").size()));
		assertThat(pages("get_trace", Map.of("trace_id", TRACE_ID), "spans").stream()
			.mapToInt(page -> page.path("spans").size())
			.sum()).isEqualTo(300);
	}

	@Test
	void aTraceOnlyLogRecordsCarryIsAnsweredWithTheirCount() {
		log(at, "info", "a line", TRACE_ID);
		log(at, "info", "another", TRACE_ID);

		JsonNode trace = call("get_trace", Map.of("trace_id", TRACE_ID));

		assertThat(trace.path("log_records_received").asInt()).isEqualTo(2);
		assertThat(trace.path("transactions_received").asInt()).isZero();
		assertThat(trace.path("spans")).isEmpty();
		assertThat(trace.has("log_records")).isFalse();
		assertThat(caveats(trace))
			.containsExactly("No Transaction has arrived for this Trace, so it has no root and no duration.");
	}

	@Test
	void anIssueWhoseEventIsFullOfLongTextKeepsTheRowsNearestTheFailure() {
		UUID event = event("""
				{"exception": {"values": [{"type": "Boom", "value": "%s", "stacktrace": {"frames": [%s]}}]},
				 "breadcrumbs": [%s]}""".formatted("v".repeat(30_000),
				IntStream.range(0, 60)
					.mapToObj(i -> "{\"function\": \"frame" + i + "\", \"context_line\": \"" + "c".repeat(900) + "\"}")
					.collect(Collectors.joining(",")),
				IntStream.range(0, 30)
					.mapToObj(i -> "{\"message\": \"crumb" + i + " " + "b".repeat(900) + "\"}")
					.collect(Collectors.joining(","))));
		for (int i = 0; i < 30; i++) {
			log(at.minusSeconds(i), "info", "line" + i + " " + "l".repeat(3_000), null);
		}
		long issue = jdbc.sql("SELECT issue_id FROM event WHERE id = ?").param(event).query(Long.class).single();

		JsonNode result = call("get_issue", Map.of("issue_id", issue));

		JsonNode frames = result.path("exception").path("frames");
		assertThat(frames.size()).isBetween(5, 39);
		assertThat(frames.get(0).path("function").asString()).isEqualTo("frame59");
		assertThat(frames.get(0).path("context_line").asString()).matches("c{400,}…\\[\\+\\d+ chars]");
		JsonNode crumbs = result.path("breadcrumbs");
		assertThat(crumbs.size()).isBetween(2, 19);
		assertThat(crumbs.get(crumbs.size() - 1).path("message").asString()).startsWith("crumb29 ");
		JsonNode lines = result.path("log_records");
		assertThat(lines.size()).isBetween(2, 24);
		assertThat(lines.get(lines.size() - 1).path("body").asString()).startsWith("line0 ");
		assertThat(caveats(result))
			.anySatisfy(caveat -> assertThat(caveat).contains("Only the " + frames.size() + " frames nearest", "of 60"))
			.anySatisfy(caveat -> assertThat(caveat).contains("Only the " + crumbs.size() + " breadcrumbs", "of 30"))
			.anySatisfy(caveat -> assertThat(caveat).contains("Only the " + lines.size() + " Log Records closest"));
	}

	@Test
	void occurrenceCountsKeepQuietBucketsOnBothSidesOfAnEvent() {
		UUID event = event("{}");
		long issue = jdbc.sql("SELECT issue_id FROM event WHERE id = ?").param(event).query(Long.class).single();
		Instant start = at.truncatedTo(ChronoUnit.MINUTES).minusSeconds(60);

		JsonNode frequency = call("get_issue", Map.of("issue_id", issue, "from", start.toString(),
				"to", start.plusSeconds(180).toString())).path("event_frequency");

		assertThat(frequency.path("bucket_seconds").asLong()).isEqualTo(60);
		assertThat(frequency.path("buckets").valueStream().map(bucket -> bucket.path("events_stored").asInt(-1)))
			.containsExactly(0, 1, 0);
		assertThat(frequency.path("buckets").valueStream().map(bucket -> Instant.parse(bucket.path("start").asString())))
			.containsExactly(start, start.plusSeconds(60), start.plusSeconds(120));
	}

	@Test
	void onlyEventsForIssuesTheListMatchesAreReportedBetweenItsPages() throws InterruptedException {
		for (String fault : List.of("one", "two", "other")) {
			ingest(fault, at);
		}
		Map<String, Object> filtered = Map.of("title_contains", "o", "limit", 1);
		JsonNode first = call("list_issues", Map.of("title_contains", "Boom: o", "limit", 1));
		assertThat(first.path("matched").asInt()).isEqualTo(2);

		ingest("two", at.plusSeconds(60));
		assertThat(caveats(call("list_issues",
				Map.of("title_contains", "Boom: o", "limit", 1, "cursor", cursor(first))))).isEmpty();

		JsonNode untilNow = call("list_issues", filtered);
		JsonNode untilThen = call("list_issues", with(filtered, "to", at.plusSeconds(90).toString()));
		ingest("overdue", Instant.now());
		assertThat(caveats(call("list_issues", with(filtered, "cursor", cursor(untilNow))))).singleElement()
			.satisfies(caveat -> assertThat(caveat).startsWith("1 matching Issues received Events"));
		assertThat(caveats(call("list_issues",
				with(with(filtered, "to", at.plusSeconds(90).toString()), "cursor", cursor(untilThen))))).isEmpty();
	}

	@Test
	void anEmptyIssueListSaysHowManyIssuesOfAnotherStatusTheOtherFiltersMatch() {
		issues(3, "Crash");
		issues(1, "Unrelated");
		jdbc.sql("UPDATE issue SET status = 'resolved' WHERE title LIKE '%Crash%'").update();
		assertThat(caveats(call("list_issues", Map.of("title_contains", "Crash", "status", "unresolved")))).hasSize(2)
			.last()
			.isEqualTo("Issues of another status match the other filters: 3 resolved. Pass that status to list them.");

		jdbc.sql("UPDATE issue SET status = 'muted' WHERE id = (SELECT min(id) FROM issue WHERE title LIKE '%Crash%')").update();
		assertThat(caveats(call("list_issues", Map.of("title_contains", "Crash", "status", "unresolved")))).last()
			.isEqualTo("Issues of another status match the other filters: 2 resolved, 1 muted (all time). Pass that status to list them.");
		assertThat(caveats(call("list_issues", Map.of("title_contains", "Unrelated", "status", "muted",
				"from", "2026-01-01T00:00:00Z", "to", "9999-01-01T00:00:00Z")))).last()
			.isEqualTo("Issues of another status match the other filters between 2026-01-01T00:00:00Z and "
					+ "9999-01-01T00:00:00Z: 1 unresolved. Pass that status to list them.");

		assertThat(caveats(call("list_issues", Map.of("title_contains", "nothing")))).singleElement()
			.satisfies(caveat -> assertThat(caveat).startsWith("No Issue matched."));
		assertThat(caveats(call("list_issues", Map.of("title_contains", "Crash", "status", "resolved")))).isEmpty();

		issues(10_001, "Flood");
		jdbc.sql("UPDATE issue SET status = 'resolved' WHERE title LIKE '%Flood%'").update();
		assertThat(caveats(call("list_issues", Map.of("title_contains", "Flood", "status", "unresolved")))).last()
			.isEqualTo("Issues of another status match the other filters: over 10000 resolved. Pass that status to list them.");
	}

	@Test
	void aLaterPageLeftEmptyByIssuesThatMovedDoesNotSayNothingMatched() {
		for (String status : List.of("both", "muted")) {
			jdbc.sql("DELETE FROM issue").update();
			issues(2, "Crash");
			issues(1, "Resolved elsewhere");
			jdbc.sql("UPDATE issue SET status = ? WHERE title LIKE 'Crash%'")
				.param("muted".equals(status) ? "muted" : "unresolved").update();
			jdbc.sql("UPDATE issue SET last_seen = last_seen - interval '1 hour' WHERE title = 'Crash 1'").update();
			Map<String, Object> crashes = Map.of("title_contains", "Crash", "status", status, "limit", 1);
			String cursor = cursor(call("list_issues", crashes));
			jdbc.sql("UPDATE issue SET last_seen = last_seen + interval '90 minutes' WHERE title = 'Crash 1'").update();

			Map<String, Object> next = new HashMap<>(crashes);
			next.put("cursor", cursor);
			JsonNode second = call("list_issues", next);

			assertThat(second.path("issues")).as(status).isEmpty();
			assertThat(second.path("matched").asInt()).as(status).isEqualTo(2);
			assertThat(caveats(second)).as(status).contains("No Issue is left after the previous page.")
				.noneMatch(caveat -> caveat.contains("No Issue matched") || caveat.contains("another status"));
		}
	}

	@Test
	void aMutedListSaysNothingMatchedOnlyWhenNothingDid() {
		assertThat(caveats(call("list_issues", Map.of("status", "muted")))).singleElement()
			.satisfies(caveat -> assertThat(caveat).startsWith("No Issue matched. Muting is a decision"));
		issues(1, "Crash");
		jdbc.sql("UPDATE issue SET status = 'muted'").update();
		assertThat(caveats(call("list_issues", Map.of("status", "muted")))).singleElement()
			.satisfies(caveat -> assertThat(caveat).startsWith("Muting is a decision"));
	}

	@Test
	void anIssueSaysWhyItHasNoTraceOnlyWhenItHasNone() {
		UUID event = event("{}");
		long issue = jdbc.sql("SELECT issue_id FROM event WHERE id = ?").param(event).query(Long.class).single();
		for (String missing : new String[] { null, " " }) {
			jdbc.sql("UPDATE event SET trace_id = ?").param(missing).update();
			assertThat(caveats(call("get_issue", Map.of("issue_id", issue))))
				.containsExactly("The Event carries no trace_id, so it cannot be placed in a Trace.");
		}

		jdbc.sql("UPDATE event SET trace_id = ?").param(TRACE_ID).update();
		assertThat(caveats(call("get_issue", Map.of("issue_id", issue)))).containsExactly("The Event carries trace_id "
				+ TRACE_ID + " but no Transaction has arrived for it, so no Trace summary is available.");

		transaction(TRACE_ID, "GET /orders");
		assertThat(caveats(call("get_issue", Map.of("issue_id", issue)))).isEmpty();
	}

	@Test
	void failedChecksSayThereWereNoneOnlyWhenThereWereNone() {
		long monitor = monitor("https://shop.example.invalid");
		assertThat(caveats(call("list_failed_uptime_checks", Map.of("monitor_id", monitor)))).singleElement()
			.satisfies(caveat -> assertThat(caveat).startsWith("No failed Uptime Check was recorded between"));
		failedChecks(monitor, 1, "HTTP 503");
		assertThat(caveats(call("list_failed_uptime_checks", Map.of("monitor_id", monitor)))).singleElement()
			.satisfies(caveat -> assertThat(caveat).contains("without incident_id opened no Incident"));
	}

	@Test
	void aMonitorThatFailedEveryDayAskedForHasNoDaysLeftOut() {
		daily(monitor("https://shop.example.invalid"), 0, 10, 1);

		JsonNode today = call("list_uptime_monitors", Map.of("days", 1));

		assertThat(today.path("monitors").get(0).path("days_with_failed_checks")).hasSize(1);
		assertThat(caveats(today)).isEmpty();
	}

	@Test
	void firstSeenIsCutToTheEarliestEnvironmentsBeforeAnyReleaseVersionIsLeftOut() {
		jdbc.sql("INSERT INTO project (slug, name) SELECT 'p-' || g, 'P ' || g FROM generate_series(1, 20) g").update();
		jdbc.sql("INSERT INTO release (project_id, version) SELECT p.id, 'v' || g FROM project p, generate_series(1, 10) g")
			.update();
		jdbc.sql("""
				INSERT INTO release_first_seen (project_id, release, environment, first_seen)
				SELECT r.project_id, r.version, 'environment-' || e, timestamptz '2026-12-01T00:00:00Z' + make_interval(hours => e)
				FROM release r, generate_series(1, 6) e
				""").update();

		JsonNode result = call("list_projects", Map.of());

		List<JsonNode> releases = result.path("projects")
			.valueStream()
			.filter(project -> project.path("slug").asString().startsWith("p-"))
			.flatMap(project -> project.path("recent_releases").valueStream())
			.toList();
		assertThat(releases).hasSize(200);
		int kept = releases.get(0).path("first_seen_by_environment").size();
		assertThat(kept).isBetween(1, 5);
		assertThat(releases).allSatisfy(release -> assertThat(release.path("first_seen_by_environment").propertyNames())
			.containsExactlyElementsOf(java.util.stream.IntStream.rangeClosed(1, kept).mapToObj(e -> "environment-" + e).toList()));
		assertThat(caveats(result)).contains("first_seen_by_environment lists only the first " + kept
				+ " of the Environments each Release was seen in, earliest first.");
	}

	@Test
	void firstSeenIsLeftOutEntirelyWhenTheReleaseVersionsAloneFillTheAnswer() {
		jdbc.sql("INSERT INTO project (slug, name) SELECT 'p-' || g, 'P ' || g FROM generate_series(1, 60) g").update();
		jdbc.sql("INSERT INTO release (project_id, version) SELECT p.id, p.slug || '@1.0.' || repeat('0', 40) || g "
				+ "FROM project p, generate_series(1, 10) g").update();
		jdbc.sql("""
				INSERT INTO release_first_seen (project_id, release, environment, first_seen)
				SELECT r.project_id, r.version, 'production', now() FROM release r
				""").update();

		JsonNode result = call("list_projects", Map.of());

		assertThat(result.path("projects").valueStream().flatMap(project -> project.path("recent_releases").valueStream()))
			.isNotEmpty()
			.allSatisfy(release -> assertThat(release.propertyNames()).containsExactly("version"));
		assertThat(caveats(result))
			.contains("first_seen_by_environment is left out of every Release: this answer has no room for it.");
	}

	@Test
	void aProjectWithExactlyTheReleasesListedHasNoneLeftOut() {
		jdbc.sql("INSERT INTO environment (project_id, name) VALUES (?, 'production')").param(shop).update();
		jdbc.sql("INSERT INTO release (project_id, version) SELECT ?, 'shop@' || g FROM generate_series(1, 10) g")
			.param(shop)
			.update();

		JsonNode result = call("list_projects", Map.of());

		JsonNode releases = result.path("projects").get(0).path("recent_releases");
		assertThat(releases).hasSize(10);
		assertThat(releases.get(0).path("version").asString()).isEqualTo("shop@10");
		assertThat(caveats(result)).isEmpty();
	}

	@Test
	void omittedKeysAreSaidToBePartlyListedOnlyPastFifty() {
		for (int keys : List.of(50, 51)) {
			UUID event = event(IntStream.range(0, keys)
				.mapToObj(i -> "\"key" + i + "\": \"" + "v".repeat(21_000) + "\"")
				.collect(Collectors.joining(",", "{", "}")));

			JsonNode result = call("get_event_payload", Map.of("event_id", event.toString()));

			assertThat(result.path("omitted_keys").size()).isEqualTo(50);
			assertThat(caveats(result)).containsExactly(keys + " of " + keys + " keys did not fit; omitted_keys gives "
					+ (keys == 50 ? "them" : "the 50 smallest of them")
					+ " with their size in bytes. Name them in keys, one at a time if they are large.");
		}
	}

	@Test
	void aPayloadThatIsNotAnObjectIsDisclosedRatherThanEmptied() {
		JsonNode result = call("get_event_payload", Map.of("event_id", event("[1]").toString()));

		assertThat(result.path("data").isObject()).isTrue();
		assertThat(result.path("data")).isEmpty();
		assertThat(caveats(result)).singleElement()
			.satisfies(caveat -> assertThat(caveat).contains("not a JSON object but a ARRAY"));
	}

	@Test
	void aTraceIsFoundWhicheverTwoSignalsCarryIt() {
		List<Runnable> others = List.of(() -> spans(TRACE_ID, 1, "SELECT 1"), () -> errorEvent(TRACE_ID, "boom"),
				() -> log(at, "info", "a line", TRACE_ID));
		for (Runnable other : others) {
			for (String table : List.of("txn", "span", "event", "log_record")) {
				jdbc.sql("DELETE FROM " + table).update();
			}
			transaction(TRACE_ID, "GET /orders");
			other.run();

			JsonNode trace = call("get_trace", Map.of("trace_id", TRACE_ID));

			assertThat(trace.path("transactions_received").asInt() + trace.path("spans_received").asInt()
					+ trace.path("error_events_received").asInt() + trace.path("log_records_received").asInt())
				.isEqualTo(2);
			assertThat(caveats(trace)).noneSatisfy(caveat -> assertThat(caveat).contains("No Transaction has arrived"));
		}
	}

	@Test
	void anEnormousErrorMessageInATraceIsCutAndPointsOn() {
		errorEvent(TRACE_ID, "m".repeat(30_000));

		assertThat(call("get_trace", Map.of("trace_id", TRACE_ID)).path("error_events").get(0).path("message").asString())
			.matches("m{15000,}…\\[\\+\\d+ chars]");
	}

	private static Map<String, Object> with(Map<String, Object> arguments, String key, Object value) {
		Map<String, Object> combined = new HashMap<>(arguments);
		combined.put(key, value);
		return combined;
	}

	private List<JsonNode> pages(String tool, Map<String, Object> arguments, String rows) {
		List<JsonNode> pages = new ArrayList<>();
		Map<String, Object> next = new HashMap<>(arguments);
		do {
			JsonNode page = call(tool, next);
			assertThat(page.path(rows)).as("%s page %d", tool, pages.size() + 1).isNotEmpty();
			if (page.has("matched") || page.has("matched_at_least")) {
				assertThat(page.path("returned").asInt(-1)).as(tool).isEqualTo(page.path(rows).size());
			}
			pages.add(page);
			next.put("cursor", page.path("next_cursor").asString(""));
			assertThat(pages).as("%s never ends", tool).hasSizeLessThan(MORE_PAGES_THAN_ANY_TEST_NEEDS);
		}
		while (pages.getLast().has("next_cursor"));
		return pages;
	}

	private JsonNode call(String tool, Map<String, Object> arguments) {
		JsonNode answer = client.callTool(token, tool, arguments);
		assertThat(mapper.writeValueAsBytes(answer).length).as("bytes from %s", tool).isLessThanOrEqualTo(RESPONSE_CAP);
		return answer;
	}

	private String error(String tool, Map<String, Object> arguments) {
		return client.callToolExpectingError(token, tool, arguments);
	}

	private static String cursor(JsonNode page) {
		assertThat(page.path("next_cursor").asString("")).isNotBlank();
		return page.path("next_cursor").asString();
	}

	private void ingest(String fault, Instant timestamp) throws InterruptedException {
		String event = """
				{"event_id":"%s","timestamp":"%s","platform":"java","level":"error","environment":"production",\
				"fingerprint":["%s"],"exception":{"values":[{"type":"Boom","value":"%s"}]}}"""
			.formatted(UUID.randomUUID().toString().replace("-", ""), timestamp, fault, fault);
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", "application/x-sentry-envelope");
		assertThat(client.rest()
			.exchange(client.url("/api/" + shop + "/envelope/?sentry_key=" + PUBLIC_KEY), HttpMethod.POST,
					new HttpEntity<>(("{}\n{\"type\":\"event\",\"length\":" + event.getBytes(StandardCharsets.UTF_8).length
							+ "}\n" + event + "\n").getBytes(StandardCharsets.UTF_8), headers),
					String.class)
			.getStatusCode()).isEqualTo(HttpStatus.OK);
		IngestDrain.awaitIdle(ingestQueue::outstanding, Duration.ofSeconds(10));
	}

	private static List<Long> ids(List<JsonNode> pages, String rows) {
		return pages.stream().flatMap(page -> page.path(rows).valueStream()).map(row -> row.path("id").asLong()).toList();
	}

	private static List<String> caveats(JsonNode result) {
		return result.path("caveats").valueStream().map(JsonNode::asString).toList();
	}

	private static Duration windowLength(JsonNode result) {
		JsonNode window = result.path("window");
		return Duration.between(Instant.parse(window.path("from").asString()),
				Instant.parse(window.path("to").asString()));
	}

	private long project(String slug) {
		return jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param(slug)
			.param(slug)
			.query(Long.class)
			.single();
	}

	private void issues(int count, String title) {
		jdbc.sql("""
				INSERT INTO issue (project_id, fingerprint, title, level, status, first_seen, last_seen, event_count)
				SELECT ?, gen_random_uuid()::text, ? || ' ' || g, 'error', 'unresolved', ?, ?, 1 FROM generate_series(1, ?) g
				""")
			.param(shop)
			.param(title)
			.param(Timestamp.from(at))
			.param(Timestamp.from(at))
			.param(count)
			.update();
	}

	private void logs(int count, String body) {
		for (int i = 0; i < count; i++) {
			log(at.minusSeconds(i), "info", body, null);
		}
	}

	private void log(Instant timestamp, String level, String body, String traceId) {
		jdbc.sql("""
				INSERT INTO log_record (id, project_id, environment, "timestamp", level, body, trace_id)
				VALUES (?, ?, 'production', ?, ?, ?, ?)
				""")
			.param(UUID.randomUUID())
			.param(shop)
			.param(Timestamp.from(timestamp))
			.param(level)
			.param(body)
			.param(traceId)
			.update();
	}

	private void group(long project, String name, String op, int transactions, double durationMillis) {
		jdbc.sql("""
				INSERT INTO txn (id, project_id, environment, trace_id, span_id, name, op, start_ts, end_ts, duration_ms)
				SELECT gen_random_uuid(), ?, 'production', md5(random()::text), 'a', ?, ?, ?::timestamptz, ?, ?
				FROM generate_series(1, ?) g
				""")
			.param(project)
			.param(name)
			.param(op)
			.param(Timestamp.from(at))
			.param(Timestamp.from(at))
			.param(durationMillis)
			.param(transactions)
			.update();
	}

	private void transaction(String traceId, String name) {
		jdbc.sql("""
				INSERT INTO txn (id, project_id, environment, trace_id, span_id, name, op, start_ts, end_ts, duration_ms)
				VALUES (gen_random_uuid(), ?, 'production', ?, 'a1b2c3d4e5f60718', ?, 'http.server', ?, ?, 10)
				""")
			.param(shop)
			.param(traceId)
			.param(name)
			.param(Timestamp.from(at))
			.param(Timestamp.from(at))
			.update();
	}

	private void spans(String traceId, int count, String description) {
		jdbc.sql("""
				INSERT INTO span (id, txn_id, project_id, trace_id, span_id, op, description, start_ts, end_ts, duration_ms)
				SELECT gen_random_uuid(), gen_random_uuid(), ?, ?, 'same-for-all', 'db', ? || ' ' || g, ?, ?, 1
				FROM generate_series(1, ?) g
				""")
			.param(shop)
			.param(traceId)
			.param(description)
			.param(Timestamp.from(at))
			.param(Timestamp.from(at))
			.param(count)
			.update();
	}

	private void errorEvent(String traceId, String message) {
		UUID event = event("{}");
		jdbc.sql("UPDATE event SET trace_id = ?, message = ? WHERE id = ?").param(traceId).param(message).param(event).update();
	}

	private UUID event(String payload) {
		UUID id = UUID.randomUUID();
		long issue = jdbc.sql("""
				INSERT INTO issue (project_id, fingerprint, title, level, status, first_seen, last_seen, event_count)
				VALUES (?, ?, 'Crash', 'error', 'unresolved', ?, ?, 1) RETURNING id
				""")
			.param(shop)
			.param(id.toString())
			.param(Timestamp.from(at))
			.param(Timestamp.from(at))
			.query(Long.class)
			.single();
		jdbc.sql("""
				INSERT INTO event (id, project_id, issue_id, environment, "timestamp", level, data)
				VALUES (?, ?, ?, 'production', ?, 'error', ?::jsonb)
				""")
			.param(id)
			.param(shop)
			.param(issue)
			.param(Timestamp.from(at))
			.param(payload)
			.update();
		return id;
	}

	private long monitor(String url) {
		return jdbc.sql("""
				INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, next_check_at)
				VALUES (?, 'production', ?, 60, now() + interval '1 day') RETURNING id
				""").param(shop).param(url).query(Long.class).single();
	}

	private void daily(long monitor, int daysAgo, int total, int failures) {
		jdbc.sql("""
				INSERT INTO uptime_check_daily (monitor_id, day, total, failures, success_latency_sum_ms)
				VALUES (?, ?, ?, ?, ?)
				""")
			.param(monitor)
			.param(LocalDate.now(ZoneOffset.UTC).minusDays(daysAgo))
			.param(total)
			.param(failures)
			.param((total - failures) * 50)
			.update();
	}

	private void incidents(long monitor, int count, String error) {
		jdbc.sql("""
				INSERT INTO uptime_incident (monitor_id, opened_at, closed_at, last_error)
				SELECT ?, ?, ?, ? FROM generate_series(1, ?) g
				""")
			.param(monitor)
			.param(Timestamp.from(at))
			.param(Timestamp.from(at.plusSeconds(60)))
			.param(error)
			.param(count)
			.update();
	}

	private void failedChecks(long monitor, int count, String error) {
		jdbc.sql("""
				INSERT INTO uptime_check (monitor_id, checked_at, success, status_code, latency_ms, error, failure_kind,
					requested_url, final_url, response_excerpt)
				SELECT ?, ?::timestamptz - make_interval(secs => g), false, 503, 80, ?, 'http_status',
					'https://shop.example.invalid', 'https://shop.example.invalid/down', repeat('x', 2048)
				FROM generate_series(1, ?) g
				""").param(monitor).param(Timestamp.from(at)).param(error).param(count).update();
	}

}
