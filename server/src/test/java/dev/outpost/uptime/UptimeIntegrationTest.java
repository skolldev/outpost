package dev.outpost.uptime;

import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.sun.net.httpserver.HttpServer;
import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.UserService;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import dev.outpost.support.UptimeDailyRollup;
import dev.outpost.uptime.UptimeProber.ProbeResult;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.LoggerFactory;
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

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
		"outpost.admin.email=admin@test.local", "outpost.admin.password=test-password",
		"outpost.uptime.tick-millis=100", "outpost.uptime.retry-delay-millis=200" })
@Import(TestcontainersConfiguration.class)
@ExtendWith(OutputCaptureExtension.class)
class UptimeIntegrationTest {

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	UserService users;

	@Autowired
	UptimeCheckService checkService;

	@Autowired
	UptimeScheduler scheduler;

	final HttpTestClient rest = new HttpTestClient();

	long projectId;
	String adminCookie;
	HttpServer stub;
	volatile int stubStatus = 200;
	final AtomicInteger stubRequests = new AtomicInteger();
	final AtomicInteger flakyRequests = new AtomicInteger();

	final Logger schedulerLogger = (Logger) LoggerFactory.getLogger(UptimeScheduler.class);
	final ListAppender<ILoggingEvent> schedulerLog = new ListAppender<>();

	@BeforeEach
	void setUp() throws IOException {
		schedulerLog.list = new CopyOnWriteArrayList<>();
		schedulerLog.start();
		schedulerLogger.setLevel(Level.DEBUG);
		schedulerLogger.addAppender(schedulerLog);
		jdbc.sql("DELETE FROM uptime_monitor").update();
		jdbc.sql("DELETE FROM app_user WHERE email <> 'admin@test.local'").update();
		jdbc.sql("DELETE FROM project").update();
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES ('shop', 'Shop') RETURNING id")
			.query(Long.class)
			.single();
		adminCookie = login("admin@test.local", "test-password");
		stub = HttpServer.create(new InetSocketAddress(0), 0);
		stub.createContext("/health", exchange -> {
			stubRequests.incrementAndGet();
			exchange.sendResponseHeaders(stubStatus, -1);
			exchange.close();
		});
		stub.createContext("/flaky", exchange -> {
			exchange.sendResponseHeaders(flakyRequests.incrementAndGet() == 1 ? 503 : 200, -1);
			exchange.close();
		});
		stub.createContext("/slow", exchange -> {
			try {
				Thread.sleep(5_000);
			}
			catch (InterruptedException e) {
				Thread.currentThread().interrupt();
			}
			exchange.sendResponseHeaders(200, -1);
			exchange.close();
		});
		stub.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
		stub.start();
	}

	@AfterEach
	void tearDown() {
		stub.stop(0);
		schedulerLogger.detachAppender(schedulerLog);
		schedulerLogger.setLevel(null);
	}

	@Test
	void aProbeCutOffByAStopIsNotRecordedAsAFailedCheck() throws InterruptedException {
		CountDownLatch probing = new CountDownLatch(1);
		stub.createContext("/hanging", exchange -> probing.countDown());
		long monitorId = insertMonitor(stubUrl("/hanging"), 3600);
		jdbc.sql("UPDATE uptime_monitor SET next_check_at = now() WHERE id = ?").param(monitorId).update();
		assertThat(probing.await(30, TimeUnit.SECONDS)).isTrue();

		scheduler.stop();
		try {
			Thread.sleep(300);
			assertThat(checkCount(monitorId)).isZero();
			assertThat(schedulerLog.list).extracting(ILoggingEvent::getFormattedMessage)
				.noneMatch(line -> line.contains("was not recorded"));
		}
		finally {
			scheduler.start();
		}
	}

	@Test
	void aStopWaitsForNoRecordedCheckAndTheNextStartRecordsAgain() throws InterruptedException {
		long monitorId = insertMonitor(stubUrl("/health"), 3600);
		checkNowAndAwait(monitorId, 1);

		scheduler.stop();
		scheduler.start();

		assertThat(schedulerLog.list).extracting(ILoggingEvent::getFormattedMessage)
			.noneMatch(line -> line.contains("cut off by the stop"));
		checkNowAndAwait(monitorId, 2);
	}

	private void checkNowAndAwait(long monitorId, int checks) throws InterruptedException {
		jdbc.sql("UPDATE uptime_monitor SET next_check_at = now() WHERE id = ?").param(monitorId).update();
		Instant deadline = Instant.now().plusSeconds(30);
		while (checkCount(monitorId) < checks) {
			assertThat(Instant.now()).as("check " + checks + " was never recorded").isBefore(deadline);
			Thread.sleep(20);
		}
	}

	@Test
	void createValidatesInput() {
		ResponseEntity<Map> notAUrl = post("/api/internal/uptime/monitors", monitorBody("not-a-url", 60, 10),
				adminCookie);
		assertThat(notAUrl.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(notAUrl.getBody().get("detail")).isEqualTo("url must use http or https");
		assertThat(post("/api/internal/uptime/monitors", monitorBody(stubUrl("/health"), 45, 10), adminCookie)
			.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(post("/api/internal/uptime/monitors", monitorBody(stubUrl("/health"), 60, 0), adminCookie)
			.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(post("/api/internal/uptime/monitors",
				Map.of("project_id", 999_999, "environment", "prod", "url", stubUrl("/health"), "interval_seconds", 60),
				adminCookie)
			.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
	}

	@Test
	void connectionTestNamesWhatIsWrongWithTheUrl() {
		assertThat(testConnectionRejection(Map.of("url", ""))).isEqualTo("url is required");
		assertThat(testConnectionRejection(Map.of())).isEqualTo("url is required");
		assertThat(testConnectionRejection(Map.of("url", "http://exa mple.com"))).isEqualTo("url is not a valid URI");
		assertThat(testConnectionRejection(Map.of("url", "ftp://example.com"))).isEqualTo("url must use http or https");
		assertThat(testConnectionRejection(Map.of("url", "http:///path"))).isEqualTo("url must have a host");
	}

	@Test
	void crudRoundTrip() {
		ResponseEntity<Map> created = post("/api/internal/uptime/monitors",
				monitorBody(stubUrl("/health"), 3600, 10), adminCookie);
		assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
		Map<String, Object> body = created.getBody();
		assertThat(body.get("project_slug")).isEqualTo("shop");
		assertThat(body.get("environment")).isEqualTo("prod");
		assertThat(body.get("interval_seconds")).isEqualTo(3600);
		long id = ((Number) body.get("id")).longValue();

		jdbc.sql("UPDATE uptime_monitor SET consecutive_failures = 2 WHERE id = ?").param(id).update();
		long otherProjectId = jdbc.sql("INSERT INTO project (slug, name) VALUES ('payments', 'Payments') RETURNING id")
			.query(Long.class)
			.single();
		assertThat(exchange(HttpMethod.PUT, "/api/internal/uptime/monitors/" + id,
				monitorBody(999_999, stubUrl("/health"), 900, 5), adminCookie).getStatusCode())
			.isEqualTo(HttpStatus.BAD_REQUEST);
		ResponseEntity<Map> updated = exchange(HttpMethod.PUT, "/api/internal/uptime/monitors/" + id,
				monitorBody(otherProjectId, stubUrl("/health"), 900, 5), adminCookie);
		assertThat(updated.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(((Number) updated.getBody().get("project_id")).longValue()).isEqualTo(otherProjectId);
		assertThat(updated.getBody().get("project_slug")).isEqualTo("payments");
		assertThat(updated.getBody().get("interval_seconds")).isEqualTo(900);
		assertThat(updated.getBody().get("timeout_seconds")).isEqualTo(5);
		assertThat(updated.getBody().get("consecutive_failures")).isEqualTo(0);

		checkService.recordResult(id, 900, failure());
		jdbc.sql("INSERT INTO uptime_incident (monitor_id) VALUES (?)").param(id).update();
		ResponseEntity<Map> deleted = exchange(HttpMethod.DELETE, "/api/internal/uptime/monitors/" + id, null,
				adminCookie);
		assertThat(deleted.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
		assertThat(count("uptime_check")).isZero();
		assertThat(count("uptime_check_daily")).isZero();
		assertThat(count("uptime_incident")).isZero();
	}

	@Test
	void updateIsAFullReplaceSoAnOmittedTimeoutResetsToTheCreateDefault() {
		long id = createMonitor(monitorBody(stubUrl("/health"), 3600, 5));

		ResponseEntity<Map> replaced = exchange(HttpMethod.PUT, "/api/internal/uptime/monitors/" + id,
				Map.of("project_id", projectId, "environment", "prod", "url", stubUrl("/health"), "interval_seconds", 900),
				adminCookie);

		assertThat(replaced.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(replaced.getBody().get("interval_seconds")).isEqualTo(900);
		assertThat(replaced.getBody().get("timeout_seconds")).isEqualTo(10);
	}

	@Test
	void partialUpdateViaPatchIsNotAllowed() {
		long id = createMonitor(monitorBody(stubUrl("/health"), 3600, 5));

		assertThat(exchange(HttpMethod.PATCH, "/api/internal/uptime/monitors/" + id, Map.of("interval_seconds", 60),
				adminCookie).getStatusCode()).isEqualTo(HttpStatus.METHOD_NOT_ALLOWED);
		assertThat(jdbc.sql("SELECT interval_seconds FROM uptime_monitor WHERE id = ?").param(id).query(Integer.class)
			.single()).isEqualTo(3600);
	}

	@Test
	void mutationsRequireAdmin() {
		users.create("member@test.local", "member-password", "member");
		String memberCookie = login("member@test.local", "member-password");

		assertThat(post("/api/internal/uptime/monitors", monitorBody(stubUrl("/health"), 60, 10), memberCookie)
			.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(post("/api/internal/uptime/monitors/test", Map.of("url", stubUrl("/health")), memberCookie)
			.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, memberCookie);
		assertThat(rest.exchange(url("/api/internal/uptime/monitors"), HttpMethod.GET, new HttpEntity<>(headers),
				String.class).getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(exchange(HttpMethod.GET, "/api/internal/uptime/overview", null, memberCookie).getStatusCode())
			.isEqualTo(HttpStatus.OK);
	}

	@Test
	void testConnectionReportsResultWithoutRecording() {
		stubStatus = 200;
		ResponseEntity<Map> ok = post("/api/internal/uptime/monitors/test", Map.of("url", stubUrl("/health")),
				adminCookie);
		assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(ok.getBody().get("success")).isEqualTo(true);
		assertThat(ok.getBody().get("status_code")).isEqualTo(200);
		assertThat((Integer) ok.getBody().get("latency_ms")).isNotNegative();

		stubStatus = 500;
		ResponseEntity<Map> fail = post("/api/internal/uptime/monitors/test", Map.of("url", stubUrl("/health")),
				adminCookie);
		assertThat(fail.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(fail.getBody().get("success")).isEqualTo(false);
		assertThat(fail.getBody().get("status_code")).isEqualTo(500);
		assertThat((String) fail.getBody().get("error")).contains("500");
		assertThat(fail.getBody().get("failure_kind")).isEqualTo("http_status");
		assertThat(fail.getBody().get("requested_url")).isEqualTo(stubUrl("/health"));
		assertThat(fail.getBody().get("final_url")).isEqualTo(stubUrl("/health"));

		ResponseEntity<Map> timeout = post("/api/internal/uptime/monitors/test",
				Map.of("url", stubUrl("/slow"), "timeout_seconds", 1), adminCookie);
		assertThat(timeout.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(timeout.getBody().get("success")).isEqualTo(false);
		assertThat(timeout.getBody().get("status_code")).isNull();
		assertThat(timeout.getBody().get("failure_kind")).isEqualTo("timeout");

		assertThat(count("uptime_check")).isZero();
	}

	@Test
	void thirdConsecutiveFailureOpensIncidentAndSuccessClosesIt(CapturedOutput output) {
		long id = insertMonitor(stubUrl("/health"), 3600);

		checkService.recordResult(id, 3600, failure());
		checkService.recordResult(id, 3600, failure());
		assertThat(openIncidents(id)).isZero();

		checkService.recordResult(id, 3600, failure());
		assertThat(openIncidents(id)).isEqualTo(1);
		checkService.recordResult(id, 3600, new ProbeResult(false, 503, 12, "HTTP 503", FailureKind.HTTP_STATUS, "http://x", "http://x", null, null));
		assertThat(openIncidents(id)).isEqualTo(1);
		assertThat(jdbc.sql("SELECT last_error FROM uptime_incident WHERE monitor_id = ? AND closed_at IS NULL")
			.param(id)
			.query(String.class)
			.single()).isEqualTo("HTTP 503");

		checkService.recordResult(id, 3600, success());
		assertThat(openIncidents(id)).isZero();
		assertThat(jdbc.sql("SELECT consecutive_failures FROM uptime_monitor WHERE id = ?")
			.param(id)
			.query(Integer.class)
			.single()).isZero();

		checkService.recordResult(id, 3600, failure());
		checkService.recordResult(id, 3600, failure());
		checkService.recordResult(id, 3600, failure());
		assertThat(openIncidents(id)).isEqualTo(1);
		assertThat(jdbc.sql("SELECT count(*) FROM uptime_incident WHERE monitor_id = ?")
			.param(id)
			.query(Long.class)
			.single()).isEqualTo(2);
		assertThat(output.getAll().lines().filter(line -> line.contains(" opened for monitor " + id + ":"))).hasSize(2);
		assertThat(output.getAll().lines().filter(line -> line.contains(" closed for monitor " + id + " after")))
			.hasSize(1);
	}

	@Test
	void schedulerRunsDueMonitors() {
		stubStatus = 200;
		long id = insertMonitor(stubUrl("/health"), 3600);
		jdbc.sql("UPDATE uptime_monitor SET next_check_at = now() WHERE id = ?").param(id).update();

		Instant deadline = Instant.now().plus(Duration.ofSeconds(10));
		while (Instant.now().isBefore(deadline) && checkCount(id) == 0) {
			sleep();
		}
		assertThat(checkCount(id)).isGreaterThanOrEqualTo(1);
		assertThat(jdbc.sql("SELECT next_check_at > now() + interval '30 minutes' FROM uptime_monitor WHERE id = ?")
			.param(id)
			.query(Boolean.class)
			.single()).isTrue();
	}

	@Test
	void schedulerRetriesATransientFailureBeforeRecording() {
		long id = insertMonitor(stubUrl("/flaky"), 3600);
		jdbc.sql("UPDATE uptime_monitor SET next_check_at = now() WHERE id = ?").param(id).update();

		Instant deadline = Instant.now().plus(Duration.ofSeconds(10));
		while (Instant.now().isBefore(deadline) && checkCount(id) == 0) {
			sleep();
		}
		assertThat(flakyRequests.get()).isEqualTo(2);
		assertThat(jdbc.sql("SELECT success FROM uptime_check WHERE monitor_id = ?")
			.param(id)
			.query(Boolean.class)
			.list()).containsExactly(true);
		assertThat(jdbc.sql("SELECT consecutive_failures FROM uptime_monitor WHERE id = ?")
			.param(id)
			.query(Integer.class)
			.single()).isZero();
	}

	@Test
	void schedulerRecordsOneFailureWhenTheRetryAlsoFails() {
		stubStatus = 500;
		long id = insertMonitor(stubUrl("/health"), 3600);
		jdbc.sql("UPDATE uptime_monitor SET next_check_at = now() WHERE id = ?").param(id).update();

		Instant deadline = Instant.now().plus(Duration.ofSeconds(10));
		while (Instant.now().isBefore(deadline) && checkCount(id) == 0) {
			sleep();
		}
		assertThat(stubRequests.get()).isEqualTo(2);
		assertThat(jdbc.sql("SELECT error FROM uptime_check WHERE monitor_id = ? AND NOT success")
			.param(id)
			.query(String.class)
			.list()).containsExactly("HTTP 500");
	}

	@Test
	void aFailureWhoseBodyContainsNulIsRecordedAndOpensAnIncident() {
		stub.createContext("/nul", exchange -> {
			byte[] body = "before\0after".getBytes(StandardCharsets.UTF_8);
			exchange.getResponseHeaders().add("Content-Type", "text/plain");
			exchange.sendResponseHeaders(500, body.length);
			exchange.getResponseBody().write(body);
			exchange.close();
		});
		long id = insertMonitor(stubUrl("/nul"), 3600);
		jdbc.sql("UPDATE uptime_monitor SET consecutive_failures = 2, next_check_at = now() WHERE id = ?")
			.param(id)
			.update();

		awaitCheck(id);

		assertThat(jdbc.sql("SELECT response_excerpt FROM uptime_check WHERE monitor_id = ? AND NOT success")
			.param(id)
			.query(String.class)
			.list()).containsExactly("before\uFFFDafter");
		assertThat(jdbc.sql("SELECT consecutive_failures FROM uptime_monitor WHERE id = ?")
			.param(id)
			.query(Integer.class)
			.single()).isEqualTo(3);
		assertThat(openIncidents(id)).isEqualTo(1);
	}

	@Test
	void aFailureWhoseStatusLineContainsNulIsRecorded() throws IOException {
		assertRawResponseIsRecordedAsAFailure("garbage\uFFFDline", "garbage\0line\r\n\r\n");
	}

	@Test
	void aFailureWhoseHeaderContainsNulIsRecorded() throws IOException {
		assertRawResponseIsRecordedAsAFailure("a\uFFFDb",
				"HTTP/1.1 500 Oops\r\nServer: a\0b\r\nContent-Length: 0\r\n\r\n");
	}

	private void assertRawResponseIsRecordedAsAFailure(String storedError, String response) throws IOException {
		try (ServerSocket server = new ServerSocket(0)) {
			Thread.ofVirtual().start(() -> {
				while (!server.isClosed()) {
					try (Socket socket = server.accept()) {
						new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII))
							.lines()
							.takeWhile(line -> !line.isEmpty())
							.count();
						socket.getOutputStream().write(response.getBytes(StandardCharsets.US_ASCII));
					}
					catch (IOException serverClosed) {
					}
				}
			});
			long id = insertMonitor("http://localhost:" + server.getLocalPort() + "/", 3600);
			jdbc.sql("UPDATE uptime_monitor SET next_check_at = now() WHERE id = ?").param(id).update();

			awaitCheck(id);

			assertThat(jdbc.sql("SELECT error FROM uptime_check WHERE monitor_id = ? AND NOT success")
				.param(id)
				.query(String.class)
				.list()).singleElement().asString().contains(storedError);
		}
	}

	private void awaitCheck(long id) {
		Instant deadline = Instant.now().plus(Duration.ofSeconds(10));
		while (Instant.now().isBefore(deadline) && checkCount(id) == 0) {
			sleep();
		}
	}

	@Test
	void schedulerDefersMonitorWhenRecordingResultFails() {
		stubStatus = 500;
		long id = insertMonitor(stubUrl("/health"), 30);
		jdbc.sql("""
				UPDATE uptime_monitor
				SET consecutive_failures = 2147483647, next_check_at = now()
				WHERE id = ?
				""").param(id).update();

		Instant deadline = Instant.now().plus(Duration.ofSeconds(10));
		while (Instant.now().isBefore(deadline) && stubRequests.get() < 2) {
			sleep();
		}
		ILoggingEvent lost = awaitSchedulerLog();
		assertThat(lost.getLevel()).isEqualTo(Level.ERROR);
		assertThat(lost.getFormattedMessage()).isEqualTo("uptime check for monitor " + id
				+ " was not recorded: org.postgresql.util.PSQLException, SQLState 22003");
		assertThat(lost.getThrowableProxy()).isNull();
		assertThat(stubRequests.get()).isEqualTo(2);

		for (int i = 0; i < 5; i++) {
			sleep();
		}
		assertThat(stubRequests.get()).isEqualTo(2);
		assertThat(checkCount(id)).isZero();
		assertThat(count("uptime_check_daily")).isZero();
		assertThat(jdbc.sql("SELECT next_check_at > now() + interval '20 seconds' FROM uptime_monitor WHERE id = ?")
			.param(id)
			.query(Boolean.class)
			.single()).isTrue();
	}

	@Test
	void aMonitorDeletedMidProbeIsNotLoggedAsAnError() {
		stub.createContext("/deletes-its-monitor", exchange -> {
			jdbc.sql("DELETE FROM uptime_monitor").update();
			exchange.sendResponseHeaders(200, -1);
			exchange.close();
		});
		long id = insertMonitor(stubUrl("/deletes-its-monitor"), 3600);
		jdbc.sql("UPDATE uptime_monitor SET next_check_at = now() WHERE id = ?").param(id).update();

		ILoggingEvent deleted = awaitSchedulerLog();

		assertThat(deleted.getLevel()).isEqualTo(Level.DEBUG);
		assertThat(deleted.getFormattedMessage()).isEqualTo("monitor " + id + " deleted mid-probe");
	}

	private ILoggingEvent awaitSchedulerLog() {
		Instant deadline = Instant.now().plus(Duration.ofSeconds(10));
		while (Instant.now().isBefore(deadline) && linesAboutChecks().isEmpty()) {
			sleep();
		}
		assertThat(linesAboutChecks()).hasSize(1);
		return linesAboutChecks().getFirst();
	}

	private List<ILoggingEvent> linesAboutChecks() {
		return schedulerLog.list.stream()
			.filter(line -> !line.getFormattedMessage().startsWith("uptime tick: "))
			.toList();
	}

	@Test
	void overviewAggregatesDailyBuckets() {
		long id = insertMonitor(stubUrl("/health"), 3600);
		insertCheck(id, Instant.now(), true, 200, 100);
		insertCheck(id, Instant.now(), true, 200, 200);
		insertCheck(id, Instant.now(), true, 200, 300);
		insertCheck(id, Instant.now(), false, null, 10_000);
		insertCheck(id, Instant.now().minus(Duration.ofDays(1)), true, 200, 150);
		insertCheck(id, Instant.now().minus(Duration.ofDays(91)), false, null, 10);

		Map<String, Object> overview = exchange(HttpMethod.GET, "/api/internal/uptime/overview", null, adminCookie)
			.getBody();
		List<Map<String, Object>> monitors = (List<Map<String, Object>>) overview.get("monitors");
		assertThat(monitors).hasSize(1);
		Map<String, Object> monitor = monitors.get(0);
		assertThat(monitor).containsOnlyKeys("id", "project_id", "project_slug", "environment", "url",
				"interval_seconds", "status", "open_incident", "days");
		assertThat(monitor.get("status")).isEqualTo("down");
		assertThat(monitor.get("open_incident")).isNull();

		List<Map<String, Object>> days = (List<Map<String, Object>>) monitor.get("days");
		assertThat(days).hasSize(2);
		Map<String, Object> today = days.get(1);
		assertThat(today.get("total")).isEqualTo(4);
		assertThat(today.get("failures")).isEqualTo(1);
		assertThat((Double) today.get("uptime_pct")).isEqualTo(75.0);
		assertThat(today.get("avg_latency_ms")).isEqualTo(200);

		jdbc.sql("INSERT INTO uptime_incident (monitor_id, last_error) VALUES (?, 'HTTP 503')").param(id).update();
		Map<String, Object> withIncident = ((List<Map<String, Object>>) exchange(HttpMethod.GET,
				"/api/internal/uptime/overview", null, adminCookie).getBody().get("monitors")).get(0);
		assertThat(withIncident.get("status")).isEqualTo("down");
		assertThat(((Map<String, Object>) withIncident.get("open_incident")).get("last_error")).isEqualTo("HTTP 503");

	}

	@Test
	void failedCheckDetailsAreListedNewestFirst() {
		long id = insertMonitor(stubUrl("/health"), 3600);
		checkService.recordResult(id, 3600, new ProbeResult(false, 503, 42, "HTTP 503", FailureKind.HTTP_STATUS,
				"http://shop.test/health", "http://shop.test/maintenance", "down for maintenance",
				Map.of("content-type", "text/plain", "retry-after", "120")));
		checkService.recordResult(id, 3600, success());
		checkService.recordResult(id, 3600, failure());

		Map<String, Object> body = exchange(HttpMethod.GET, "/api/internal/uptime/monitors/" + id + "/failed-checks",
				null, adminCookie).getBody();

		List<Map<String, Object>> checks = (List<Map<String, Object>>) body.get("failed_checks");
		assertThat(checks).hasSize(2);
		assertThat(checks.get(0).get("failure_kind")).isEqualTo("connection_refused");
		Map<String, Object> http = checks.get(1);
		assertThat(http.get("failure_kind")).isEqualTo("http_status");
		assertThat(http.get("status_code")).isEqualTo(503);
		assertThat(http.get("latency_ms")).isEqualTo(42);
		assertThat(http.get("error")).isEqualTo("HTTP 503");
		assertThat(http.get("requested_url")).isEqualTo("http://shop.test/health");
		assertThat(http.get("final_url")).isEqualTo("http://shop.test/maintenance");
		assertThat(http.get("response_excerpt")).isEqualTo("down for maintenance");
		assertThat(http.get("response_headers")).isEqualTo(Map.of("content-type", "text/plain", "retry-after", "120"));
		assertThat(http.get("incident_id")).isNull();
		assertThat(http.get("checked_at")).isNotNull();
		assertThat(body.get("next_cursor")).isNull();
	}

	@Test
	void incidentClaimsTheFailuresBeforeItWasRecognised() {
		long id = insertMonitor(stubUrl("/health"), 3600);
		checkService.recordResult(id, 3600, failure());
		checkService.recordResult(id, 3600, success());
		checkService.recordResult(id, 3600, failure());
		checkService.recordResult(id, 3600, failure());
		checkService.recordResult(id, 3600, failure());
		checkService.recordResult(id, 3600, failure());
		checkService.recordResult(id, 3600, success());

		List<Map<String, Object>> incidents = (List<Map<String, Object>>) exchange(HttpMethod.GET,
				"/api/internal/uptime/monitors/" + id + "/incidents", null, adminCookie).getBody().get("incidents");
		assertThat(incidents).hasSize(1);
		Map<String, Object> incident = incidents.get(0);
		assertThat(incident).containsOnlyKeys("id", "opened_at", "closed_at", "first_failed_at", "last_error",
				"failed_checks");
		assertThat(incident.get("failed_checks")).isEqualTo(4);
		assertThat(incident.get("closed_at")).isNotNull();
		assertThat(Instant.parse((String) incident.get("first_failed_at")))
			.isBefore(Instant.parse((String) incident.get("opened_at")));

		long incidentId = ((Number) incident.get("id")).longValue();
		List<Map<String, Object>> all = failedChecks(id, "");
		assertThat(all).hasSize(5);
		assertThat(all).filteredOn(check -> check.get("incident_id") == null).hasSize(1);
		assertThat(failedChecks(id, "?incident_id=" + incidentId)).hasSize(4)
			.allSatisfy(check -> assertThat(((Number) check.get("incident_id")).longValue()).isEqualTo(incidentId));
	}

	@Test
	void monitorEditStartsAFreshRunForTheNextIncident() {
		long id = insertMonitor(stubUrl("/health"), 3600);
		checkService.recordResult(id, 3600, failure());
		checkService.recordResult(id, 3600, failure());
		jdbc.sql("UPDATE uptime_monitor SET consecutive_failures = 0 WHERE id = ?").param(id).update();
		checkService.recordResult(id, 3600, failure());
		checkService.recordResult(id, 3600, failure());
		checkService.recordResult(id, 3600, failure());

		List<Map<String, Object>> checks = failedChecks(id, "");
		assertThat(checks).hasSize(5);
		assertThat(checks.subList(0, 3)).allSatisfy(check -> assertThat(check.get("incident_id")).isNotNull());
		assertThat(checks.subList(3, 5)).allSatisfy(check -> assertThat(check.get("incident_id")).isNull());
	}

	@Test
	void failedChecksFilterByDayAndPageByFifty() {
		long id = insertMonitor(stubUrl("/health"), 3600);
		Instant twoDaysAgo = Instant.now().minus(Duration.ofDays(2));
		insertCheck(id, twoDaysAgo, false, 503, 10);
		insertCheck(id, twoDaysAgo, true, 200, 10);
		insertCheck(id, Instant.now().minus(Duration.ofDays(91)), false, 503, 10);
		for (int i = 0; i < 55; i++) {
			insertCheck(id, Instant.now().minusSeconds(i), false, null, 10);
		}

		Map<String, Object> first = exchange(HttpMethod.GET,
				"/api/internal/uptime/monitors/" + id + "/failed-checks", null, adminCookie).getBody();
		assertThat((List<?>) first.get("failed_checks")).hasSize(50);
		String cursor = (String) first.get("next_cursor");
		assertThat(cursor).isNotNull();
		Map<String, Object> second = exchange(HttpMethod.GET,
				"/api/internal/uptime/monitors/" + id + "/failed-checks?cursor=" + cursor, null, adminCookie).getBody();
		assertThat((List<?>) second.get("failed_checks")).hasSize(6);
		assertThat(second.get("next_cursor")).isNull();

		String dayWithoutRecentChecks = twoDaysAgo.atZone(java.time.ZoneOffset.UTC).toLocalDate().toString();
		List<Map<String, Object>> onDay = failedChecks(id, "?day=" + dayWithoutRecentChecks);
		assertThat(onDay).hasSize(1);
		assertThat(onDay.get(0).get("status_code")).isEqualTo(503);
		assertThat(onDay.get(0).get("requested_url")).isNull();

		ResponseEntity<Map> malformed = exchange(HttpMethod.GET,
				"/api/internal/uptime/monitors/" + id + "/failed-checks?cursor=nonsense", null, adminCookie);
		assertThat(malformed.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(malformed.getBody()).isEqualTo(Map.of("detail", "invalid cursor"));
	}

	@Test
	void monitorOverviewIsOneMonitorsSlice() {
		long id = insertMonitor(stubUrl("/health"), 3600);
		long other = insertMonitor(stubUrl("/other"), 3600);
		insertCheck(id, Instant.now(), true, 200, 100);
		insertCheck(other, Instant.now(), false, 503, 100);

		Map<String, Object> overview = exchange(HttpMethod.GET, "/api/internal/uptime/monitors/" + id + "/overview",
				null, adminCookie).getBody();
		assertThat(((Number) overview.get("id")).longValue()).isEqualTo(id);
		assertThat(overview.get("status")).isEqualTo("up");
		assertThat((List<?>) overview.get("days")).hasSize(1);

		for (String path : List.of("/overview", "/incidents", "/failed-checks")) {
			assertThat(exchange(HttpMethod.GET, "/api/internal/uptime/monitors/999999" + path, null, adminCookie)
				.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		}
	}

	private List<Map<String, Object>> failedChecks(long monitorId, String query) {
		return (List<Map<String, Object>>) exchange(HttpMethod.GET,
				"/api/internal/uptime/monitors/" + monitorId + "/failed-checks" + query, null, adminCookie)
			.getBody()
			.get("failed_checks");
	}

	@Test
	void recordedChecksAccumulateIntoTodaysOverviewBucket() {
		long id = insertMonitor(stubUrl("/health"), 3600);

		checkService.recordResult(id, 3600, ProbeResult.succeeded(200, 100));
		checkService.recordResult(id, 3600, new ProbeResult(false, null, 10_000, "request timed out",
				FailureKind.TIMEOUT, "http://x", "http://x", null, null));
		checkService.recordResult(id, 3600, ProbeResult.succeeded(200, 300));
		checkService.recordResult(id, 3600, ProbeResult.succeeded(200, 200));

		assertThat(count("uptime_check_daily")).isEqualTo(1);
		Map<String, Object> monitor = overviewMonitors().get(0);
		assertThat(monitor.get("status")).isEqualTo("up");
		List<Map<String, Object>> days = (List<Map<String, Object>>) monitor.get("days");
		assertThat(days).hasSize(1);
		assertThat(days.get(0).get("total")).isEqualTo(4);
		assertThat(days.get(0).get("failures")).isEqualTo(1);
		assertThat((Double) days.get(0).get("uptime_pct")).isEqualTo(75.0);
		assertThat(days.get(0).get("avg_latency_ms")).isEqualTo(200);
	}

	@Test
	void aDayOfOnlyFailedChecksHasNoAverageLatency() {
		long id = insertMonitor(stubUrl("/health"), 3600);

		checkService.recordResult(id, 3600, new ProbeResult(false, null, 10_000, "request timed out",
				FailureKind.TIMEOUT, "http://x", "http://x", null, null));

		List<Map<String, Object>> days = (List<Map<String, Object>>) overviewMonitors().get(0).get("days");
		assertThat(days).hasSize(1);
		assertThat(days.get(0).get("total")).isEqualTo(1);
		assertThat(days.get(0)).containsEntry("avg_latency_ms", null);
	}

	@Test
	void statusIsEachMonitorsOwnLatestCheck() {
		long recovered = insertMonitor(stubUrl("/health?a"), 3600);
		long failing = insertMonitor(stubUrl("/health?b"), 3600);
		long neverProbed = insertMonitor(stubUrl("/health?c"), 3600);
		Instant now = Instant.now();
		insertCheck(recovered, now.minus(Duration.ofMinutes(2)), false, 503, 10);
		insertCheck(recovered, now.minus(Duration.ofMinutes(1)), true, 200, 10);
		insertCheck(failing, now.minus(Duration.ofMinutes(2)), true, 200, 10);
		insertCheck(failing, now.minus(Duration.ofMinutes(1)), false, 503, 10);

		Map<Long, Object> statuses = new java.util.HashMap<>();
		overviewMonitors().forEach(m -> statuses.put(((Number) m.get("id")).longValue(), m.get("status")));
		assertThat(statuses).containsOnly(Map.entry(recovered, "up"), Map.entry(failing, "down"),
				Map.entry(neverProbed, "unknown"));
	}

	@Test
	void overviewNarrowsToTheSelectedProjectsAndEnvironments() {
		long otherProject = jdbc.sql("INSERT INTO project (slug, name) VALUES ('blog', 'Blog') RETURNING id")
			.query(Long.class)
			.single();
		long thirdProject = jdbc.sql("INSERT INTO project (slug, name) VALUES ('docs', 'Docs') RETURNING id")
			.query(Long.class)
			.single();
		long shopProd = insertMonitor(stubUrl("/health?shop-prod"), 3600);
		long shopStaging = insertMonitor(projectId, "staging", stubUrl("/health?shop-staging"));
		long blogProd = insertMonitor(otherProject, "prod", stubUrl("/health?blog-prod"));
		long docsProd = insertMonitor(thirdProject, "prod", stubUrl("/health?docs-prod"));
		jdbc.sql("INSERT INTO uptime_incident (monitor_id, last_error) VALUES (?, 'HTTP 503')").param(docsProd).update();

		assertThat(overviewMonitorIds("")).containsExactlyInAnyOrder(shopProd, shopStaging, blogProd, docsProd);
		assertThat(overviewMonitorIds("?project=" + projectId + "&project=" + otherProject))
			.containsExactlyInAnyOrder(shopProd, shopStaging, blogProd);
		assertThat(overviewMonitorIds("?environment=staging")).containsExactly(shopStaging);
		assertThat(overviewMonitorIds("?project=" + projectId + "&environment=prod&environment=qa"))
			.containsExactly(shopProd);
	}

	private List<Long> overviewMonitorIds(String query) {
		List<Map<String, Object>> monitors = (List<Map<String, Object>>) exchange(HttpMethod.GET,
				"/api/internal/uptime/overview" + query, null, adminCookie)
			.getBody()
			.get("monitors");
		return monitors.stream().map(m -> ((Number) m.get("id")).longValue()).toList();
	}

	private long insertMonitor(long project, String environment, String url) {
		return jdbc.sql("""
				INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, next_check_at)
				VALUES (?, ?, ?, 3600, now() + interval '1 hour') RETURNING id
				""")
			.param(project)
			.param(environment)
			.param(url)
			.query(Long.class)
			.single();
	}

	private List<Map<String, Object>> overviewMonitors() {
		return (List<Map<String, Object>>) exchange(HttpMethod.GET, "/api/internal/uptime/overview", null,
				adminCookie)
			.getBody()
			.get("monitors");
	}

	private ProbeResult failure() {
		return new ProbeResult(false, null, 5, "java.net.ConnectException: refused", FailureKind.CONNECTION_REFUSED, "http://x", null, null, null);
	}

	private ProbeResult success() {
		return ProbeResult.succeeded(200, 5);
	}

	private long insertMonitor(String url, int intervalSeconds) {
		return jdbc.sql("""
				INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, next_check_at)
				VALUES (?, 'prod', ?, ?, now() + make_interval(secs => ?)) RETURNING id
				""")
			.param(projectId)
			.param(url)
			.param(intervalSeconds)
			.param(intervalSeconds)
			.query(Long.class)
			.single();
	}

	private void insertCheck(long monitorId, Instant at, boolean success, Integer status, int latencyMs) {
		jdbc.sql("""
				INSERT INTO uptime_check (monitor_id, checked_at, success, status_code, latency_ms, failure_kind)
				VALUES (?, ?, ?, ?, ?, ?)
				""")
			.param(monitorId)
			.param(java.sql.Timestamp.from(at))
			.param(success)
			.param(status)
			.param(latencyMs)
			.param(success ? null : status != null ? "http_status" : "timeout")
			.update();
		UptimeDailyRollup.rebuild(jdbc);
	}

	private long checkCount(long monitorId) {
		return jdbc.sql("SELECT count(*) FROM uptime_check WHERE monitor_id = ?")
			.param(monitorId)
			.query(Long.class)
			.single();
	}

	private long openIncidents(long monitorId) {
		return jdbc.sql("SELECT count(*) FROM uptime_incident WHERE monitor_id = ? AND closed_at IS NULL")
			.param(monitorId)
			.query(Long.class)
			.single();
	}

	private long count(String table) {
		return jdbc.sql("SELECT count(*) FROM " + table).query(Long.class).single();
	}

	private Map<String, Object> monitorBody(String url, int intervalSeconds, int timeoutSeconds) {
		return monitorBody(projectId, url, intervalSeconds, timeoutSeconds);
	}

	private Map<String, Object> monitorBody(long targetProjectId, String url, int intervalSeconds, int timeoutSeconds) {
		return Map.of("project_id", targetProjectId, "environment", "prod", "url", url, "interval_seconds", intervalSeconds,
				"timeout_seconds", timeoutSeconds);
	}

	private long createMonitor(Map<String, Object> body) {
		ResponseEntity<Map> created = post("/api/internal/uptime/monitors", body, adminCookie);
		assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
		return ((Number) created.getBody().get("id")).longValue();
	}

	private Object testConnectionRejection(Map<String, ?> body) {
		ResponseEntity<Map> rejected = post("/api/internal/uptime/monitors/test", body, adminCookie);
		assertThat(rejected.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		return rejected.getBody().get("detail");
	}

	private String stubUrl(String path) {
		return "http://localhost:" + stub.getAddress().getPort() + path;
	}

	private String login(String email, String password) {
		return TestSessions.login(rest, port, email, password);
	}

	private ResponseEntity<Map> post(String path, Map<String, ?> body, String cookie) {
		return exchange(HttpMethod.POST, path, body, cookie);
	}

	private ResponseEntity<Map> exchange(HttpMethod method, String path, Map<String, ?> body, String cookie) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, cookie);
		headers.setContentType(MediaType.APPLICATION_JSON);
		return rest.exchange(url(path), method, new HttpEntity<>(body, headers), Map.class);
	}

	private void sleep() {
		try {
			Thread.sleep(100);
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
		}
	}

	private String url(String path) {
		return "http://localhost:" + port + path;
	}
}
