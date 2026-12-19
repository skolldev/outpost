package dev.outpost.notifications;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.HttpTestClient;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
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
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@ExtendWith(OutputCaptureExtension.class)
class NotificationDeliveryIntegrationTest {

	private record Received(String path, String body) {
	}

	private record HistoryRow(String status, String errorDetail) {
	}

	private static final Set<String> TERMINAL_STATUSES = Set.of("sent", "failed", "suppressed");

	private static final Duration ASYNC_DEADLINE_UNDER_PARALLEL_FORKS = Duration.ofSeconds(30);

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	NotificationService notifications;

	@Autowired
	DataSource dataSource;

	final HttpTestClient rest = new HttpTestClient();

	long projectId;
	String publicKey;
	HttpServer stub;
	final CopyOnWriteArrayList<Received> received = new CopyOnWriteArrayList<>();

	@BeforeEach
	void setUp() throws IOException {
		jdbc.sql("DELETE FROM notification_history").update();
		jdbc.sql("DELETE FROM notification_channel").update();
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES ('demo', 'Demo') RETURNING id")
			.query(Long.class)
			.single();
		publicKey = "0123456789abcdef0123456789abcdef";
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)")
			.param(projectId)
			.param(publicKey)
			.update();

		stub = HttpServer.create(new InetSocketAddress(0), 0);
		stub.createContext("/hook", exchange -> {
			String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
			received.add(new Received(exchange.getRequestURI().getPath(), body));
			exchange.sendResponseHeaders(200, -1);
			exchange.close();
		});
		stub.createContext("/control", exchange -> {
			received.add(new Received(exchange.getRequestURI().getPath(), ""));
			exchange.sendResponseHeaders(200, -1);
			exchange.close();
		});
		stub.createContext("/dead", exchange -> {
			received.add(new Received(exchange.getRequestURI().getPath(), ""));
			exchange.sendResponseHeaders(500, -1);
			exchange.close();
		});
		stub.start();
	}

	@AfterEach
	void tearDown() {
		if (stub != null) {
			stub.stop(0);
		}
	}

	@Test
	void firstEventOfAFingerprintFiresExactlyOnce() {
		long channelId = createChannel("generic_json", hookUrl("/hook"), true, "{new_issue}", "{}", "{}");

		postEnvelope(jsEventEnvelope("prod", "t.handleClick"));
		awaitHistoryStatus(channelId, "sent");
		Received delivery = deliveredTo("/hook");

		Map<String, Object> payload = json(delivery.body());
		assertThat(payload.get("version")).isEqualTo(1);
		assertThat(payload.get("type")).isEqualTo("new_issue");
		assertThat(cast(payload.get("project")).get("id")).isEqualTo((int) projectId);
		Map<String, Object> issue = cast(payload.get("issue"));
		assertThat(issue.get("title")).asString().startsWith("TypeError");
		assertThat(issue.get("environment")).isEqualTo("prod");
		assertThat(issue.get("link")).asString().endsWith("/issues/" + issue.get("id"));
	}

	@Test
	void secondEventOfSameFingerprintDoesNotFire() {
		long channelId = createChannel("generic_json", hookUrl("/hook"), true, "{new_issue}", "{}", "{}");

		postEnvelope(jsEventEnvelope("prod", "t.handleClick"));
		awaitHistoryStatus(channelId, "sent");
		postEnvelope(jsEventEnvelope("prod", "t.handleClick"));

		awaitIssueEventCount(2);
		assertThat(received.stream().filter(r -> r.path().equals("/hook"))).hasSize(1);
		assertThat(historyCount()).isEqualTo(1);
	}

	@Test
	void projectFilterExcludesOtherProjects() {
		long otherProject = jdbc.sql("INSERT INTO project (slug, name) VALUES ('other', 'Other') RETURNING id")
			.query(Long.class)
			.single();
		long channelId = createChannel("generic_json", hookUrl("/hook"), true, "{new_issue}", "{" + otherProject + "}",
				"{}");

		long controlId = createControlChannel();
		postEnvelope(jsEventEnvelope("prod", "t.handleClick"));

		awaitHistoryStatus(controlId, "sent");
		assertThat(received.stream().filter(r -> r.path().equals("/hook"))).isEmpty();
		assertThat(historyCount(channelId)).isZero();
	}

	@Test
	void environmentFilterExcludesOtherEnvironments() {
		long channelId = createChannel("generic_json", hookUrl("/hook"), true, "{new_issue}", "{}", "{staging}");

		long controlId = createControlChannel();
		postEnvelope(jsEventEnvelope("prod", "t.handleClick"));

		awaitHistoryStatus(controlId, "sent");
		assertThat(received.stream().filter(r -> r.path().equals("/hook"))).isEmpty();
		assertThat(historyCount(channelId)).isZero();
	}

	@Test
	void environmentFilterMatchesListedEnvironment() {
		long channelId = createChannel("generic_json", hookUrl("/hook"), true, "{new_issue}", "{}", "{staging,prod}");

		postEnvelope(jsEventEnvelope("prod", "t.handleClick"));

		awaitHistoryStatus(channelId, "sent");
		deliveredTo("/hook");
	}

	@Test
	void disabledChannelDoesNotFire() {
		long channelId = createChannel("generic_json", hookUrl("/hook"), false, "{new_issue}", "{}", "{}");

		long controlId = createControlChannel();
		postEnvelope(jsEventEnvelope("prod", "t.handleClick"));

		awaitHistoryStatus(controlId, "sent");
		assertThat(received.stream().filter(r -> r.path().equals("/hook"))).isEmpty();
		assertThat(historyCount(channelId)).isZero();
	}

	@Test
	void deadReceiverRecordsFailedRowAfterRetries(CapturedOutput output) {
		long channelId = createChannel("generic_json", hookUrl("/dead"), true, "{new_issue}", "{}", "{}");

		postEnvelope(jsEventEnvelope("prod", "t.handleClick"));
		awaitHistoryStatus(channelId, "failed");

		assertThat(received.stream().filter(r -> r.path().equals("/dead")).count()).isEqualTo(3);
		String error = jdbc.sql("SELECT error_detail FROM notification_history WHERE channel_id = ?")
			.param(channelId)
			.query(String.class)
			.single();
		assertThat(error).contains("HTTP 500");
		assertThat(output.getAll()).contains("notification given up: channel " + channelId)
			.contains("3 attempts")
			.contains("cause HTTP 500")
			.doesNotContain("/dead");
	}

	@Test
	void floodBeyondTheCapDeliversTenAndSuppressesTheRest(CapturedOutput output) {
		long channelId = createChannel("generic_json", hookUrl("/hook"), true, "{new_issue}", "{}", "{}");

		int flood = 15;
		for (int i = 0; i < flood; i++) {
			postEnvelope(jsEventEnvelope("prod", "flood.fn" + i));
		}

		awaitStatusCount(channelId, "suppressed", flood - 10);
		awaitStatusCount(channelId, "sent", 10);
		assertThat(statusCount(channelId, "pending")).isZero();
		assertThat(received.stream().filter(r -> r.path().equals("/hook")).count()).isEqualTo(10);

		String reason = jdbc.sql(
				"SELECT error_detail FROM notification_history WHERE channel_id = ? AND status = 'suppressed' LIMIT 1")
			.param(channelId)
			.query(String.class)
			.single();
		assertThat(reason).contains("rate limit");
		assertThat(awaitLines(output, "notifications suppressed for channel " + channelId + ":")).isEqualTo(1);
	}

	private static long awaitLines(CapturedOutput output, String text) {
		Instant deadline = Instant.now().plus(ASYNC_DEADLINE_UNDER_PARALLEL_FORKS);
		while (!output.getAll().contains(text) && Instant.now().isBefore(deadline)) {
			sleep(50);
		}
		return output.getAll().lines().filter(line -> line.contains(text)).count();
	}

	@Test
	void deliveriesRacingForTheLastSlotUnderTheCapDeliverOnlyOne() throws SQLException {
		long channelId = createChannel("generic_json", hookUrl("/hook"), true, "{new_issue}", "{}", "{}");
		int alreadySent = NotificationService.RATE_CAP_PER_MINUTE - 1;
		for (int i = 0; i < alreadySent; i++) {
			jdbc.sql("""
					INSERT INTO notification_history (channel_id, trigger_type, status, summary)
					VALUES (?, 'new_issue', 'sent', 'earlier')
					""").param(channelId).update();
		}

		int racing = 20;
		try (Connection historyInsertGate = dataSource.getConnection()) {
			historyInsertGate.setAutoCommit(false);
			try (Statement statement = historyInsertGate.createStatement()) {
				statement.execute("LOCK TABLE notification_history IN SHARE ROW EXCLUSIVE MODE");
			}
			for (int i = 0; i < racing; i++) {
				notifications.publish(new NotificationOccurrence.NewIssue(projectId, i + 1, "Race " + i, "race.fn" + i,
						"prod", Instant.now()));
			}
			awaitDeliveriesBlockedOnLocks(historyInsertGate, 2);
			historyInsertGate.rollback();
		}

		awaitSettledCount(channelId, alreadySent + racing);
		assertThat(statusCount(channelId, "sent")).isEqualTo(NotificationService.RATE_CAP_PER_MINUTE);
		assertThat(received.stream().filter(r -> r.path().equals("/hook")).count()).isEqualTo(1);
	}

	@Test
	void rateCapIsPerChannelSoOneFloodedChannelDoesNotSuppressAnother() {
		long channelA = createChannel("generic_json", hookUrl("/hook"), true, "{new_issue}", "{}", "{}");
		long channelB = createChannel("generic_json", hookUrl("/hook"), true, "{new_issue}", "{}", "{}");

		int flood = 15;
		for (int i = 0; i < flood; i++) {
			postEnvelope(jsEventEnvelope("prod", "flood.fn" + i));
		}

		for (long channelId : new long[] { channelA, channelB }) {
			awaitStatusCount(channelId, "sent", 10);
			awaitStatusCount(channelId, "suppressed", flood - 10);
			assertThat(statusCount(channelId, "pending")).isZero();
		}
	}

	private long createChannel(String type, String url, boolean enabled, String triggers, String projectFilter,
			String environmentFilter) {
		return jdbc.sql("""
				INSERT INTO notification_channel (name, type, url, enabled, triggers, project_filter, environment_filter)
				VALUES (?, ?, ?, ?, ?::text[], ?::bigint[], ?::text[])
				RETURNING id
				""")
			.param("ch-" + UUID.randomUUID())
			.param(type)
			.param(url)
			.param(enabled)
			.param(triggers)
			.param(projectFilter)
			.param(environmentFilter)
			.query(Long.class)
			.single();
	}

	private long createControlChannel() {
		return createChannel("generic_json", hookUrl("/control"), true, "{new_issue}", "{}", "{}");
	}

	private String hookUrl(String path) {
		return "http://localhost:" + stub.getAddress().getPort() + path;
	}

	private Received deliveredTo(String path) {
		return received.stream()
			.filter(r -> r.path().equals(path))
			.findFirst()
			.orElseThrow(() -> new AssertionError("history says sent but no delivery to " + path + " arrived"));
	}

	private void awaitHistoryStatus(long channelId, String status) {
		Instant deadline = Instant.now().plus(ASYNC_DEADLINE_UNDER_PARALLEL_FORKS);
		while (Instant.now().isBefore(deadline)) {
			HistoryRow latest = jdbc
				.sql("SELECT status, error_detail FROM notification_history WHERE channel_id = ? ORDER BY id DESC LIMIT 1")
				.param(channelId)
				.query((rs, i) -> new HistoryRow(rs.getString("status"), rs.getString("error_detail")))
				.optional()
				.orElse(null);
			if (latest != null && status.equals(latest.status())) {
				return;
			}
			if (latest != null && TERMINAL_STATUSES.contains(latest.status())) {
				throw new AssertionError("history row for channel " + channelId + " ended " + latest.status()
						+ " instead of " + status + ": " + latest.errorDetail());
			}
			sleep(100);
		}
		throw new AssertionError("history row for channel " + channelId + " never reached " + status);
	}

	private void awaitIssueEventCount(int expected) {
		Instant deadline = Instant.now().plus(ASYNC_DEADLINE_UNDER_PARALLEL_FORKS);
		int actual = 0;
		while (Instant.now().isBefore(deadline)) {
			actual = jdbc.sql("SELECT coalesce(sum(event_count), 0) FROM issue WHERE project_id = ?")
				.param(projectId)
				.query(Integer.class)
				.single();
			if (actual >= expected) {
				return;
			}
			sleep(100);
		}
		throw new AssertionError("issues of project " + projectId + " counted only " + actual + " events, expected "
				+ expected);
	}

	private int historyCount(long channelId) {
		return jdbc.sql("SELECT count(*) FROM notification_history WHERE channel_id = ?")
			.param(channelId)
			.query(Integer.class)
			.single();
	}

	private int historyCount() {
		return jdbc.sql("SELECT count(*) FROM notification_history").query(Integer.class).single();
	}

	private int statusCount(long channelId, String status) {
		return jdbc.sql("SELECT count(*) FROM notification_history WHERE channel_id = ? AND status = ?")
			.param(channelId)
			.param(status)
			.query(Integer.class)
			.single();
	}

	private void awaitStatusCount(long channelId, String status, int expected) {
		Instant deadline = Instant.now().plus(ASYNC_DEADLINE_UNDER_PARALLEL_FORKS);
		int actual = 0;
		while (Instant.now().isBefore(deadline)) {
			actual = statusCount(channelId, status);
			if (actual == expected) {
				return;
			}
			if (actual > expected) {
				throw new AssertionError(
						"channel " + channelId + " has " + actual + " " + status + " rows, expected " + expected);
			}
			sleep(100);
		}
		throw new AssertionError(
				"channel " + channelId + " reached only " + actual + " " + status + " rows, expected " + expected);
	}

	private void awaitDeliveriesBlockedOnLocks(Connection observer, int expected) throws SQLException {
		Instant deadline = Instant.now().plus(ASYNC_DEADLINE_UNDER_PARALLEL_FORKS);
		int actual = 0;
		try (Statement statement = observer.createStatement()) {
			while (Instant.now().isBefore(deadline)) {
				statement.execute("SELECT pg_stat_clear_snapshot()");
				try (ResultSet rs = statement.executeQuery("""
						SELECT count(*) FROM pg_stat_activity
						WHERE wait_event_type = 'Lock'
						  AND (query LIKE '%pg_advisory_xact_lock%' OR query LIKE '%INSERT INTO notification_history%')
						""")) {
					rs.next();
					actual = rs.getInt(1);
				}
				if (actual >= expected) {
					return;
				}
				sleep(20);
			}
		}
		throw new AssertionError("only " + actual + " deliveries blocked on locks, expected " + expected);
	}

	private void awaitSettledCount(long channelId, int expected) {
		Instant deadline = Instant.now().plus(ASYNC_DEADLINE_UNDER_PARALLEL_FORKS);
		int actual = 0;
		while (Instant.now().isBefore(deadline)) {
			actual = jdbc.sql("""
					SELECT count(*) FROM notification_history
					WHERE channel_id = ? AND status IN ('sent', 'failed', 'suppressed')
					""")
				.param(channelId)
				.query(Integer.class)
				.single();
			if (actual == expected) {
				return;
			}
			sleep(100);
		}
		throw new AssertionError(
				"channel " + channelId + " settled only " + actual + " history rows, expected " + expected);
	}

	private void postEnvelope(String envelope) {
		HttpHeaders headers = new HttpHeaders();
		headers.set("Content-Type", "application/x-sentry-envelope");
		ResponseEntity<String> response = rest.exchange(
				url("/api/" + projectId + "/envelope/?sentry_key=" + publicKey), HttpMethod.POST,
				new HttpEntity<>(envelope.getBytes(StandardCharsets.UTF_8), headers), String.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
	}

	private String jsEventEnvelope(String environment, String function) {
		String event = """
				{"event_id":"%s","timestamp":"%s","platform":"javascript","level":"error","environment":"%s",\
				"exception":{"values":[{"type":"TypeError","value":"Cannot read properties of undefined (reading 'user')",\
				"stacktrace":{"frames":[\
				{"filename":"http://localhost:4200/main.js","function":"%s","in_app":true,"lineno":13,"colno":42061}\
				]}}]}}""".formatted(hexId(), Instant.now(), environment, function);
		return "{\"event_id\":\"" + hexId() + "\",\"sent_at\":\"" + Instant.now() + "\"}\n"
				+ "{\"type\":\"event\",\"length\":" + event.getBytes(StandardCharsets.UTF_8).length + "}\n" + event
				+ "\n";
	}

	@SuppressWarnings("unchecked")
	private Map<String, Object> json(String body) {
		try {
			return new tools.jackson.databind.ObjectMapper().readValue(body, Map.class);
		}
		catch (Exception e) {
			throw new AssertionError("payload not JSON: " + body, e);
		}
	}

	@SuppressWarnings("unchecked")
	private Map<String, Object> cast(Object value) {
		return (Map<String, Object>) value;
	}

	private String url(String path) {
		return "http://localhost:" + port + path;
	}

	private static String hexId() {
		return UUID.randomUUID().toString().replace("-", "");
	}

	private static void sleep(long millis) {
		try {
			Thread.sleep(millis);
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
		}
	}
}
