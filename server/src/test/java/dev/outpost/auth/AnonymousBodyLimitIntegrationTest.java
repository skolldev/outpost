package dev.outpost.auth;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublisher;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@ExtendWith(OutputCaptureExtension.class)
class AnonymousBodyLimitIntegrationTest {

	private static final String JSON = "application/json";

	private static final String FORM = "application/x-www-form-urlencoded";

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	private final HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();

	@ParameterizedTest
	@CsvSource({ "POST, /api/internal/auth/login", "POST, /api/internal/auth/invitation",
			"POST, /api/internal/auth/invitation/redeem", "POST, /api/internal/auth/reset",
			"POST, /api/internal/auth/reset/redeem", "GET, /healthz", "GET, /readyz" })
	void aBodyOverTheLimitIsRefusedWithAndWithoutALength(String method, String path) throws Exception {
		byte[] tooLarge = login(AnonymousBodyLimit.MAX_BODY_BYTES + 1);

		HttpResponse<String> declared = send(method, path, JSON, BodyPublishers.ofByteArray(tooLarge));
		HttpResponse<String> chunked = send(method, path, JSON, chunked(tooLarge));

		assertThat(declared.statusCode()).isEqualTo(413);
		assertThat(chunked.statusCode()).isEqualTo(413);
		assertThat(chunked.headers().firstValue("Content-Type")).hasValue("application/json");
		assertThat(chunked.body()).isEqualTo("{\"detail\":\"request body exceeds 16384 bytes\"}");
	}

	@ParameterizedTest
	@CsvSource({ "PUT", "PATCH", "DELETE" })
	void aFormIsNotReadBeforeTheLimitApplies(String method) throws Exception {
		byte[] tooLarge = "a".repeat(AnonymousBodyLimit.MAX_BODY_BYTES + 1).getBytes(StandardCharsets.UTF_8);

		assertThat(send(method, "/", FORM, chunked(tooLarge)).statusCode()).isEqualTo(413);
	}

	@Test
	void ingestReadsABodySentAsAFormAsAnEnvelope(CapturedOutput output) throws Exception {
		String envelope = "{}\n{\"type\":\"event\"}\n" + "x".repeat(AnonymousBodyLimit.MAX_BODY_BYTES);

		HttpResponse<String> response = send("POST", "/api/999999/envelope/", FORM,
				chunked(envelope.getBytes(StandardCharsets.UTF_8)));

		assertThat(response.statusCode()).isEqualTo(403);
		assertThat(output).doesNotContain("InvalidParameterException");
	}

	@Test
	void aMultipartLoginIsRefusedWithoutAServerError() throws Exception {
		String body = "--b\r\nContent-Disposition: form-data; name=\"email\"\r\n\r\na\r\n--b--\r\n";

		assertThat(send("POST", "/api/internal/auth/login", "multipart/form-data; boundary=b",
				BodyPublishers.ofString(body)).statusCode()).isBetween(400, 499);
	}

	@Test
	void aBodyOfExactlyTheLimitReachesTheLogin() throws Exception {
		byte[] largest = login(AnonymousBodyLimit.MAX_BODY_BYTES);

		assertThat(send("POST", "/api/internal/auth/login", JSON, BodyPublishers.ofByteArray(largest)).statusCode())
			.isEqualTo(401);
		assertThat(send("POST", "/api/internal/auth/login", JSON, chunked(largest)).statusCode()).isEqualTo(401);
	}

	@Test
	void aBodyOnAGetIsNotEvenParsed() throws Exception {
		assertThat(send("GET", "/healthz", JSON, BodyPublishers.ofString("not json")).statusCode()).isEqualTo(200);
		assertThat(send("POST", "/api/internal/auth/login", JSON, BodyPublishers.ofString("not json")).statusCode())
			.isEqualTo(400);
	}

	@Test
	void signInsForTheSameAccountTakeTurnsAndTheRestAreToldToRetry() {
		List<Integer> statuses = new ArrayList<>();
		HttpRequest request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/internal/auth/login"))
			.header("Content-Type", JSON)
			.POST(BodyPublishers.ofString("{\"email\":\"admin@test.local\",\"password\":\"wrong-password\"}"))
			.build();

		Stream.generate(() -> http.sendAsync(request, BodyHandlers.ofString()))
			.limit(150)
			.toList()
			.forEach(response -> statuses.add(response.join().statusCode()));

		assertThat(statuses).containsOnly(401, 429).contains(401, 429);
	}

	@Test
	void aBrokenBodyIsABadRequest() throws Exception {
		try (Socket socket = new Socket("localhost", port)) {
			socket.getOutputStream()
				.write(("POST /api/internal/auth/login HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n"
						+ "Transfer-Encoding: chunked\r\n\r\nnot-a-chunk-size\r\n")
					.getBytes(StandardCharsets.US_ASCII));

			assertThat(new String(socket.getInputStream().readNBytes(12), StandardCharsets.US_ASCII))
				.isEqualTo("HTTP/1.1 400");
		}
	}

	@Test
	void aLargerBodyStillWorksWithASession() throws Exception {
		String session = TestSessions.login(new HttpTestClient(), port, "admin@test.local", "test-password");
		String body = "{\"current_password\":\"" + "x".repeat(AnonymousBodyLimit.MAX_BODY_BYTES)
				+ "\",\"new_password\":\"long-enough\"}";

		HttpResponse<String> response = send("POST", "/api/internal/auth/password", JSON, BodyPublishers.ofString(body),
				"Cookie", session);

		assertThat(response.statusCode()).isEqualTo(401);
		assertThat(response.body()).contains("current password is incorrect");
	}

	@Test
	void aLargerBodyStillWorksWithAnApiToken() throws Exception {
		String token = ApiTokenRows.insert(jdbc, "body-limit", "telemetry:read");
		String body = "{}" + " ".repeat(AnonymousBodyLimit.MAX_BODY_BYTES);

		HttpResponse<String> response = send("POST", "/api/agent/tools/list_projects", JSON,
				BodyPublishers.ofString(body), "Authorization", "Bearer " + token);

		assertThat(response.statusCode()).isEqualTo(200);
	}

	@Test
	void aLargerBodyStillReachesIngest() throws Exception {
		String body = "{}\n{\"type\":\"event\"}\n" + "x".repeat(AnonymousBodyLimit.MAX_BODY_BYTES);

		HttpResponse<String> response = send("POST", "/api/999999/envelope/", "application/x-sentry-envelope",
				BodyPublishers.ofString(body));

		assertThat(response.statusCode()).isEqualTo(403);
	}

	private static byte[] login(int bytes) {
		String start = "{\"email\":\"nobody@test.local\",\"password\":\"";
		String end = "\"}";
		return (start + "x".repeat(bytes - start.length() - end.length()) + end).getBytes(StandardCharsets.UTF_8);
	}

	private static BodyPublisher chunked(byte[] body) {
		return BodyPublishers.ofInputStream(() -> new ByteArrayInputStream(body));
	}

	private HttpResponse<String> send(String method, String path, String contentType, BodyPublisher body,
			String... headers) throws IOException, InterruptedException {
		HttpRequest.Builder request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
			.header("Content-Type", contentType)
			.method(method, body);
		if (headers.length > 0) {
			request.headers(headers);
		}
		return http.send(request.build(), BodyHandlers.ofString());
	}
}
