package dev.outpost.config;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class OutpostVersionIntegrationTest {

	@LocalServerPort
	int port;

	final HttpTestClient rest = new HttpTestClient();

	@Test
	void signedInUserSeesTheLocalBuildsOutpostVersion() {
		String cookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
		HttpHeaders headers = new HttpHeaders();
		headers.add(HttpHeaders.COOKIE, cookie);

		ResponseEntity<Map> response = rest.exchange(url(), HttpMethod.GET, new HttpEntity<>(headers), Map.class);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat((String) response.getBody().get("outpost_version")).matches("\\d+\\.\\d+\\.\\d+\\+dev");
	}

	@Test
	void anonymousCallerIsRefused() {
		ResponseEntity<Map> response = rest.getForEntity(url(), Map.class);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
	}

	@Test
	void theUiIsToldNothingWhenSelfMonitoringIsOff() {
		ResponseEntity<Map> response = rest.getForEntity("http://localhost:" + port + "/api/internal/self-monitoring",
				Map.class);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
	}

	private String url() {
		return "http://localhost:" + port + "/api/internal/outpost-version";
	}
}
