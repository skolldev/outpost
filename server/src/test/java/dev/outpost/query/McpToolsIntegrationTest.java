package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.McpTestClient;
import dev.outpost.support.UptimeDailyRollup;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Comparator;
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
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class McpToolsIntegrationTest {

	private static final String TRACE_ID = "beefbeefbeefbeefbeefbeefbeefbeef";
	private static final String ROOT_SPAN = "dddd000000000001";
	private static final String CHILD_SPAN = "dddd000000000002";

	private static final String CHECKOUT = "POST /api/checkout";

	private static final String RARE = "GET /api/rare";

	private static final int CHECKOUT_TRANSACTIONS = 6;

	private static final String INVOICE = "POST /api/invoice";

	private static final Duration ARCHIVE_AGE = Duration.ofDays(20);

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	McpTestClient client;

	String token;

	long shopId;
	long billingId;
	String shopKey;
	long archiveId;
	String archiveKey;
	Instant base;
	long issueId;
	String eventId;
	long monitorId;

	@BeforeAll
	void seed() {
		client = new McpTestClient(port, mapper);
		jdbc.sql("DELETE FROM uptime_incident").update();
		jdbc.sql("DELETE FROM uptime_check").update();
		jdbc.sql("DELETE FROM uptime_monitor").update();
		jdbc.sql("DELETE FROM span").update();
		jdbc.sql("DELETE FROM txn").update();
		jdbc.sql("DELETE FROM log_record").update();
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM environment").update();
		jdbc.sql("DELETE FROM project").update();
		jdbc.sql("DELETE FROM api_token").update();

		shopId = project("shop", "Shop", "java");
		billingId = project("billing", "Billing", "python");
		shopKey = "0123456789abcdef0123456789abcdef";
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)")
			.param(shopId)
			.param(shopKey)
			.update();
		archiveId = project("archive", "Archive", "python");
		archiveKey = "fedcba9876543210fedcba9876543210";
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)")
			.param(archiveId)
			.param(archiveKey)
			.update();
		token = ApiTokenRows.insert(jdbc, "agent", ApiTokenService.SCOPE_TELEMETRY_READ);
		base = Instant.now();

		postEnvelope(errorEnvelope());
		postEnvelope(logEnvelope("info", "handling checkout", TRACE_ID));
		postEnvelope(logEnvelope("error", "checkout failed for order 4711", TRACE_ID));
		for (int i = 0; i < CHECKOUT_TRANSACTIONS; i++) {
			postEnvelope(transactionEnvelope(CHECKOUT, TRACE_ID, 100 + i * 10));
		}
		postEnvelope(transactionEnvelope(RARE, "aaaa" + "0".repeat(28), 500));
		Instant archiveAt = base.minus(ARCHIVE_AGE);
		postEnvelope(archiveId, archiveKey, archiveLogEnvelope("a".repeat(LogSearchTool.MAX_BODY_CHARS), 1, archiveAt));
		postEnvelope(archiveId, archiveKey,
				archiveLogEnvelope("b".repeat(LogSearchTool.MAX_BODY_CHARS + 1), 1, archiveAt.plusSeconds(1)));
		postEnvelope(archiveId, archiveKey,
				archiveLogEnvelope("many attributes", LogSearchTool.MAX_ATTRIBUTES + 1, archiveAt.plusSeconds(2)));
		for (int i = 0; i < 5; i++) {
			postEnvelope(archiveId, archiveKey, archiveTransactionEnvelope(archiveAt.plusSeconds(i)));
		}

		issueId = await("issue", () -> jdbc.sql("SELECT id FROM issue ORDER BY id").query(Long.class).list());
		eventId = await("event", () -> jdbc.sql("SELECT id::text FROM event WHERE issue_id = ?")
			.param(issueId)
			.query(String.class)
			.list());
		await("log records", () -> jdbc.sql("SELECT id::text FROM log_record").query(String.class).list(), 5);
		await("transactions", () -> jdbc.sql("SELECT id::text FROM txn").query(String.class).list(),
				CHECKOUT_TRANSACTIONS + 1 + 5);
		jdbc.sql("INSERT INTO environment (project_id, name) VALUES (?, 'staging')").param(shopId).update();
		seedUptime();

		client.connect(token);
	}

	@Test
	void listProjectsNamesEveryProjectBySlugWithItsEnvironments() {
		JsonNode result = call("list_projects", Map.of());

		List<String> slugs = result.path("projects")
			.valueStream()
			.map(project -> project.path("slug").asString())
			.toList();
		assertThat(slugs).containsExactly("archive", "billing", "shop");
		JsonNode shop = project(result, "shop");
		assertThat(shop.propertyNames()).containsExactlyInAnyOrder("slug", "name", "platform", "environments",
				"recent_releases");
		assertThat(shop.path("name").asString()).isEqualTo("Shop");
		assertThat(shop.path("platform").asString()).isEqualTo("java");
		assertThat(shop.path("environments").valueStream().map(JsonNode::asString).toList()).contains("prod");
	}

	@Test
	void listProjectsNamesEachProjectsRecentReleases() {
		JsonNode result = call("list_projects", Map.of());

		assertThat(project(result, "shop").path("recent_releases").valueStream().map(JsonNode::asString).toList())
			.contains("shop@1.0.0");
		assertThat(project(result, "billing").path("recent_releases")).isEmpty();
	}

	@Test
	void anEmptyEnvironmentListIsExplainedRatherThanLeftAmbiguous() {
		JsonNode result = call("list_projects", Map.of());

		assertThat(project(result, "billing").path("environments")).isEmpty();
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat)
			.contains("no telemetry carrying an Environment Name has been received"));
	}

	@Test
	void listIssuesReturnsTheIssueUnderItsProjectSlug() {
		JsonNode result = call("list_issues", Map.of("project_slugs", List.of("shop")));

		assertThat(result.path("issues")).singleElement().satisfies(issue -> {
			assertThat(issue.path("id").asLong()).isEqualTo(issueId);
			assertThat(issue.path("project_slug").asString()).isEqualTo("shop");
			assertThat(issue.path("events_received_all_time").asLong()).isEqualTo(1);
			assertThat(issue.propertyNames()).containsExactlyInAnyOrder("id", "project_slug", "title", "culprit", "level",
					"first_seen", "last_seen", "events_received_all_time", "application_users_affected");
		});
		assertThat(result.propertyNames()).containsExactlyInAnyOrder("window", "issues", "caveats");
		assertThat(result.path("window").propertyNames()).containsExactlyInAnyOrder("from", "to");
	}

	@Test
	void listIssuesAppliesItsDefaultsServerSideAndSaysSo() {
		JsonNode result = call("list_issues", Map.of());

		assertThat(Instant.parse(result.path("window").path("from").asString()))
			.isBefore(Instant.now().minus(Duration.ofDays(13)));
		assertThat(caveats(result))
			.anySatisfy(caveat -> assertThat(caveat).contains("status was not supplied").contains("unresolved"))
			.anySatisfy(caveat -> assertThat(caveat).contains("from was not supplied"))
			.anySatisfy(caveat -> assertThat(caveat).contains("limit was not supplied")
				.contains(String.valueOf(IssueSearchTool.DEFAULT_LIMIT)));
	}

	@Test
	void listIssuesFiltersByStatusAndRejectsAStatusItCannotAnswer() {
		assertThat(call("list_issues", Map.of("status", "resolved")).path("issues")).isEmpty();

		assertThat(error("list_issues", Map.of("status", "any"))).contains("status must be one of", "unresolved",
				"resolved", "muted");
	}

	@Test
	void listIssuesLeavesMutedIssuesOutUnlessAskedForThemAndReturnsThemWhateverTheWindow() {
		jdbc.sql("UPDATE issue SET status = 'muted', drops_new_events = true, dropped_event_count = 3 WHERE id = ?")
			.param(issueId)
			.update();
		try {
			assertThat(call("list_issues", Map.of()).path("issues")).isEmpty();
			JsonNode muted = call("list_issues", Map.of("status", "muted"));
			assertThat(muted.path("issues")).singleElement().satisfies(issue -> {
				assertThat(issue.path("id").asLong()).isEqualTo(issueId);
				assertThat(issue.path("drops_new_events").asBoolean()).isTrue();
				assertThat(issue.path("events_dropped").asLong()).isEqualTo(3);
			});
			assertThat(caveats(muted))
				.anySatisfy(caveat -> assertThat(caveat).contains("every muted Issue", "from and to were not applied",
						"no window is returned"))
				.noneSatisfy(caveat -> assertThat(caveat).contains("from was not supplied"));
			assertThat(muted.has("window")).isFalse();

			String beforeTheIssue = base.minus(Duration.ofDays(1)).toString();
			assertThat(call("list_issues", Map.of("status", "muted", "to", beforeTheIssue)).path("issues")).hasSize(1);
			assertThat(call("list_issues", Map.of("status", "resolved")).path("issues")).isEmpty();
			jdbc.sql("UPDATE issue SET status = 'resolved', drops_new_events = false WHERE id = ?").param(issueId).update();
			assertThat(call("list_issues", Map.of("status", "resolved")).path("issues")).singleElement()
				.satisfies(issue -> assertThat(issue.has("drops_new_events")).isFalse());
			assertThat(caveats(call("list_issues", Map.of("status", "resolved", "to", beforeTheIssue))))
				.anySatisfy(caveat -> assertThat(caveat).contains("No Issue matched").contains("gone quiet"))
				.noneSatisfy(caveat -> assertThat(caveat).contains("dropped"));
		}
		finally {
			jdbc.sql("UPDATE issue SET status = 'unresolved', drops_new_events = false, dropped_event_count = 0 WHERE id = ?")
				.param(issueId)
				.update();
		}
	}

	@Test
	void anUnknownProjectSlugIsRefusedRatherThanIgnored() {
		String message = error("list_issues", Map.of("project_slugs", List.of("nope")));

		assertThat(message).contains("no Project has the slug 'nope'").contains("list_projects");
	}

	@Test
	void anUnknownEnvironmentOrReleaseIsRefusedRatherThanBound() {
		assertThat(error("list_issues", Map.of("environments", List.of("production"))))
			.contains("no telemetry has arrived under an Environment named 'production'")
			.contains("list_projects");
		assertThat(error("list_issues", Map.of("release", "shop-1.0.0")))
			.contains("no Project has received telemetry for a release 'shop-1.0.0'")
			.contains("matched exactly");

		assertThat(call("list_issues", Map.of("release", "shop@1.0.0")).path("issues")).hasSize(1);
		assertThat(call("list_issues", Map.of("environments", List.of("staging"))).path("issues")).isEmpty();

		Map<String, Map<String, Object>> others = Map.of("list_log_records", Map.of(), "list_log_attribute_values",
				Map.of("key", "order.id"), "performance_overview", Map.of(),
				"list_transactions", Map.of("project_slug", "shop", "name", CHECKOUT));
		others.forEach((tool, required) -> {
			assertThat(error(tool, with(required, "environments", List.of("production")))).as(tool)
				.contains("no telemetry has arrived under an Environment named 'production'");
			assertThat(error(tool, with(required, "release", "shop-1.0.0"))).as(tool)
				.contains("no Project has received telemetry for a release 'shop-1.0.0'");
		});
	}

	@Test
	void listIssuesMatchesTitleContainsAsALiteralSubstringOfTheTitle() {
		assertThat(call("list_issues", Map.of("title_contains", "NO CUSTOMER")).path("issues")).hasSize(1);
		assertThat(call("list_issues", Map.of("title_contains", "nothing matches this")).path("issues")).isEmpty();
		assertThat(call("list_issues", Map.of("title_contains", "_")).path("issues")).isEmpty();
	}

	@Test
	void listIssuesAcceptsADurationAsTheStartOfTheWindow() {
		JsonNode window = call("list_issues", Map.of("from", "PT1H")).path("window");

		assertThat(Duration.between(Instant.parse(window.path("from").asString()),
				Instant.parse(window.path("to").asString())))
			.isEqualTo(Duration.ofHours(1));

		assertThat(error("list_issues", Map.of("from", "PT0S"))).contains("must be positive");
	}

	@Test
	void listLogRecordsReturnsRecordsNewestFirstWithTheirProjectAndAttributes() {
		JsonNode result = call("list_log_records", Map.of("project_slugs", List.of("shop")));

		assertThat(result.path("log_records")).hasSize(2);
		JsonNode newest = result.path("log_records").get(0);
		assertThat(newest.path("body").asString()).isEqualTo("checkout failed for order 4711");
		assertThat(newest.path("level").asString()).isEqualTo("error");
		assertThat(newest.path("trace_id").asString()).isEqualTo(TRACE_ID);
		assertThat(newest.path("attributes").path("order.id").asString()).isEqualTo("4711");

		assertThat(result.path("same_for_all").path("project_slug").asString()).isEqualTo("shop");
		assertThat(newest.has("project_slug")).isFalse();
		assertThat(result.path("same_for_all").path("environment").asString()).isEqualTo("prod");
		assertThat(newest.has("environment")).isFalse();
		assertThat(result.path("same_for_all").path("release").asString()).isEqualTo("shop@1.0.0");
		assertThat(newest.has("release")).isFalse();
		assertThat(caveats(result)).noneSatisfy(caveat -> assertThat(caveat).contains("body was longer"))
			.noneSatisfy(caveat -> assertThat(caveat).contains("attributes and only the first"));

		assertThat(newest.has("id")).isFalse();
		assertThat(newest.has("severity_number")).isFalse();
	}

	@Test
	void listLogRecordsKeepsPerRecordFieldsWhenThereIsNothingToShare() {
		JsonNode result = call("list_log_records", Map.of("levels", List.of("error")));

		assertThat(result.path("log_records")).singleElement()
			.satisfies(record -> assertThat(record.path("project_slug").asString()).isEqualTo("shop"));
		assertThat(result.has("same_for_all")).isFalse();
	}

	@Test
	void listLogRecordsWithholdsSentryAttributesUnlessTheCallerNamesOne() {
		JsonNode withheld = call("list_log_records", Map.of("levels", List.of("error"))).path("log_records").get(0);

		assertThat(withheld.path("attributes").has("sentry.environment")).isFalse();
		assertThat(withheld.path("attributes").has("sentry.message.template")).isFalse();
		assertThat(withheld.path("attributes").path("order.id").asString()).isEqualTo("4711");

		JsonNode named = call("list_log_records",
				Map.of("levels", List.of("error"), "attribute_filters", List.of("sentry.environment=prod")));
		assertThat(named.path("log_records")).singleElement()
			.satisfies(record -> assertThat(record.path("attributes").path("sentry.environment").asString())
				.isEqualTo("prod"));
	}

	@Test
	void listLogRecordsExcludesRecordsEqualToAnExcludedAttributeFilter() {
		assertThat(call("list_log_records", Map.of("excluded_attribute_values", List.of("order.id=4711")))
			.path("log_records")).isEmpty();

		JsonNode kept = call("list_log_records",
				Map.of("excluded_attribute_values", List.of("order.id=1", "sentry.environment=staging")));
		assertThat(kept.path("log_records")).hasSize(2)
			.allSatisfy(record -> assertThat(record.path("attributes").path("sentry.environment").asString())
				.isEqualTo("prod"));
	}

	@Test
	void listLogRecordsAnnouncesWhatItWithheld() {
		assertThat(caveats(call("list_log_records", Map.of("levels", List.of("error")))))
			.anySatisfy(caveat -> assertThat(caveat).contains("Sentry-prefixed attributes")
				.doesNotContain("sentry.environment", "sentry.message.template", "sentry.sdk.version")
				.contains("attribute_filters"));
	}

	@Test
	void listLogRecordsDisclosesItsDefaultLimit() {
		assertThat(caveats(call("list_log_records", Map.of("levels", List.of("error")))))
			.anySatisfy(caveat -> assertThat(caveat).contains("limit was not supplied")
				.contains(String.valueOf(LogSearchTool.DEFAULT_LIMIT)));
		assertThat(caveats(call("list_log_records", Map.of("levels", List.of("error"), "limit", 25))))
			.noneSatisfy(caveat -> assertThat(caveat).contains("limit was not supplied"));
	}

	@Test
	void listLogRecordsHonoursItsLimitAndPagesFromWhereItStopped() {
		assertThat(LogSearchTool.DEFAULT_LIMIT).isLessThan(LogController.PAGE_SIZE);

		JsonNode first = call("list_log_records", Map.of("limit", 1));
		assertThat(first.path("log_records")).hasSize(1);
		assertThat(first.path("log_records").get(0).path("body").asString())
			.isEqualTo("checkout failed for order 4711");
		assertThat(first.path("next_cursor").asString()).isNotBlank();
		assertThat(caveats(first)).anySatisfy(caveat -> assertThat(caveat).contains("More Log Records matched"));

		JsonNode second = call("list_log_records",
				Map.of("limit", 1, "cursor", first.path("next_cursor").asString()));
		assertThat(second.path("log_records")).singleElement()
			.satisfies(record -> assertThat(record.path("body").asString()).isEqualTo("handling checkout"));
		assertThat(second.has("next_cursor")).isFalse();
	}

	@Test
	void listLogRecordsFiltersByLevelTraceAndBodySubstring() {
		assertThat(call("list_log_records", Map.of("levels", List.of("error"))).path("log_records")).hasSize(1);
		assertThat(call("list_log_records", Map.of("trace_id", TRACE_ID)).path("log_records")).hasSize(2);
		assertThat(call("list_log_records", Map.of("body_contains", "handling")).path("log_records")).singleElement()
			.satisfies(record -> assertThat(record.path("body").asString()).isEqualTo("handling checkout"));
		assertThat(call("list_log_records", Map.of("body_contains", "nothing matches this")).path("log_records")).isEmpty();
	}

	@Test
	void listLogRecordsCutsABodyLongerThanItsCapAndSaysSo() {
		Map<String, Object> archive = Map.of("project_slugs", List.of("archive"), "from", "P30D");

		JsonNode atTheCap = call("list_log_records", with(archive, "body_contains", "aaaa"));
		assertThat(atTheCap.path("log_records")).singleElement()
			.satisfies(record -> assertThat(record.path("body").asString()).hasSize(LogSearchTool.MAX_BODY_CHARS));
		assertThat(caveats(atTheCap)).noneSatisfy(caveat -> assertThat(caveat).contains("body was longer"));

		JsonNode overTheCap = call("list_log_records", with(archive, "body_contains", "bbbb"));
		assertThat(overTheCap.path("log_records")).singleElement()
			.satisfies(record -> assertThat(record.path("body").asString()).hasSize(LogSearchTool.MAX_BODY_CHARS));
		assertThat(caveats(overTheCap))
			.anySatisfy(caveat -> assertThat(caveat).contains("At least one body was longer than 2000"));
	}

	@Test
	void listLogRecordsKeepsTheFirstTwentyFiveAttributesAndSaysSo() {
		JsonNode result = call("list_log_records",
				Map.of("project_slugs", List.of("archive"), "from", "P30D", "body_contains", "many attributes"));

		assertThat(result.path("log_records")).singleElement()
			.satisfies(record -> assertThat(record.path("attributes").properties()).hasSize(25));
		assertThat(caveats(result))
			.anySatisfy(caveat -> assertThat(caveat).contains("carried more than 25 attributes"));
	}

	@Test
	void anEmptyLogResultUnderALevelFilterExplainsTheExactMatching() {
		JsonNode result = call("list_log_records", Map.of("levels", List.of("warning")));

		assertThat(result.path("log_records")).isEmpty();
		assertThat(caveats(result))
			.anySatisfy(caveat -> assertThat(caveat).contains("No Log Record matched"))
			.anySatisfy(caveat -> assertThat(caveat).contains("'warn' and 'warning' are different levels"));
	}

	@Test
	void listLogAttributeKeysListsTheKeysTheProjectsLoggedSinceTheWindowStarted() {
		JsonNode result = call("list_log_attribute_keys", Map.of("project_slugs", List.of("shop")));

		assertThat(result.path("keys").valueStream()
			.map(key -> key.path("key").asString() + "=" + key.path("records_since_first_seen").asLong())
			.toList()).containsExactly("order.id=2", "sentry.message.template=2");
		assertThat(result.propertyNames()).containsExactlyInAnyOrder("window", "keys", "caveats");
		assertThat(result.path("window").propertyNames()).containsExactly("from");
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat)
			.contains("records_since_first_seen is every record that carried the key"))
			.anySatisfy(caveat -> assertThat(caveat).contains("from was not supplied"))
			.noneSatisfy(caveat -> assertThat(caveat).contains("keys carried by the most records are listed"));
	}

	@Test
	void listLogAttributeValuesCountsAKeysValuesOverTheNewestMatchingRecords() {
		JsonNode result = call("list_log_attribute_values", Map.of("key", "order.id"));

		assertThat(result.path("key").asString()).isEqualTo("order.id");
		assertThat(result.path("values").valueStream()
			.map(value -> value.path("value").asString() + "=" + value.path("records_in_sample").asLong())
			.toList()).containsExactly("4711=2");
		assertThat(result.path("sampled_records").asLong()).isEqualTo(2);
		assertThat(result.propertyNames()).containsExactlyInAnyOrder("window", "key", "values", "sampled_records",
				"caveats");
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("every one of the 2 Log Records"))
			.noneSatisfy(caveat -> assertThat(caveat).contains("itself were left out"))
			.noneSatisfy(caveat -> assertThat(caveat).contains("distinct values were found"));
	}

	@Test
	void listLogAttributeValuesAppliesTheLogRecordFiltersButNotThoseOnTheKeyItself() {
		JsonNode result = call("list_log_attribute_values", Map.of("key", "order.id", "levels", List.of("error"),
				"attribute_filters", List.of("order.id=1"), "excluded_attribute_values", List.of("order.id=4711")));

		assertThat(result.path("values").valueStream()
			.map(value -> value.path("value").asString() + "=" + value.path("records_in_sample").asLong())
			.toList()).containsExactly("4711=1");
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat)
			.contains("Filters on order.id itself were left out"));
	}

	@Test
	void listLogAttributeValuesSaysWhenAKeyHasNoValueInTheSample() {
		JsonNode result = call("list_log_attribute_values", Map.of("key", "no.such.key"));

		assertThat(result.path("values")).isEmpty();
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat)
			.contains("None of the 2 Log Records read held a string, number or boolean under no.such.key"));
	}

	@Test
	void getIssueCapsItsLogRecordsTighterThanTheLogPage() {
		assertThat(IssueContextTool.MAX_LOG_RECORDS).isLessThan(LogController.PAGE_SIZE);

		JsonNode result = call("get_issue", Map.of("issue_id", issueId));

		assertThat(result.path("log_records")).isNotEmpty().hasSizeLessThanOrEqualTo(IssueContextTool.MAX_LOG_RECORDS);
		assertThat(result.path("log_records").get(0).has("id")).isFalse();
		assertThat(result.path("log_records").get(0).path("trace_id").asString()).isEqualTo(TRACE_ID);
	}

	@Test
	void getIssueNamesTheReleaseOfTheIssuesFirstAndLastEvent() {
		JsonNode result = call("get_issue", Map.of("issue_id", issueId));

		assertThat(result.path("issue").path("first_release").asString()).isEqualTo("shop@1.0.0");
		assertThat(result.path("issue").path("last_release").asString()).isEqualTo("shop@1.0.0");
		assertThat(caveats(result)).contains(IssueContextTool.EDGE_RELEASES_CAVEAT);
	}

	@Test
	void getIssueCountsTheIssuesEventsPerBucketOverTheDefaultWindowAndSaysSo() {
		JsonNode result = call("get_issue", Map.of("issue_id", issueId));

		JsonNode frequency = result.path("event_frequency");
		assertThat(eventsStored(frequency)).isEqualTo(1);
		assertThat(frequency.propertyNames()).containsExactlyInAnyOrder("window", "bucket_seconds", "buckets");
		assertThat(frequency.path("buckets").size()).isLessThanOrEqualTo(IssueActivityService.FREQUENCY_MAX_BUCKETS + 1);
		assertThat(Duration.between(Instant.parse(frequency.path("window").path("from").asString()),
				Instant.parse(frequency.path("window").path("to").asString())))
			.isGreaterThanOrEqualTo(Duration.ofDays(ToolSupport.DEFAULT_WINDOW_DAYS));
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat)
			.contains("event_frequency counts the Events of this Issue")
			.contains("from was not supplied"));
	}

	@Test
	void getIssueReadsEventFrequencyOverTheWindowItWasGiven() {
		JsonNode result = call("get_issue",
				Map.of("issue_id", issueId, "from", "PT1H", "environment", "staging"));

		JsonNode frequency = result.path("event_frequency");
		assertThat(frequency.path("bucket_seconds").asLong()).isEqualTo(60);
		assertThat(eventsStored(frequency)).isZero();
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("in Environment 'staging'")
			.doesNotContain("from was not supplied"));
	}

	private static long eventsStored(JsonNode frequency) {
		return frequency.path("buckets").valueStream().mapToLong(bucket -> bucket.path("events_stored").asLong()).sum();
	}

	@Test
	void getIssueReportsWhetherAMutedIssueDropsItsNewEvents() {
		assertThat(call("get_issue", Map.of("issue_id", issueId)).path("issue").has("drops_new_events"))
			.isFalse();
		Instant lastDropped = base.truncatedTo(ChronoUnit.SECONDS);
		jdbc.sql("UPDATE issue SET status = 'muted', drops_new_events = true, dropped_event_count = 4, "
				+ "last_dropped_at = ? WHERE id = ?")
			.param(java.sql.Timestamp.from(lastDropped))
			.param(issueId)
			.update();
		try {
			JsonNode issue = call("get_issue", Map.of("issue_id", issueId)).path("issue");

			assertThat(issue.path("status").asString()).isEqualTo("muted");
			assertThat(issue.path("drops_new_events").asBoolean()).isTrue();
			assertThat(issue.path("events_dropped").asLong()).isEqualTo(4);
			assertThat(issue.path("last_dropped").asString()).isEqualTo(lastDropped.toString());
		}
		finally {
			jdbc.sql("UPDATE issue SET status = 'unresolved', drops_new_events = false, dropped_event_count = 0, "
					+ "last_dropped_at = NULL WHERE id = ?")
				.param(issueId)
				.update();
		}
	}

	@Test
	void getIssueScopesTheLatestEventToAnEnvironmentAndSaysSo() {
		JsonNode result = call("get_issue", Map.of("issue_id", issueId, "environment", "prod"));

		assertThat(result.path("latest_event").path("environment").asString()).isEqualTo("prod");
		assertThat(caveats(result)).anySatisfy(
				caveat -> assertThat(caveat).contains("latest Event received in Environment 'prod'"));
	}

	@Test
	void getIssueTellsAnEmptyEnvironmentApartFromAnUnknownOne() {
		JsonNode result = call("get_issue", Map.of("issue_id", issueId, "environment", "staging"));

		assertThat(result.path("latest_event").isMissingNode() || result.path("latest_event").isNull()).isTrue();
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat)
			.contains("no Event in retention for Environment 'staging'")
			.contains("Omit environment"));

		assertThat(error("get_issue", Map.of("issue_id", issueId, "environment", "production")))
			.contains("no telemetry has arrived under an Environment named 'production'");
	}

	@Test
	void getTraceReturnsTheWholeTraceAcrossSignals() {
		JsonNode result = call("get_trace", Map.of("trace_id", TRACE_ID));

		assertThat(result.path("trace_id").asString()).isEqualTo(TRACE_ID);
		assertThat(result.path("transactions_received").asLong()).isEqualTo(CHECKOUT_TRANSACTIONS);
		assertThat(result.path("spans_received").asLong()).isEqualTo(CHECKOUT_TRANSACTIONS);
		assertThat(result.path("error_events_received").asLong()).isEqualTo(1);
		assertThat(result.path("log_records_received").asLong()).isEqualTo(2);

		assertThat(result.path("transactions").get(0).path("name").asString()).isEqualTo(CHECKOUT);
		assertThat(result.path("transactions").get(0).propertyNames()).containsExactlyInAnyOrder("project_slug",
				"environment", "release", "span_id", "name", "op", "start_ts", "end_ts", "duration_ms", "span_status");
		assertThat(result.path("transactions").get(0).path("project_slug").asString()).isEqualTo("shop");
		assertThat(result.path("transactions").get(0).path("span_status").asString()).isEqualTo("internal_error");
		assertThat(result.path("spans").get(0).path("span_status").asString()).isEqualTo("ok");
		assertThat(result.path("spans").get(0).has("status")).isFalse();
		assertThat(result.path("spans").get(0).path("parent_span_id").asString()).isEqualTo(ROOT_SPAN);
		assertThat(result.path("error_events").get(0).path("issue_id").asLong()).isEqualTo(issueId);
		assertThat(result.path("log_records").get(0).path("body").asString()).isEqualTo("handling checkout");
	}

	@Test
	void getTraceKeepsTheIdsThatLeadSomewhereAndDropsTheOnesThatDoNot() {
		JsonNode result = call("get_trace", Map.of("trace_id", TRACE_ID));

		assertThat(result.path("error_events").get(0).path("id").asString()).isNotBlank();
		assertThat(result.path("log_records").get(0).has("id")).isFalse();
	}

	@Test
	void getTraceSaysThatSpanAttributesAreNotInIt() {
		JsonNode result = call("get_trace", Map.of("trace_id", TRACE_ID));

		assertThat(result.path("spans").get(0).has("data")).isFalse();
		assertThat(caveats(result)).anySatisfy(
				caveat -> assertThat(caveat).contains("attribute payloads are not returned by this Tool"));
	}

	@Test
	void anUnknownTraceIdIsAToolErrorThatSaysWhyItMightBeMissing() {
		String message = error("get_trace", Map.of("trace_id", "f".repeat(32)));

		assertThat(message).contains("no Trace with trace_id").contains("retention");
	}

	@Test
	void getEventPayloadReturnsTheStoredPayloadWholeAndSaysItIsUnredacted() {
		JsonNode result = call("get_event_payload", Map.of("event_id", eventId));

		assertThat(result.path("issue_id").asLong()).isEqualTo(issueId);
		assertThat(result.path("project_slug").asString()).isEqualTo("shop");
		assertThat(result.propertyNames()).containsExactlyInAnyOrder("id", "issue_id", "project_slug", "timestamp",
				"environment", "release", "level", "exception_type", "application_user", "trace_id",
				"symbolication_status", "data", "caveats");
		assertThat(result.path("application_user").asString()).isEqualTo("customer-7");
		assertThat(result.path("data").path("tags").path("handled").asString()).isEqualTo("no");
		assertThat(result.path("data").path("contexts").path("runtime").path("name").asString()).isEqualTo("OpenJDK");
		assertThat(caveats(result))
			.anySatisfy(caveat -> assertThat(caveat).contains("verbatim and unredacted"));
	}

	@Test
	void getEventPayloadReturnsOnlyTheKeysItWasAskedForAndRefusesOneThePayloadLacks() {
		JsonNode result = call("get_event_payload", Map.of("event_id", eventId, "keys", List.of("tags", "contexts")));

		assertThat(result.path("data").propertyNames()).containsExactlyInAnyOrder("tags", "contexts");
		assertThat(result.path("data").path("tags").path("handled").asString()).isEqualTo("no");

		assertThat(error("get_event_payload", Map.of("event_id", eventId, "keys", List.of("tags", "nope"))))
			.startsWith("The payload has no key 'nope'. Its keys: ")
			.contains("tags", "contexts", "breadcrumbs", "exception");
	}

	@Test
	void getEventPayloadRejectsSomethingThatIsNotAnEventId() {
		assertThat(error("get_event_payload", Map.of("event_id", "not-a-uuid"))).contains("must be a UUID");
		assertThat(error("get_event_payload", Map.of("event_id", UUID.randomUUID().toString())))
			.contains("no Event with id");
	}

	@Test
	void listUptimeMonitorsReportsTheOpenIncidentAndTheChecksBehindIt() {
		JsonNode result = call("list_uptime_monitors", Map.of());

		assertThat(result.path("monitors")).singleElement().satisfies(monitor -> {
			assertThat(monitor.path("id").asLong()).isEqualTo(monitorId);
			assertThat(monitor.path("project_slug").asString()).isEqualTo("shop");
			assertThat(monitor.has("status")).isFalse();
			assertThat(monitor.path("last_check").asString()).isEqualTo("failed");
			assertThat(monitor.path("open_incident").path("last_error").asString()).isEqualTo("connect timed out");
			assertThat(monitor.path("checks_received").asLong()).isEqualTo(10);
			assertThat(monitor.path("checks_failed").asLong()).isEqualTo(3);
			assertThat(monitor.path("successful_checks_pct").asDouble()).isEqualTo(70.0);
			assertThat(monitor.path("days")).isNotEmpty();
		});
	}

	@Test
	void listUptimeMonitorsNamesThePercentageForWhatItActuallyMeasures() {
		JsonNode result = call("list_uptime_monitors", Map.of());

		JsonNode monitor = result.path("monitors").get(0);
		assertThat(monitor.has("uptime_pct")).isFalse();
		assertThat(monitor.has("successful_checks_pct")).isTrue();
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat)
			.contains("share of Uptime Checks that succeeded, not availability"));
	}

	@Test
	void listUptimeMonitorsSaysWhenItReadItsDefaultHistory() {
		JsonNode defaulted = call("list_uptime_monitors", Map.of());
		assertThat(defaulted.propertyNames()).containsExactlyInAnyOrder("window", "monitors", "caveats");
		assertThat(firstDay(defaulted)).isEqualTo(LocalDate.now(ZoneOffset.UTC).minusDays(6));
		assertThat(caveats(defaulted))
			.anySatisfy(caveat -> assertThat(caveat).contains("days was not supplied, so the default of 7 days"));

		JsonNode longest = call("list_uptime_monitors", Map.of("days", 90));
		assertThat(firstDay(longest)).isEqualTo(LocalDate.now(ZoneOffset.UTC).minusDays(89));
		assertThat(caveats(longest)).noneSatisfy(caveat -> assertThat(caveat).contains("days was not supplied"));
	}

	@Test
	void listUptimeMonitorsReadsOnlyTheHistoryItWasAskedFor() {
		JsonNode result = call("list_uptime_monitors", Map.of("days", 1));

		assertThat(firstDay(result)).isEqualTo(LocalDate.now(ZoneOffset.UTC));
		assertThat(result.path("monitors").get(0).path("days")).hasSize(1);
		assertThat(result.path("monitors").get(0).path("checks_received").asLong()).isEqualTo(10);
	}

	private static LocalDate firstDay(JsonNode result) {
		Instant from = Instant.parse(result.path("window").path("from").asString());
		LocalDate day = from.atZone(ZoneOffset.UTC).toLocalDate();
		assertThat(from).isEqualTo(day.atStartOfDay().toInstant(ZoneOffset.UTC));
		assertThat(Instant.parse(result.path("window").path("to").asString())).isBetween(
				Instant.now().minus(Duration.ofMinutes(1)), Instant.now());
		return day;
	}

	@Test
	void listUptimeMonitorsFiltersByProject() {
		JsonNode result = call("list_uptime_monitors", Map.of("project_slugs", List.of("billing")));

		assertThat(result.path("monitors")).isEmpty();
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("No Uptime Monitor matched"));
		assertThat(caveats(call("list_uptime_monitors", Map.of())))
			.noneSatisfy(caveat -> assertThat(caveat).contains("No Uptime Monitor matched"));
	}

	@Test
	void performanceOverviewRanksTransactionGroupsByTheTimeTheyAccountFor() {
		JsonNode result = call("performance_overview", Map.of("project_slugs", List.of("shop")));

		assertThat(result.path("transaction_groups")).singleElement().satisfies(group -> {
			assertThat(group.path("name").asString()).isEqualTo(CHECKOUT);
			assertThat(group.path("op").asString()).isEqualTo("http.server");
			assertThat(group.path("project_slug").asString()).isEqualTo("shop");
			assertThat(group.path("transactions_received").asLong()).isEqualTo(CHECKOUT_TRANSACTIONS);
			assertThat(Instant.parse(group.path("last_transaction_at").asString())).isBefore(Instant.now());
			assertThat(group.has("last_seen")).isFalse();
			assertThat(group.path("p95_ms").asDouble()).isPositive();
			assertThat(group.path("total_ms").asDouble()).isPositive();
		});
		assertThat(result.propertyNames()).containsExactlyInAnyOrder("window", "groups_ranked",
				"groups_below_5_transactions", "more_groups_matched", "transaction_groups", "caveats");
		assertThat(result.path("window").propertyNames()).containsExactlyInAnyOrder("from", "to");
		assertThat(result.path("more_groups_matched").asBoolean()).isFalse();
		assertThat(caveats(result)).noneSatisfy(caveat -> assertThat(caveat).contains("More Transaction Groups matched"))
			.noneSatisfy(caveat -> assertThat(caveat).contains("No Transaction Group is in this result"))
			.noneSatisfy(caveat -> assertThat(caveat).contains("clamped to the 30 days"));
	}

	@Test
	void performanceOverviewHonoursItsLimitAndSaysWhenItCut() {
		JsonNode exactlyEnough = call("performance_overview", Map.of("project_slugs", List.of("shop"), "limit", 1));
		assertThat(exactlyEnough.path("transaction_groups")).hasSize(1);
		assertThat(exactlyEnough.path("more_groups_matched").asBoolean()).isFalse();

		JsonNode both = call("performance_overview", Map.of("from", "P30D", "limit", 5));
		assertThat(both.path("transaction_groups")).extracting(group -> group.path("name").asString())
			.containsExactlyInAnyOrder(CHECKOUT, INVOICE);

		JsonNode cut = call("performance_overview", Map.of("from", "P30D", "limit", 1));
		assertThat(cut.path("transaction_groups")).hasSize(1);
		assertThat(cut.path("groups_ranked").asLong()).isEqualTo(2);
		assertThat(cut.path("more_groups_matched").asBoolean()).isTrue();
		assertThat(caveats(cut)).anySatisfy(caveat -> assertThat(caveat).contains("More Transaction Groups matched"));
	}

	@Test
	void performanceOverviewSaysWhyItFoundNoTransactionGroup() {
		JsonNode result = call("performance_overview", Map.of("project_slugs", List.of("billing")));

		assertThat(result.path("transaction_groups")).isEmpty();
		assertThat(caveats(result))
			.anySatisfy(caveat -> assertThat(caveat).contains("No Transaction Group is in this result"));
	}

	@Test
	void theThirtyDayCapOnTransactionGroupStatisticsIsDisclosed() {
		JsonNode overview = call("performance_overview", Map.of("from", "P60D"));
		assertThat(windowLength(overview)).isEqualTo(Duration.ofDays(30));
		assertThat(caveats(overview)).anySatisfy(caveat -> assertThat(caveat).contains("clamped to the 30 days"));

		JsonNode transactions = call("list_transactions",
				Map.of("project_slug", "shop", "name", CHECKOUT, "op", "http.server", "from", "P60D"));
		assertThat(windowLength(transactions)).isEqualTo(Duration.ofDays(30));
		assertThat(caveats(transactions)).anySatisfy(caveat -> assertThat(caveat).contains("clamped to the 30 days"));
	}

	private static Duration windowLength(JsonNode result) {
		JsonNode window = result.path("window");
		return Duration.between(Instant.parse(window.path("from").asString()),
				Instant.parse(window.path("to").asString()));
	}

	@Test
	void performanceOverviewNarrowsToTheNamesThatContainAText() {
		assertThat(call("performance_overview", Map.of("name_contains", "CHECKOUT")).path("transaction_groups")).hasSize(1);
		assertThat(call("performance_overview", Map.of("name_contains", "invoice")).path("transaction_groups")).isEmpty();
	}

	@Test
	void performanceOverviewDisclosesTheSampleFloorAndTheCardinalityBehindIt() {
		JsonNode result = call("performance_overview", Map.of("project_slugs", List.of("shop")));

		assertThat(result.path("groups_ranked").asLong()).isEqualTo(1);
		assertThat(result.path("groups_below_5_transactions").asLong()).isEqualTo(1);
		assertThat(result.path("transaction_groups")).hasSize(1);
		assertThat(caveats(result))
			.anySatisfy(caveat -> assertThat(caveat).contains("fewer than 5 Transactions").contains("are excluded from this ranking"))
			.anySatisfy(caveat -> assertThat(caveat).contains("never normalized"));
	}

	@Test
	void performanceOverviewCarriesTheSamplingCaveatTheUiBannerCarries() {
		JsonNode result = call("performance_overview", Map.of());

		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat)
			.contains("not the requests served")
			.contains("stores no sample rate"));
	}

	@Test
	void performanceOverviewRanksByEveryOrderItOffersAndRefusesTheRest() {
		for (String sort : List.of("total_ms", "p95_ms", "p50_ms", "transactions_received")) {
			List<Double> ranked = call("performance_overview", Map.of("sort", sort, "from", "P30D")).path("transaction_groups")
				.valueStream()
				.map(group -> group.path(sort).asDouble())
				.toList();
			assertThat(ranked).as(sort).hasSize(2).isSortedAccordingTo(Comparator.reverseOrder());
		}
		assertThat(error("performance_overview", Map.of("sort", "p95"))).contains("sort must be one of", "total_ms", "p95_ms",
				"p50_ms", "transactions_received");
	}

	@Test
	void listTransactionsListsAGroupsMembersSlowestFirstWithTheirTraceIds() {
		JsonNode result = call("list_transactions",
				Map.of("project_slug", "shop", "name", CHECKOUT, "op", "http.server"));

		assertThat(result.path("transactions")).hasSize(CHECKOUT_TRANSACTIONS);
		assertThat(result.propertyNames()).containsExactlyInAnyOrder("window", "project_slug", "name", "op",
				"transactions_in_traces_with_errors", "transactions", "more_transactions_matched", "caveats");
		assertThat(result.path("transactions").get(0).propertyNames()).containsExactlyInAnyOrder("trace_id",
				"environment", "release", "start_ts", "duration_ms", "span_status");
		assertThat(result.path("transactions").get(0).path("span_status").asString()).isEqualTo("internal_error");
		assertThat(result.path("more_transactions_matched").asBoolean()).isFalse();
		List<Double> durations = result.path("transactions")
			.valueStream()
			.map(txn -> txn.path("duration_ms").asDouble())
			.toList();
		assertThat(durations).isSortedAccordingTo(Comparator.reverseOrder());
		assertThat(result.path("transactions").get(0).path("trace_id").asString()).isEqualTo(TRACE_ID);
		assertThat(result.path("transactions").get(0).path("environment").asString()).isEqualTo("prod");
		assertThat(result.path("transactions_in_traces_with_errors").asLong()).isEqualTo(CHECKOUT_TRANSACTIONS);
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat)
			.contains("not the requests served")
			.contains("stores no sample rate"));
	}

	@Test
	void listTransactionsCountsNoErrorsForAGroupWhoseTracesRecordedNone() {
		JsonNode result = call("list_transactions",
				Map.of("project_slug", "shop", "name", RARE, "op", "http.server"));

		assertThat(result.path("transactions")).hasSize(1);
		assertThat(result.path("transactions_in_traces_with_errors").asLong()).isZero();
		assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat).contains("whose Trace recorded"));
	}

	@Test
	void listTransactionsCapsItsPayloadAndSaysTheCutIsNotTheWholeGroup() {
		JsonNode result = call("list_transactions",
				Map.of("project_slug", "shop", "name", CHECKOUT, "op", "http.server", "limit", 2));

		assertThat(result.path("transactions")).hasSize(2);
		assertThat(result.path("more_transactions_matched").asBoolean()).isTrue();
		assertThat(caveats(result))
			.anySatisfy(caveat -> assertThat(caveat).contains("More Transactions matched").contains("slowest 2"));
	}

	@Test
	void listTransactionsSaysNothingWasCutWhenTheLimitHoldsTheWholeGroup() {
		JsonNode result = call("list_transactions", Map.of("project_slug", "shop", "name", CHECKOUT, "op",
				"http.server", "limit", CHECKOUT_TRANSACTIONS));

		assertThat(result.path("transactions")).hasSize(CHECKOUT_TRANSACTIONS);
		assertThat(result.path("more_transactions_matched").asBoolean()).isFalse();
		assertThat(caveats(result)).noneSatisfy(caveat -> assertThat(caveat).contains("More Transactions matched"));
	}

	@Test
	void aNearMissOnTheGroupKeyAnswersEmptyWithTheExactMatchingExplained() {
		for (Map<String, Object> arguments : List.of(
				Map.<String, Object>of("project_slug", "shop", "name", "POST /api/checkout/"),
				Map.<String, Object>of("project_slug", "shop", "name", CHECKOUT))) {
			JsonNode result = call("list_transactions", arguments);

			assertThat(result.path("transactions")).isEmpty();
			assertThat(caveats(result)).anySatisfy(caveat -> assertThat(caveat)
				.contains("No Transaction matched")
				.contains("character-for-character"));
		}
	}

	private JsonNode call(String tool, Map<String, Object> arguments) {
		return client.callTool(token, tool, arguments);
	}

	private String error(String tool, Map<String, Object> arguments) {
		return client.callToolExpectingError(token, tool, arguments);
	}

	private static Map<String, Object> with(Map<String, Object> arguments, String key, Object value) {
		Map<String, Object> combined = new java.util.HashMap<>(arguments);
		combined.put(key, value);
		return combined;
	}

	private static List<String> caveats(JsonNode result) {
		return result.path("caveats").valueStream().map(JsonNode::asString).toList();
	}

	private static JsonNode project(JsonNode result, String slug) {
		return result.path("projects")
			.valueStream()
			.filter(project -> slug.equals(project.path("slug").asString()))
			.findFirst()
			.orElseThrow(() -> new AssertionError("no Project " + slug + " in " + result));
	}

	private long project(String slug, String name, String platform) {
		return jdbc.sql("INSERT INTO project (slug, name, platform) VALUES (?, ?, ?) RETURNING id")
			.param(slug)
			.param(name)
			.param(platform)
			.query(Long.class)
			.single();
	}

	private void seedUptime() {
		monitorId = jdbc.sql("""
				INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, next_check_at)
				VALUES (?, 'prod', 'https://example.invalid/health', 60, now() + interval '1 day') RETURNING id
				""").param(shopId).query(Long.class).single();
		for (int i = 0; i < 10; i++) {
			boolean success = i < 7;
			jdbc.sql("""
					INSERT INTO uptime_check (monitor_id, checked_at, success, status_code, latency_ms, error, failure_kind)
					VALUES (?, greatest(now() - make_interval(mins => ?),
						date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + make_interval(secs => ?)),
						?, ?, 42, ?, ?)
					""")
				.param(monitorId)
				.param(10 - i)
				.param(i)
				.param(success)
				.param(success ? 200 : null)
				.param(success ? null : "connect timed out")
				.param(success ? null : "timeout")
				.update();
		}
		UptimeDailyRollup.rebuild(jdbc);
		jdbc.sql("INSERT INTO uptime_incident (monitor_id, last_error) VALUES (?, 'connect timed out')")
			.param(monitorId)
			.update();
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
				{"module":"dev.demo.CheckoutController","function":"checkout","in_app":true,"lineno":41}]}}]}}"""
			.formatted(hexId(), base, TRACE_ID, ROOT_SPAN, base.minusSeconds(3));
		return envelope("event", event);
	}

	private String transactionEnvelope(String name, String traceId, int durationMillis) {
		Instant start = base.minusMillis(durationMillis);
		String txn = """
				{"type":"transaction","transaction":"%s","platform":"java","environment":"prod",\
				"release":"shop@1.0.0","start_timestamp":%s,"timestamp":%s,\
				"contexts":{"trace":{"trace_id":"%s","span_id":"%s","op":"http.server","status":"internal_error"}},\
				"spans":[{"trace_id":"%s","span_id":"%s","parent_span_id":"%s","op":"db.sql.query",\
				"description":"SELECT * FROM orders WHERE id = ?","start_timestamp":%s,"timestamp":%s,\
				"status":"ok"}]}"""
			.formatted(name, epochSeconds(start), epochSeconds(base), traceId, ROOT_SPAN, traceId, CHILD_SPAN,
					ROOT_SPAN, epochSeconds(start), epochSeconds(base));
		return envelope("transaction", txn);
	}

	private String logEnvelope(String level, String body, String traceId) {
		String payload = """
				{"items":[{"timestamp":%s,"trace_id":"%s","span_id":"%s","level":"%s","severity_number":9,\
				"body":"%s","attributes":{"sentry.environment":{"value":"prod","type":"string"},\
				"sentry.message.template":{"value":"checkout failed for order {}","type":"string"},\
				"sentry.release":{"value":"shop@1.0.0","type":"string"},\
				"order.id":{"value":"4711","type":"string"}}}]}"""
			.formatted(epochSeconds(base.minusSeconds("error".equals(level) ? 1 : 2)), traceId, CHILD_SPAN, level,
					body);
		return "{\"sent_at\":\"" + Instant.now() + "\"}\n"
				+ "{\"type\":\"log\",\"item_count\":1,\"content_type\":\"application/vnd.sentry.items.log+json\",\"length\":"
				+ payload.getBytes(StandardCharsets.UTF_8).length + "}\n" + payload + "\n";
	}

	private String archiveLogEnvelope(String body, int attributes, Instant at) {
		StringBuilder attributeJson = new StringBuilder("\"sentry.environment\":{\"value\":\"prod\",\"type\":\"string\"}");
		for (int i = 0; i < attributes; i++) {
			attributeJson.append(",\"k")
				.append(i)
				.append("\":{\"value\":\"v\",\"type\":\"string\"}");
		}
		String payload = """
				{"items":[{"timestamp":%s,"level":"info","body":"%s","attributes":{%s}}]}"""
			.formatted(epochSeconds(at), body, attributeJson);
		return "{\"sent_at\":\"" + Instant.now() + "\"}\n"
				+ "{\"type\":\"log\",\"item_count\":1,\"content_type\":\"application/vnd.sentry.items.log+json\",\"length\":"
				+ payload.getBytes(StandardCharsets.UTF_8).length + "}\n" + payload + "\n";
	}

	private String archiveTransactionEnvelope(Instant start) {
		String txn = """
				{"type":"transaction","transaction":"%s","platform":"python","environment":"prod",\
				"start_timestamp":%s,"timestamp":%s,\
				"contexts":{"trace":{"trace_id":"%s","span_id":"eeee000000000001","op":"http.server"}}}"""
			.formatted(INVOICE, epochSeconds(start), epochSeconds(start.plusMillis(50)), hexId());
		return envelope("transaction", txn);
	}

	private String envelope(String type, String payload) {
		return "{\"sent_at\":\"" + Instant.now() + "\"}\n" + "{\"type\":\"" + type + "\",\"length\":"
				+ payload.getBytes(StandardCharsets.UTF_8).length + "}\n" + payload + "\n";
	}

	private void postEnvelope(String envelope) {
		postEnvelope(shopId, shopKey, envelope);
	}

	private void postEnvelope(long projectId, String key, String envelope) {
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", "application/x-sentry-envelope");
		ResponseEntity<String> response = client.rest()
			.exchange(client.url("/api/" + projectId + "/envelope/?sentry_key=" + key), HttpMethod.POST,
					new HttpEntity<>(envelope.getBytes(StandardCharsets.UTF_8), headers), String.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
	}

	private <T> T await(String what, java.util.function.Supplier<List<T>> rows) {
		return await(what, rows, 1).get(0);
	}

	private <T> List<T> await(String what, java.util.function.Supplier<List<T>> rows, int expected) {
		Instant deadline = Instant.now().plus(Duration.ofSeconds(20));
		List<T> found = List.of();
		while (Instant.now().isBefore(deadline)) {
			found = rows.get();
			if (found.size() >= expected) {
				return found;
			}
			sleep();
		}
		throw new AssertionError(
				"expected " + expected + " " + what + " within 20s, the pipeline stored " + found.size());
	}

	private void sleep() {
		try {
			Thread.sleep(100);
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
		}
	}

	private static double epochSeconds(Instant instant) {
		return instant.toEpochMilli() / 1000.0;
	}

	private String hexId() {
		return UUID.randomUUID().toString().replace("-", "");
	}

}
