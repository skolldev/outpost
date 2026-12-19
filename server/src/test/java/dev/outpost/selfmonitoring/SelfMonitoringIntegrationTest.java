package dev.outpost.selfmonitoring;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.sun.net.httpserver.HttpServer;
import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import io.sentry.Sentry;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Queue;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.zip.GZIPInputStream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password",
				"outpost.self-monitoring.ui-dsn=https://ui@watcher.test/2",
				"outpost.self-monitoring.environment=dogfood",
				"outpost.ingest.spool-directory=build/test-spool/self-monitoring" })
@Import(TestcontainersConfiguration.class)
class SelfMonitoringIntegrationTest {

	static final Queue<String> received = new ConcurrentLinkedQueue<>();

	static final HttpServer watcher = startWatcher();

	@LocalServerPort
	int port;

	@Autowired
	JdbcTemplate jdbc;

	final HttpTestClient rest = new HttpTestClient();

	@AfterAll
	static void stopWatcher() {
		System.clearProperty(SelfMonitoringSwitch.SERVER_DSN);
		Sentry.close();
		watcher.stop(0);
	}

	@Test
	void requestsArriveWithTheirSqlAndLogsButWithoutSearchText() {
		HttpHeaders headers = new HttpHeaders();
		headers.add(HttpHeaders.COOKIE, TestSessions.login(rest, port, "admin@test.local", "test-password"));
		rest.exchange(url("/api/internal/issues?query=private-search"), HttpMethod.GET, new HttpEntity<>(headers),
				Map.class);
		LoggerFactory.getLogger("dev.outpost.test").debug("a line for the watcher");
		Sentry.flush(5000);

		String sent = String.join("\n", received);
		assertThat(sent).contains("GET /api/internal/issues", "db.query", "a line for the watcher", "outpost@",
				"dogfood");
		assertThat(sent).doesNotContain("private-search", "admin@test.local");
	}

	@Test
	void databaseErrorsDoNotQuoteTheRowThatFailed() {
		Throwable failure = catchThrowable(() -> jdbc.batchUpdate(
				"INSERT INTO app_user (email, password_hash, role) VALUES (?, 'x', 'no-such-role')",
				List.<Object[]>of(new Object[] { "private@test.local" })));

		assertThat(failure).isNotNull();
		assertThat(failure.toString()).doesNotContain("private@test.local");
	}

	@Test
	void anyoneCanReadTheUisSettingsBeforeSigningIn() {
		Map<?, ?> settings = rest.getForEntity(url(UiMonitoringController.PATH), Map.class).getBody();

		assertThat(settings.get("dsn")).isEqualTo("https://ui@watcher.test/2");
		assertThat(settings.get("environment")).isEqualTo("dogfood");
		assertThat((String) settings.get("release")).startsWith("outpost@");
		assertThat(settings.get("traces_sample_rate")).isEqualTo(1.0);
	}

	private String url(String path) {
		return "http://localhost:" + port + path;
	}

	private static HttpServer startWatcher() {
		try {
			HttpServer server = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
			server.createContext("/", exchange -> {
				boolean gzip = "gzip".equals(exchange.getRequestHeaders().getFirst("Content-Encoding"));
				try (InputStream body = gzip ? new GZIPInputStream(exchange.getRequestBody())
						: exchange.getRequestBody()) {
					received.add(new String(body.readAllBytes(), StandardCharsets.UTF_8));
				}
				exchange.sendResponseHeaders(200, -1);
				exchange.close();
			});
			server.start();
			System.setProperty(SelfMonitoringSwitch.SERVER_DSN,
					"http://server@localhost:" + server.getAddress().getPort() + "/1");
			return server;
		}
		catch (IOException e) {
			throw new IllegalStateException(e);
		}
	}
}
