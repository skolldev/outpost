package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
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
class InvalidCursorIntegrationTest {

	@LocalServerPort
	int port;

	final HttpTestClient rest = new HttpTestClient();

	String sessionCookie;

	@BeforeEach
	void setUp() {
		sessionCookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	static Stream<Arguments> malformedCursors() {
		return Stream.of("issues", "issues/1/events", "logs", "traces")
			.flatMap(path -> Stream.of("nonsense", "*", base64("no separator"), base64("yesterday|1"))
				.map(cursor -> Arguments.of(path, cursor)));
	}

	@ParameterizedTest
	@MethodSource("malformedCursors")
	void aMalformedCursorIsABadRequest(String path, String cursor) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);

		ResponseEntity<Map> response = rest.exchange(
				"http://localhost:" + port + "/api/internal/" + path + "?cursor=" + cursor, HttpMethod.GET,
				new HttpEntity<>(headers), Map.class);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(response.getBody()).isEqualTo(Map.of("detail", "invalid cursor"));
	}

	private static String base64(String cursor) {
		return Base64.getUrlEncoder().withoutPadding().encodeToString(cursor.getBytes(StandardCharsets.UTF_8));
	}

}
