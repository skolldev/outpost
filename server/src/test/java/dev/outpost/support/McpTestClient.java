package dev.outpost.support;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.NoOpResponseErrorHandler;
import org.springframework.web.client.RestTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

public final class McpTestClient {

	public static final String PROTOCOL_VERSION = "2025-06-18";

	private final RestTemplate rest = new RestTemplate(new JdkClientHttpRequestFactory());

	private final String baseUrl;

	private final ObjectMapper mapper;

	private String sessionId;

	public McpTestClient(int port, ObjectMapper mapper) {
		this.baseUrl = "http://localhost:" + port;
		this.mapper = mapper;
		this.rest.setErrorHandler(new NoOpResponseErrorHandler());
	}

	public RestTemplate rest() {
		return rest;
	}

	public String url(String path) {
		return baseUrl + path;
	}

	public McpTestClient connect(String token) {
		ResponseEntity<String> response = post(initialize(), token);
		assertThat(response.getStatusCode()).as("initialize: %s", response.getBody()).isEqualTo(HttpStatus.OK);
		sessionId = response.getHeaders().getFirst("Mcp-Session-Id");

		ResponseEntity<String> initialized = post(Map.of("jsonrpc", "2.0", "method", "notifications/initialized"),
				token);
		assertThat(initialized.getStatusCode().is2xxSuccessful()).isTrue();
		return this;
	}

	public Map<String, Object> initialize() {
		return Map.of("jsonrpc", "2.0", "id", "init", "method", "initialize", "params",
				Map.of("protocolVersion", PROTOCOL_VERSION, "capabilities", Map.of(), "clientInfo",
						Map.of("name", "outpost-integration-test", "version", "1.0.0")));
	}

	public JsonNode rpc(String token, String method, Map<String, Object> params) {
		ResponseEntity<String> response = post(
				Map.of("jsonrpc", "2.0", "id", UUID.randomUUID().toString(), "method", method, "params", params),
				token);
		assertThat(response.getStatusCode()).as("%s: %s", method, response.getBody()).isEqualTo(HttpStatus.OK);
		JsonNode body = unwrap(response.getBody());
		assertThat(body.has("error")).as("JSON-RPC error from %s: %s", method, response.getBody()).isFalse();
		return body.path("result");
	}

	public JsonNode callTool(String token, String name, Map<String, Object> arguments) {
		JsonNode result = rpc(token, "tools/call", Map.of("name", name, "arguments", arguments));
		assertThat(result.path("isError").asBoolean(false)).as("%s failed: %s", name, result).isFalse();
		assertThat(result.path("structuredContent").isObject()).as("%s returned no structured result: %s", name,
				result).isTrue();
		return result.path("structuredContent");
	}

	public String callToolExpectingError(String token, String name, Map<String, Object> arguments) {
		JsonNode result = rpc(token, "tools/call", Map.of("name", name, "arguments", arguments));
		assertThat(result.path("isError").asBoolean()).as("%s was expected to fail: %s", name, result).isTrue();
		String text = result.path("content").get(0).path("text").asString();
		assertThat(text.lines()).as("%s repeated a line of its error: %s", name, text).doesNotHaveDuplicates();
		return text;
	}

	public ResponseEntity<String> post(Map<String, Object> body, String token) {
		HttpHeaders headers = new HttpHeaders();
		headers.setContentType(MediaType.APPLICATION_JSON);
		headers.set(HttpHeaders.ACCEPT, "application/json, text/event-stream");
		if (token != null) {
			headers.setBearerAuth(token);
		}
		if (sessionId != null) {
			headers.set("Mcp-Session-Id", sessionId);
		}
		ResponseEntity<byte[]> response = rest.exchange(url("/mcp"), HttpMethod.POST,
				new HttpEntity<>(mapper.writeValueAsString(body), headers), byte[].class);
		String text = response.getBody() == null ? null : new String(response.getBody(), StandardCharsets.UTF_8);
		return new ResponseEntity<>(text, response.getHeaders(), response.getStatusCode());
	}

	public JsonNode unwrap(String body) {
		assertThat(body).isNotBlank();
		if (!body.stripLeading().startsWith("{")) {
			String data = body.lines()
				.filter(line -> line.startsWith("data:"))
				.map(line -> line.substring("data:".length()).strip())
				.findFirst()
				.orElseThrow(() -> new AssertionError("no SSE data frame in: " + body));
			return mapper.readTree(data);
		}
		return mapper.readTree(body);
	}

}
