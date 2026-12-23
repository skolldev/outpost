package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import com.zaxxer.hikari.HikariDataSource;
import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.db.PartitionManager;
import dev.outpost.pipeline.LogStore;
import dev.outpost.pipeline.ProcessedLog;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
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
class TuiApiIntegrationTest {

	private static final List<String> ENDPOINTS = List.of("/api/tui/outpost-version", "/api/tui/projects",
			"/api/tui/issues", "/api/tui/environments", "/api/tui/logs");

	private static final Instant NOON = Instant.parse("2026-03-04T12:00:00Z");

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	@Autowired
	PartitionManager partitions;

	@Autowired
	LogStore logs;

	@Autowired
	HikariDataSource connections;

	final HttpTestClient rest = new HttpTestClient();

	String readToken;

	String triageToken;

	long shop;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM log_record").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		jdbc.sql("DELETE FROM api_token").update();
		shop = project("shop", "Shop");
		readToken = ApiTokenRows.insert(jdbc, "tui", ApiTokenService.SCOPE_TELEMETRY_READ);
		triageToken = ApiTokenRows.insert(jdbc, "triage", "telemetry:read,issues:write");
	}

	@Test
	void aTokenWithTelemetryReadOpensEveryEndpoint() {
		for (String endpoint : ENDPOINTS) {
			assertThat(get(endpoint, readToken).getStatusCode()).as(endpoint).isEqualTo(HttpStatus.OK);
		}
	}

	@Test
	void aTokenWithoutTelemetryReadIsForbidden() {
		String uploadToken = ApiTokenRows.insert(jdbc, "ci", ApiTokenService.SCOPE_ARTIFACTS_WRITE);

		for (String endpoint : ENDPOINTS) {
			ResponseEntity<String> refused = get(endpoint, uploadToken);
			assertThat(refused.getStatusCode()).as(endpoint).isEqualTo(HttpStatus.FORBIDDEN);
			assertThat(challenge(refused)).as(endpoint)
				.isEqualTo("Bearer error=\"insufficient_scope\", scope=\"telemetry:read\"");
		}
	}

	@Test
	void aSessionIsRefused() {
		HttpHeaders session = new HttpHeaders();
		session.set(HttpHeaders.COOKIE, TestSessions.login(rest, port, "admin@test.local", "test-password"));

		assertThat(get("/api/internal/issues", session).getStatusCode()).isEqualTo(HttpStatus.OK);
		for (String endpoint : ENDPOINTS) {
			assertThat(get(endpoint, session).getStatusCode()).as(endpoint).isEqualTo(HttpStatus.FORBIDDEN);
		}
	}

	@Test
	void theSameTokenIsStillRefusedOnTheInternalApi() {
		for (String endpoint : List.of("/api/internal/outpost-version", "/api/internal/projects",
				"/api/internal/issues")) {
			assertThat(get(endpoint, readToken).getStatusCode()).as(endpoint).isEqualTo(HttpStatus.UNAUTHORIZED);
		}
	}

	@Test
	void anExpiredTokenIsToldApartFromAnUnknownOne() {
		String expired = ApiTokenRows.insert(jdbc, "old", ApiTokenService.SCOPE_TELEMETRY_READ);
		jdbc.sql("UPDATE api_token SET expires_at = now() - interval '1 minute' WHERE name = 'old'").update();

		ResponseEntity<String> refusedAsExpired = get("/api/tui/issues", expired);
		ResponseEntity<String> refusedAsUnknown = get("/api/tui/issues", "outpost_deadbeef");
		ResponseEntity<String> withoutToken = get("/api/tui/issues", new HttpHeaders());

		assertThat(refusedAsExpired.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(challenge(refusedAsExpired))
			.isEqualTo("Bearer error=\"invalid_token\", error_description=\"The access token expired\"");
		assertThat(refusedAsUnknown.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(challenge(refusedAsUnknown)).isEqualTo("Bearer error=\"invalid_token\"");
		assertThat(withoutToken.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(challenge(withoutToken)).isEqualTo("Bearer");
	}

	@Test
	void theInternalApiSendsNoBearerChallenge() {
		ResponseEntity<String> refused = get("/api/internal/issues", readToken);

		assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(challenge(refused)).isNull();
	}

	@Test
	void servesTheOutpostVersion() {
		assertThat(json("/api/tui/outpost-version").path("outpost_version").asString())
			.matches("\\d+\\.\\d+\\.\\d+\\+dev");
	}

	@Test
	void servesProjectsByName() {
		long admin = project("admin-web", "admin");

		assertThat(json("/api/tui/projects")).isEqualTo(mapper.readTree("""
				[{"id": %d, "slug": "admin-web", "name": "admin"}, {"id": %d, "slug": "shop", "name": "Shop"}]
				""".formatted(admin, shop)));
	}

	@Test
	void servesTheMostRecentlySeenIssuesOfOneStatus() {
		long older = issue("older", "unresolved", NOON.minusSeconds(60));
		long newer = issue("newer", "unresolved", NOON);
		long done = issue("done", "resolved", NOON.plusSeconds(60));

		JsonNode page = json("/api/tui/issues?status=unresolved");

		assertThat(page).isEqualTo(mapper.readTree("""
				{"issues": [
				  {"id": %d, "project_id": %d, "title": "newer", "level": "error", "event_count": 3,
				   "last_seen": "2026-03-04T12:00:00Z"},
				  {"id": %d, "project_id": %d, "title": "older", "level": "error", "event_count": 3,
				   "last_seen": "2026-03-04T11:59:00Z"}],
				 "has_more": false, "can_change_status": false, "newest_issue_id": %d}
				""".formatted(newer, shop, older, shop, done)));
	}

	@Test
	void saysWhenThereAreMoreIssuesThanItServes() {
		for (int i = 0; i < IssueController.PAGE_SIZE; i++) {
			issue("issue " + i, "unresolved", NOON.minusSeconds(i));
		}
		JsonNode full = json("/api/tui/issues?status=unresolved");
		issue("one too many", "unresolved", NOON.minusSeconds(IssueController.PAGE_SIZE));
		JsonNode overfull = json("/api/tui/issues?status=unresolved");

		assertThat(full.path("issues")).hasSize(IssueController.PAGE_SIZE);
		assertThat(full.path("has_more").asBoolean()).isFalse();
		assertThat(overfull.path("issues")).isEqualTo(full.path("issues"));
		assertThat(overfull.path("has_more").asBoolean()).isTrue();
	}

	@Test
	void peeksAtAnIssueThroughItsLatestEvent() {
		long id = issue("IllegalStateException: no stock", "unresolved", NOON);
		jdbc.sql("UPDATE issue SET culprit = 'CartService.add', first_seen = ?, users_affected = 2 WHERE id = ?")
			.params(Timestamp.from(NOON.minusSeconds(3600)), id)
			.update();
		seenIn(id, "staging");
		seenIn(id, "production");
		event(id, NOON.minusSeconds(60), "shop@1", "0af7651916cd43dd8448eb211c80319c", "{}");
		event(id, NOON, "shop@2", "4bf92f3577b34da6a3ce929d0e0e4736", """
				{"exception": {"values": [
				  {"type": "SQLException", "value": "deadlock",
				   "stacktrace": {"frames": [{"filename": "Pool.java", "lineno": 9, "in_app": true}]}},
				  {"type": "IllegalStateException", "value": "no stock\\nfor sku 7", "stacktrace": {"frames": [
				    {"filename": "Main.java", "lineno": 1, "in_app": true},
				    {"filename": "Controller.java", "lineno": 2, "in_app": true},
				    {"abs_path": "/srv/app/cart.py", "lineno": 3, "in_app": true},
				    {"filename": "Proxy.java", "lineno": 4, "in_app": false},
				    {"filename": "Native.java", "in_app": true},
				    {"filename": "Objects.java", "lineno": 5}]}}]}}
				""");

		assertThat(json("/api/tui/issues/" + id)).isEqualTo(mapper.readTree("""
				{"id": %d, "message": "IllegalStateException: no stock\\nfor sku 7", "culprit": "CartService.add",
				 "event_count": 3, "users_affected": 2,
				 "first_seen": "2026-03-04T11:00:00Z", "last_seen": "2026-03-04T12:00:00Z",
				 "environments": ["production", "staging"], "release": "shop@2",
				 "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",
				 "in_app_frames": [{"file": "Native.java", "line": null}, {"file": "/srv/app/cart.py", "line": 3},
				   {"file": "Controller.java", "line": 2}]}
				""".formatted(id)));
	}

	@Test
	void peeksAtTheCauseWhenOnlyTheCauseHasInAppFrames() {
		long id = issue("wrapped", "unresolved", NOON);
		event(id, NOON, null, null, """
				{"exception": {"values": [
				  {"type": "Cause", "stacktrace": {"frames": [{"filename": "src/pay.ts", "lineno": 12, "in_app": true}]}},
				  {"type": "Wrapper", "stacktrace": {"frames": [{"filename": "lib.js", "lineno": 1, "in_app": false}]}}]}}
				""");

		JsonNode peek = json("/api/tui/issues/" + id);

		assertThat(peek.path("message").asString()).isEqualTo("Wrapper");
		assertThat(peek.path("in_app_frames")).isEqualTo(mapper.readTree("[{\"file\": \"src/pay.ts\", \"line\": 12}]"));
	}

	@Test
	void peeksAtAnExceptionSentAsABareArray() {
		long id = issue("<unlabeled event: error>", "unresolved", NOON);
		event(id, NOON, null, null, """
				{"exception": [
				  {"type": "*errors.errorString", "value": "no stock"},
				  {"type": "*fmt.wrapError", "value": "checkout: no stock", "stacktrace": {"frames": [
				    {"module": "main", "function": "main", "abs_path": "/srv/shop/main.go", "lineno": 19, "in_app": true}]}}]}
				""");

		JsonNode peek = json("/api/tui/issues/" + id);

		assertThat(peek.path("message").asString()).isEqualTo("*fmt.wrapError: checkout: no stock");
		assertThat(peek.path("in_app_frames"))
			.isEqualTo(mapper.readTree("[{\"file\": \"/srv/shop/main.go\", \"line\": 19}]"));
	}

	@Test
	void peeksAtAnEventWithoutTheFramesAndFieldsItCannotRead() {
		long id = issue("wrapped", "unresolved", NOON);
		event(id, NOON, null, null, """
				{"exception": {"values": [
				  {"type": "Cause", "stacktrace": {"frames": [
				    {"filename": "a.ts", "lineno": 1e30, "in_app": true},
				    {"filename": ["b.ts"], "module": "b", "lineno": 3000000000, "in_app": true},
				    {"filename": "c.ts", "lineno": 3, "in_app": "yes"},
				    {"filename": "d.ts", "lineno": 4, "in_app": 0.5}]}},
				  {"type": ["Wrapper"], "value": "failed", "stacktrace": {"frames": {"0": {"filename": "lib.js", "in_app": true}}}}]}}
				""");

		JsonNode peek = json("/api/tui/issues/" + id);

		assertThat(peek.path("message").asString()).isEqualTo("failed");
		assertThat(peek.path("in_app_frames")).isEqualTo(mapper.readTree(
				"[{\"file\": \"b\", \"line\": 3000000000}, {\"file\": \"a.ts\", \"line\": null}]"));
	}

	@Test
	void peeksAtAnIssueWithoutAnException() {
		long id = issue("Payment prov…", "unresolved", NOON);
		event(id, NOON, " ", " ", "{}");
		jdbc.sql("UPDATE event SET message = 'Payment provider is slow' WHERE issue_id = ?").param(id).update();

		JsonNode peek = json("/api/tui/issues/" + id);

		assertThat(peek.path("message").asString()).isEqualTo("Payment provider is slow");
		assertThat(peek.path("in_app_frames")).isEmpty();
		assertThat(peek.path("release").isNull()).isTrue();
		assertThat(peek.path("trace_id").isNull()).isTrue();
	}

	@Test
	void peeksAtAMutedIssueWhoseEventsAreGone() {
		long id = issue("noise", "muted", NOON);

		JsonNode peek = json("/api/tui/issues/" + id);

		assertThat(peek.path("message").asString()).isEqualTo("noise");
		assertThat(peek.path("in_app_frames").isArray()).isTrue();
		assertThat(peek.path("in_app_frames")).isEmpty();
	}

	@Test
	void hasNoPeekOfAnUnknownIssue() {
		assertThat(get("/api/tui/issues/999999999", readToken).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void saysWhetherTheTokenMayChangeIssueStatus() {
		assertThat(json("/api/tui/issues").path("can_change_status").booleanValue()).isFalse();
		assertThat(mapper.readTree(get("/api/tui/issues", triageToken).getBody())
			.path("can_change_status")
			.booleanValue()).isTrue();
	}

	@Test
	void changesTheStatusAndSaysWhatItWasBefore() {
		long id = issue("boom", "unresolved", NOON);

		ResponseEntity<String> muted = patch(id, triageToken, "{\"status\": \"muted\"}");
		ResponseEntity<String> resolved = patch(id, triageToken, "{\"status\": \"resolved\"}");

		assertThat(muted.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(mapper.readTree(muted.getBody())).isEqualTo(mapper.readTree("""
				{"status": "muted", "previous_status": "unresolved"}
				"""));
		assertThat(mapper.readTree(resolved.getBody()).path("previous_status").asString()).isEqualTo("muted");
		assertThat(statusOf(id)).isEqualTo("resolved");
	}

	@Test
	void changingStatusNeedsBothScopes() {
		long id = issue("boom", "unresolved", NOON);
		String writeOnly = ApiTokenRows.insert(jdbc, "write-only", "issues:write");

		for (String token : List.of(readToken, writeOnly)) {
			ResponseEntity<String> refused = patch(id, token, "{\"status\": \"resolved\"}");
			assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
			assertThat(challenge(refused))
				.isEqualTo("Bearer error=\"insufficient_scope\", scope=\"telemetry:read issues:write\"");
		}
		assertThat(get("/api/tui/issues", writeOnly).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(statusOf(id)).isEqualTo("unresolved");
	}

	@Test
	void refusesToTouchDroppingNewEvents() {
		long id = issue("boom", "muted", NOON);

		for (String body : List.of("{\"status\": \"muted\", \"drops_new_events\": true}",
				"{\"drops_new_events\": true}", "{\"status\": \"muted\", \"drops_new_events\": null}")) {
			ResponseEntity<String> refused = patch(id, triageToken, body);
			assertThat(refused.getStatusCode()).as(body).isEqualTo(HttpStatus.BAD_REQUEST);
			assertThat(refused.getBody()).as(body).contains("drops_new_events");
		}
		assertThat(jdbc.sql("SELECT drops_new_events FROM issue WHERE id = ?").param(id).query(Boolean.class).single())
			.isFalse();
	}

	@Test
	void refusesAnUnknownStatusAndAnUnknownIssue() {
		long id = issue("boom", "unresolved", NOON);

		for (String body : List.of("{\"status\": \"gone\"}", "{\"status\": 1}", "{}")) {
			assertThat(patch(id, triageToken, body).getStatusCode()).as(body).isEqualTo(HttpStatus.BAD_REQUEST);
		}
		assertThat(patch(999999999, triageToken, "{\"status\": \"resolved\"}").getStatusCode())
			.isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(statusOf(id)).isEqualTo("unresolved");
	}

	@Test
	void issuesWriteChangesNothingOnAnyOtherSurface() {
		long id = issue("boom", "unresolved", NOON);
		String body = "{\"status\": \"resolved\"}";

		assertThat(patch("/api/internal/issues/" + id, triageToken, body).getStatusCode())
			.isEqualTo(HttpStatus.UNAUTHORIZED);
		for (String path : List.of("/api/agent/issues/" + id, "/mcp/issues/" + id)) {
			assertThat(patch(path, triageToken, body).getStatusCode().is4xxClientError()).as(path).isTrue();
		}
		assertThat(statusOf(id)).isEqualTo("unresolved");
	}

	@Test
	void issuesWriteAloneOpensNeitherTheAgentApiNorMcp() {
		String writeOnly = ApiTokenRows.insert(jdbc, "write-only", "issues:write");

		assertThat(get("/api/agent", triageToken).getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(get("/api/agent", writeOnly).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(get("/mcp", writeOnly).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
	}

	@Test
	void narrowsIssuesToProjectsAndEnvironments() {
		long blog = project("blog", "Blog");
		long inShop = issue("shop", "unresolved", NOON);
		long inBlog = issue(blog, "blog", "unresolved", NOON.minusSeconds(1));
		seenIn(inShop, "production");
		seenIn(inBlog, "staging");

		assertThat(issueIds("")).containsExactly(inShop, inBlog);
		assertThat(issueIds("&project=" + blog)).containsExactly(inBlog);
		assertThat(issueIds("&project=" + blog + "&project=" + shop)).containsExactly(inShop, inBlog);
		assertThat(issueIds("&environment=production")).containsExactly(inShop);
		assertThat(issueIds("&project=" + blog + "&environment=production")).isEmpty();
	}

	@Test
	void namesTheNewestIssueWhateverTheFilter() {
		assertThat(json("/api/tui/issues").path("newest_issue_id").longValue()).isZero();

		issue("older", "unresolved", NOON);
		long newest = issue("newest", "muted", NOON.minusSeconds(60));

		assertThat(json("/api/tui/issues?status=unresolved&project=999999").path("newest_issue_id").longValue())
			.isEqualTo(newest);
	}

	@Test
	void offersTheEnvironmentNamesTheWebAppWouldAndSaysWhichExist() {
		long blog = project("blog", "Blog");
		project("empty", "Empty");
		environment(shop, "production");
		environment(shop, "staging");
		environment(blog, "production");
		environment(blog, "dev");

		assertThat(json("/api/tui/environments")).isEqualTo(mapper.readTree("""
				{"shared": ["production"], "existing": ["dev", "production", "staging"]}
				"""));
		assertThat(json("/api/tui/environments?project=" + shop)).isEqualTo(mapper.readTree("""
				{"shared": ["production", "staging"], "existing": ["production", "staging"]}
				"""));
		assertThat(json("/api/tui/environments?project=" + shop + "&project=" + blog)).isEqualTo(mapper.readTree("""
				{"shared": ["production"], "existing": ["dev", "production", "staging"]}
				"""));
	}

	@Test
	@Timeout(20)
	void everyEndpointGivesItsDatabaseConnectionBack() {
		for (String endpoint : ENDPOINTS) {
			for (int call = 0; call <= connections.getMaximumPoolSize(); call++) {
				assertThat(get(endpoint, readToken).getStatusCode()).as(endpoint).isEqualTo(HttpStatus.OK);
			}
		}
	}

	@Test
	void servesTheMostRecentLogRecordsNewestFirst() {
		Instant now = Instant.parse(Instant.now().toString().substring(0, 19) + "Z");
		ProcessedLog older = logRecord(shop, "production", "warn", "slow", now.minusSeconds(60));
		ProcessedLog newer = new ProcessedLog(UUID.randomUUID(), shop, "staging", "shop@1", now,
				"4bf92f3577b34da6a3ce929d0e0e4736", "b0e6f15b45c36285", "error", 17, "boom",
				mapper.readTree("{\"cart.size\": 3}"));
		logs.store(List.of(newer, older));

		assertThat(json("/api/tui/logs")).isEqualTo(mapper.readTree("""
				{"logs": [
				  {"id": "%s", "project_id": %d, "environment": "staging", "release": "shop@1", "timestamp": "%s",
				   "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736", "span_id": "b0e6f15b45c36285", "level": "error",
				   "severity_number": 17, "body": "boom", "attributes": {"cart.size": 3}},
				  {"id": "%s", "project_id": %d, "environment": "production", "release": null, "timestamp": "%s",
				   "trace_id": null, "span_id": null, "level": "warn", "severity_number": null, "body": "slow",
				   "attributes": {}}],
				 "has_more": false}
				""".formatted(newer.id(), shop, now, older.id(), shop, now.minusSeconds(60))));
	}

	@Test
	void servesOnePageOfLogRecordsAndSaysWhenThereAreMore() {
		Instant now = Instant.now();
		logs.store(IntStream.range(0, LogController.PAGE_SIZE)
			.mapToObj(i -> logRecord(shop, "production", "info", "record " + i, now.minusSeconds(i)))
			.toList());
		JsonNode full = json("/api/tui/logs");
		logs.store(List.of(logRecord(shop, "production", "info", "one too many", now.minusSeconds(3600))));
		JsonNode overfull = json("/api/tui/logs");

		assertThat(full.path("logs")).hasSize(LogController.PAGE_SIZE);
		assertThat(full.path("has_more").booleanValue()).isFalse();
		assertThat(overfull.path("logs")).isEqualTo(full.path("logs"));
		assertThat(overfull.path("has_more").booleanValue()).isTrue();
	}

	@Test
	void recentLogRecordsReachBackOneWeek() {
		Instant now = Instant.now();
		logs.store(List.of(logRecord(shop, "production", "warn", "six days", now.minus(Duration.ofDays(6))),
				logRecord(shop, "production", "warn", "eight days", now.minus(Duration.ofDays(8)))));

		assertThat(bodies("")).containsExactly("six days");
	}

	@Test
	void narrowsLogRecordsByProjectEnvironmentLevelAndText() {
		long blog = project("blog", "Blog");
		Instant now = Instant.now();
		logs.store(List.of(logRecord(shop, "production", "error", "Payment failed", now),
				logRecord(shop, "staging", "warn", "Payment is slow", now.minusSeconds(1)),
				logRecord(blog, "production", "info", "Post saved", now.minusSeconds(2))));

		assertThat(bodies("")).containsExactly("Payment failed", "Payment is slow", "Post saved");
		assertThat(bodies("?project=" + blog)).containsExactly("Post saved");
		assertThat(bodies("?environment=production")).containsExactly("Payment failed", "Post saved");
		assertThat(bodies("?level=warn&level=info")).containsExactly("Payment is slow", "Post saved");
		assertThat(bodies("?query=payment")).containsExactly("Payment failed", "Payment is slow");
	}

	@Test
	@Timeout(30)
	void theLiveTailSendsOnlyMatchingRecordsShapedLikeTheRecentOnes() throws Exception {
		long blog = project("blog", "Blog");
		Instant now = Instant.now();
		ProcessedLog match = logRecord(shop, "production", "error", "Payment failed", now);

		HttpResponse<InputStream> tail = tail(
				"&project=" + shop + "&environment=production&level=error&query=payment", readToken);
		assertThat(tail.statusCode()).isEqualTo(200);
		assertThat(tail.headers().firstValue("Content-Type")).hasValueSatisfying(
				type -> assertThat(type).startsWith("text/event-stream"));
		logs.store(List.of(logRecord(blog, "production", "error", "Payment failed", now),
				logRecord(shop, "staging", "error", "Payment failed", now),
				logRecord(shop, "production", "warn", "Payment failed", now),
				logRecord(shop, "production", "error", "Cart failed", now), match));

		try (BufferedReader lines = new BufferedReader(
				new InputStreamReader(tail.body(), StandardCharsets.UTF_8))) {
			String data = lines.lines().filter(line -> line.startsWith("data:")).findFirst().orElseThrow();
			JsonNode sent = mapper.readTree(data.substring("data:".length()));
			assertThat(sent.path("id").asString()).isEqualTo(match.id().toString());
			assertThat(sent.propertyNames())
				.containsExactlyInAnyOrderElementsOf(json("/api/tui/logs").path("logs").path(0).propertyNames());
		}
	}

	@Test
	void theLiveTailNeedsTelemetryRead() throws Exception {
		String uploadToken = ApiTokenRows.insert(jdbc, "ci", ApiTokenService.SCOPE_ARTIFACTS_WRITE);

		assertThat(tail("", uploadToken).statusCode()).isEqualTo(403);
		assertThat(tail("", "outpost_deadbeef").statusCode()).isEqualTo(401);
	}

	private HttpResponse<InputStream> tail(String filter, String token) throws Exception {
		return HttpClient.newHttpClient()
			.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/tui/logs?live=true" + filter))
				.header("Authorization", "Bearer " + token)
				.build(), HttpResponse.BodyHandlers.ofInputStream());
	}

	private ProcessedLog logRecord(long projectId, String environment, String level, String body, Instant timestamp) {
		return new ProcessedLog(UUID.randomUUID(), projectId, environment, null, timestamp, null, null, level, null,
				body, mapper.createObjectNode());
	}

	private List<String> bodies(String filter) {
		return json("/api/tui/logs" + filter).path("logs").valueStream().map(record -> record.path("body").asString()).toList();
	}

	private List<Long> issueIds(String filter) {
		return json("/api/tui/issues?status=unresolved" + filter).path("issues")
			.valueStream()
			.map(issue -> issue.path("id").longValue())
			.toList();
	}

	private void environment(long projectId, String name) {
		jdbc.sql("INSERT INTO environment (project_id, name) VALUES (?, ?)").params(projectId, name).update();
	}

	private String statusOf(long issueId) {
		return jdbc.sql("SELECT status FROM issue WHERE id = ?").param(issueId).query(String.class).single();
	}

	private ResponseEntity<String> patch(long issueId, String token, String body) {
		return patch("/api/tui/issues/" + issueId, token, body);
	}

	private ResponseEntity<String> patch(String path, String token, String body) {
		HttpHeaders headers = new HttpHeaders();
		headers.setBearerAuth(token);
		headers.setContentType(MediaType.APPLICATION_JSON);
		return rest.exchange("http://localhost:" + port + path, HttpMethod.PATCH, new HttpEntity<>(body, headers),
				String.class);
	}

	private void seenIn(long issueId, String environment) {
		jdbc.sql("""
				INSERT INTO issue_env_stats (issue_id, environment, event_count, last_seen) VALUES (?, ?, 1, ?)
				""").params(issueId, environment, Timestamp.from(NOON)).update();
	}

	private void event(long issueId, Instant timestamp, String release, String traceId, String data) {
		partitions.ensurePartition(PartitionManager.EVENT, timestamp);
		jdbc.sql("""
				INSERT INTO event (id, project_id, issue_id, environment, release, "timestamp", trace_id, level, data,
				                   symbolication_status)
				VALUES (gen_random_uuid(), ?, ?, 'production', ?, ?, ?, 'error', ?::jsonb, 'none')
				""").params(Arrays.asList(shop, issueId, release, Timestamp.from(timestamp), traceId, data)).update();
	}

	private long project(String slug, String name) {
		return jdbc.sql("INSERT INTO project (slug, name, platform) VALUES (?, ?, 'java') RETURNING id")
			.params(slug, name)
			.query(Long.class)
			.single();
	}

	private long issue(String title, String status, Instant lastSeen) {
		return issue(shop, title, status, lastSeen);
	}

	private long issue(long projectId, String title, String status, Instant lastSeen) {
		return jdbc.sql("""
				INSERT INTO issue (project_id, fingerprint, title, level, status, first_seen, last_seen, event_count)
				VALUES (?, ?, ?, 'error', ?, ?, ?, 3) RETURNING id
				""")
			.params(projectId, title, title, status, Timestamp.from(lastSeen), Timestamp.from(lastSeen))
			.query(Long.class)
			.single();
	}

	private JsonNode json(String path) {
		ResponseEntity<String> response = get(path, readToken);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return mapper.readTree(response.getBody());
	}

	private ResponseEntity<String> get(String path, String token) {
		HttpHeaders headers = new HttpHeaders();
		headers.setBearerAuth(token);
		return get(path, headers);
	}

	private ResponseEntity<String> get(String path, HttpHeaders headers) {
		return rest.exchange("http://localhost:" + port + path, HttpMethod.GET, new HttpEntity<>(headers),
				String.class);
	}

	private static String challenge(ResponseEntity<String> response) {
		return response.getHeaders().getFirst(HttpHeaders.WWW_AUTHENTICATE);
	}

}
