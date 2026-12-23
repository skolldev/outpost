package dev.outpost.notifications;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.EnvelopeFactory;
import dev.outpost.uptime.UptimeScheduler;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.Statement;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.annotation.DirtiesContext;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password",
				"outpost.uptime.tick-millis=50", "outpost.uptime.retry-delay-millis=1" })
@Import(TestcontainersConfiguration.class)
@DirtiesContext
class ApplicationStopIntegrationTest {

	private static final Pattern TYPE = Pattern.compile("\"type\":\"([a-z_]+)\"");

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	DataSource dataSource;

	@Autowired
	UptimeScheduler scheduler;

	@Autowired
	ConfigurableApplicationContext context;

	final List<String> received = new CopyOnWriteArrayList<>();

	@Test
	void whatIsCommittedDuringAStopIsStillAnnounced() throws Exception {
		HttpServer receiver = HttpServer.create(new InetSocketAddress(0), 0);
		receiver.createContext("/hook", exchange -> {
			Matcher type = TYPE
				.matcher(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
			received.add(type.find() ? type.group(1) : "no type");
			exchange.sendResponseHeaders(204, -1);
			exchange.close();
		});
		receiver.start();
		long projectId = seed("http://localhost:" + receiver.getAddress().getPort() + "/hook");

		try (Connection gate = dataSource.getConnection()) {
			gate.setAutoCommit(false);
			try (Statement statement = gate.createStatement()) {
				statement.execute("LOCK TABLE issue, uptime_check IN SHARE ROW EXCLUSIVE MODE");
			}
			jdbc.sql("UPDATE uptime_monitor SET next_check_at = now()").update();
			postError(projectId);
			awaitBlocked("INSERT INTO uptime_check%");
			awaitBlocked("%INTO issue%");

			CompletableFuture<Void> stopping = CompletableFuture.runAsync(context::stop);

			awaitSchedulerStopping();
			assertThatThrownBy(() -> stopping.get(200, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
			gate.rollback();
			stopping.get(30, TimeUnit.SECONDS);
		}
		finally {
			receiver.stop(0);
		}

		assertThat(received).containsExactlyInAnyOrder("incident_started", "new_issue");
		assertThat(jdbc.sql("SELECT status FROM notification_history").query(String.class).list())
			.containsExactly("sent", "sent");
	}

	private long seed(String webhook) {
		long projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES ('stop', 'Stop') RETURNING id")
			.query(Long.class)
			.single();
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, 'stop')").param(projectId).update();
		jdbc.sql("""
				INSERT INTO notification_channel (name, type, url, enabled, triggers, project_filter, environment_filter)
				VALUES ('stop', 'generic_json', ?, true, '{new_issue,incident_started}', '{}', '{}')
				""").param(webhook).update();
		jdbc.sql("""
				INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, timeout_seconds,
					consecutive_failures, next_check_at)
				VALUES (?, 'prod', 'http://localhost:1/', 60, 5, 2, now() + interval '1 hour')
				""").param(projectId).update();
		return projectId;
	}

	private void postError(long projectId) throws Exception {
		HttpRequest request = HttpRequest.newBuilder()
			.uri(URI.create("http://localhost:" + port + "/api/" + projectId + "/envelope/?sentry_key=stop"))
			.header("Content-Type", "application/x-sentry-envelope")
			.POST(HttpRequest.BodyPublishers.ofString(new EnvelopeFactory(1).error("prod")))
			.build();
		try (HttpClient http = HttpClient.newHttpClient()) {
			assertThat(http.send(request, HttpResponse.BodyHandlers.ofString()).statusCode()).isEqualTo(200);
		}
	}

	private void awaitSchedulerStopping() throws InterruptedException {
		Instant deadline = Instant.now().plus(Duration.ofSeconds(30));
		while (scheduler.isRunning()) {
			assertThat(Instant.now()).as("the stop never reached the uptime scheduler").isBefore(deadline);
			Thread.sleep(5);
		}
	}

	private void awaitBlocked(String statement) throws InterruptedException {
		Instant deadline = Instant.now().plus(Duration.ofSeconds(30));
		while (jdbc.sql("""
				SELECT count(*) FROM pg_stat_activity
				WHERE wait_event_type = 'Lock' AND ltrim(query, E' \\t\\n') LIKE ?
				""").param(statement).query(Long.class).single() == 0) {
			assertThat(Instant.now()).as("nothing waits in " + statement).isBefore(deadline);
			Thread.sleep(20);
		}
	}
}
