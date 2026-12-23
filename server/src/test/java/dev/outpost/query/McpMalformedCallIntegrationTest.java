package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.McpTestClient;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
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
class McpMalformedCallIntegrationTest {

	private static final int LARGER_THAN_ANY_BUFFER = 20 * 1024 * 1024;

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	private final HttpTestClient rest = new HttpTestClient();

	String token;

	String session;

	@BeforeEach
	void openASession() {
		token = ApiTokenRows.insert(jdbc, "malformed " + UUID.randomUUID(), ApiTokenService.SCOPE_TELEMETRY_READ);
		McpTestClient client = new McpTestClient(port, mapper);
		session = client.post(client.initialize(), token).getHeaders().getFirst("Mcp-Session-Id");
	}

	@ParameterizedTest
	@ValueSource(strings = {
			"{\"name\": \"list_projects\", \"arguments\": []}",
			"{\"name\": \"list_projects\", \"arguments\": [{\"limit\": 1}]}",
			"{\"name\": \"list_projects\", \"arguments\": \"{}\"}",
			"{\"name\": \"list_projects\", \"arguments\": 7}",
			"{\"name\": \"list_projects\", \"arguments\": true}",
			"{\"name\": {\"tool\": \"list_projects\"}, \"arguments\": {}}",
			"{\"name\": \"list_projects\", \"_meta\": []}",
			"[\"list_projects\"]",
			"\"list_projects\"",
			"null" })
	void aToolCallWhoseParamsCannotBeReadIsAnsweredWithWhatToSendInstead(String params) {
		assertRefused(send("{\"jsonrpc\": \"2.0\", \"id\": 7, \"method\": \"tools/call\", \"params\": " + params + "}"),
				"7");
	}

	@Test
	void aToolCallWithoutParamsIsAnsweredWithWhatToSendInstead() {
		assertRefused(send("{\"jsonrpc\": \"2.0\", \"id\": 7, \"method\": \"tools/call\"}"), "7");
	}

	@Test
	void theErrorCarriesTheIdOfItsRequestAsItWasSent() {
		for (String id : List.of("0", "9007199254740993", "\"7\"", "\"größe-✓\"")) {
			assertRefused(send(toolCall(id, "list_projects", "[]")), id);
		}
	}

	@Test
	void theSessionAnswersTheNextCallAsIfNothingHappened() {
		assertRefused(send(toolCall("1", "list_projects", "[]")), "1");

		assertThat(result(send(toolCall("2", "list_projects", "{}"))).path("isError").asBoolean()).isFalse();
	}

	@Test
	void aToolCallWithoutArgumentsOrWithNullForThemStillAnswers() {
		for (String params : List.of("{\"name\": \"list_projects\"}", "{\"name\": \"list_projects\", \"arguments\": null}",
				"{\"name\": \"list_projects\", \"arguments\": {}, \"_meta\": {\"progressToken\": 1}, \"extra\": []}")) {
			ResponseEntity<String> response = send(
					"{\"jsonrpc\": \"2.0\", \"id\": 7, \"method\": \"tools/call\", \"params\": " + params + "}");

			assertThat(response.getHeaders().getContentType()).as(params)
				.satisfies(type -> assertThat(type.isCompatibleWith(MediaType.TEXT_EVENT_STREAM)).isTrue());
			assertThat(result(response).path("isError").asBoolean()).as(params).isFalse();
		}
	}

	@Test
	void aToolCallOfManyMegabytesReachesItsToolWhole() {
		String text = "é".repeat(LARGER_THAN_ANY_BUFFER / 2);
		JsonNode result = result(send(toolCall("7", "list_issues", "{\"cursor\": \"" + text + "\", \"beyond\": 1}")));

		assertThat(result.path("isError").asBoolean()).isTrue();
		assertThat(result.path("content").get(0).path("text").asString()).startsWith("Unknown input 'beyond'");
	}

	@Test
	void aMalformedCallOutsideASessionIsStillToldAboutTheSession() {
		String malformed = toolCall("7", "list_projects", "[]");

		assertThat(send(malformed, token, UUID.randomUUID().toString()).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		ResponseEntity<String> withoutSession = send(malformed, token, null);
		assertThat(withoutSession.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(withoutSession.getBody()).contains("Session ID missing");
	}

	@Test
	void aMalformedCallThatAsksForNoAnswerGetsNone() {
		ResponseEntity<String> response = send(
				"{\"jsonrpc\": \"2.0\", \"method\": \"tools/call\", \"params\": {\"name\": \"list_projects\", \"arguments\": []}}");

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
		assertThat(response.getBody()).isNullOrEmpty();
	}

	@Test
	void aRequestThatIsNoPostIsStillAnsweredByTheTransport() {
		HttpHeaders headers = new HttpHeaders();
		headers.setBearerAuth(token);
		headers.set(HttpHeaders.ACCEPT, "text/event-stream");
		for (HttpMethod method : List.of(HttpMethod.GET, HttpMethod.DELETE)) {
			ResponseEntity<String> response = rest.exchange("http://localhost:" + port + "/mcp", method,
					new HttpEntity<>(headers), String.class);

			assertThat(response.getStatusCode()).as("%s", method).isEqualTo(HttpStatus.BAD_REQUEST);
			assertThat(response.getBody()).as("%s", method).contains("Session ID required");
		}

		headers.set("Mcp-Session-Id", session);
		assertThat(rest.exchange("http://localhost:" + port + "/mcp", HttpMethod.DELETE, new HttpEntity<>(headers),
				String.class).getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(send(toolCall("7", "list_projects", "{}")).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void aBodyThatIsNoMessageIsStillABadRequest() {
		for (String body : List.of("nonsense", "[]", "{}", "")) {
			assertThat(send(body).getStatusCode()).as(body).isEqualTo(HttpStatus.BAD_REQUEST);
		}
	}

	@Test
	void aContentTypeThatCannotBeReadIsStillABadRequest() throws IOException {
		for (String type : List.of("garbage", "application/json; charset=nope", "*/json")) {
			assertThat(statusLine(token, type, "Content-Length: 2", "{}")).as(type).contains(" 400");
		}
	}

	@Test
	void anUnknownTokenIsRefusedBeforeTheBodyArrives() throws IOException {
		assertThat(statusLine("outpost_deadbeef", "application/json", "Content-Length: 100000", "")).contains(" 401");
	}

	@Test
	void aBodyThatBreaksOffIsStillABadRequest() throws IOException {
		assertThat(statusLine(token, "application/json", "Transfer-Encoding: chunked", "no chunk size\r\n")).contains(" 400");
	}

	private void assertRefused(ResponseEntity<String> response, String id) {
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getBody()).as("the answer to a malformed call").isNotBlank();
		assertThat(response.getHeaders().getContentType()).isEqualTo(MediaType.APPLICATION_JSON);
		JsonNode answer = mapper.readTree(response.getBody());
		assertThat(answer.propertyNames()).containsExactlyInAnyOrder("jsonrpc", "id", "error");
		assertThat(answer.path("jsonrpc").asString()).isEqualTo("2.0");
		assertThat(answer.path("id")).isEqualTo(mapper.readTree(id));
		assertThat(answer.path("error").propertyNames()).containsExactlyInAnyOrder("code", "message");
		assertThat(answer.path("error").path("code").asInt()).isEqualTo(-32602);
		assertThat(answer.path("error").path("message").asString())
			.isEqualTo("The params of tools/call must be an object: name is a string, and arguments and _meta, if sent, are "
					+ "objects, such as {\"name\": \"list_issues\", \"arguments\": {\"limit\": 5}}.");
	}

	private static String toolCall(String id, String tool, String arguments) {
		return "{\"jsonrpc\": \"2.0\", \"id\": " + id + ", \"method\": \"tools/call\", \"params\": {\"name\": \"" + tool
				+ "\", \"arguments\": " + arguments + "}}";
	}

	private JsonNode result(ResponseEntity<String> response) {
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return new McpTestClient(port, mapper).unwrap(response.getBody()).path("result");
	}

	private ResponseEntity<String> send(String body) {
		return send(body, token, session);
	}

	private ResponseEntity<String> send(String body, String token, String session) {
		HttpHeaders headers = new HttpHeaders();
		headers.setContentType(MediaType.APPLICATION_JSON);
		headers.set(HttpHeaders.ACCEPT, "application/json, text/event-stream");
		headers.setBearerAuth(token);
		if (session != null) {
			headers.set("Mcp-Session-Id", session);
		}
		ResponseEntity<byte[]> response = rest.exchange("http://localhost:" + port + "/mcp", HttpMethod.POST,
				new HttpEntity<>(body.getBytes(StandardCharsets.UTF_8), headers), byte[].class);
		return new ResponseEntity<>(
				response.getBody() == null ? null : new String(response.getBody(), StandardCharsets.UTF_8),
				response.getHeaders(), response.getStatusCode());
	}

	private String statusLine(String token, String contentType, String bodyHeader, String sentOfTheBody) throws IOException {
		try (Socket socket = new Socket("localhost", port)) {
			socket.setSoTimeout(10_000);
			socket.getOutputStream().write(("""
					POST /mcp HTTP/1.1
					Host: localhost
					Authorization: Bearer %s
					Mcp-Session-Id: %s
					Accept: application/json, text/event-stream
					Content-Type: %s
					%s

					""".formatted(token, session, contentType, bodyHeader).replace("\n", "\r\n") + sentOfTheBody)
				.getBytes(StandardCharsets.US_ASCII));
			return new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII)).readLine();
		}
	}

}
