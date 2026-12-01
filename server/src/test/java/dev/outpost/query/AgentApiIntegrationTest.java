package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.support.McpTestClient;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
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
class AgentApiIntegrationTest {

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	McpTestClient mcp;

	String readToken;

	String writeOnlyToken;

	@BeforeEach
	void setUp() {
		mcp = new McpTestClient(port, mapper);
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		jdbc.sql("DELETE FROM api_token").update();
		jdbc.sql("INSERT INTO project (slug, name, platform) VALUES ('shop', 'Shop', 'java')").update();
		readToken = insertTokenRowByHand("agent", ApiTokenService.SCOPE_TELEMETRY_READ);
		writeOnlyToken = insertTokenRowByHand("ci", ApiTokenService.SCOPE_ARTIFACTS_WRITE);
	}

	@Test
	void theRootDescribesTheSameToolsAndSchemasAsTheMcpSurface() {
		ResponseEntity<String> response = get("/api/agent", readToken);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		JsonNode root = mapper.readTree(response.getBody());
		assertThat(root.path("instructions").asString()).contains("list_projects", "caveats");
		Map<String, JsonNode> agentTools = byName(root.path("tools"));
		Map<String, JsonNode> mcpTools = byName(
				mcp.connect(readToken).rpc(readToken, "tools/list", Map.of()).path("tools"));
		assertThat(agentTools.keySet()).containsExactlyInAnyOrderElementsOf(mcpTools.keySet());
		agentTools.forEach((name, tool) -> {
			assertThat(tool.path("description").asString()).as(name)
				.isEqualTo(mcpTools.get(name).path("description").asString());
			assertThat(tool.path("input_schema")).as(name).isEqualTo(mcpTools.get(name).path("inputSchema"));
			assertThat(tool.has("output_schema")).as(name).isFalse();
		});
	}

	@Test
	void callingAToolReturnsTheSamePayloadAsTheMcpSurface() {
		ResponseEntity<String> response = call("list_projects", Map.of(), readToken);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		assertThat(response.getHeaders().getContentType()).isNotNull()
			.satisfies(type -> assertThat(type.isCompatibleWith(MediaType.APPLICATION_JSON)).isTrue());
		JsonNode viaMcp = mcp.connect(readToken).callTool(readToken, "list_projects", Map.of());
		assertThat(mapper.readTree(response.getBody())).isEqualTo(viaMcp);
		assertThat(viaMcp.path("projects").get(0).path("slug").asString()).isEqualTo("shop");
	}

	@Test
	void refusedInputIsABadRequestCarryingTheSameSentenceAsTheMcpSurface() {
		mcp.connect(readToken);
		for (Map<String, Object> arguments : List.<Map<String, Object>>of(Map.of("project_slugs", List.of("nope")),
				Map.of("status", "any"))) {
			ResponseEntity<String> response = call("find_issues", arguments, readToken);

			assertThat(response.getStatusCode()).as("%s", arguments).isEqualTo(HttpStatus.BAD_REQUEST);
			String error = mapper.readTree(response.getBody()).path("error").asString();
			assertThat(error).as("%s", arguments).isNotBlank().doesNotContain("\n");
			assertThat(mcp.callToolExpectingError(readToken, "find_issues", arguments).lines())
				.as("%s", arguments)
				.contains(error);
		}
	}

	@Test
	void anUnknownToolIsNotFoundAndSaysWhereTheListIs() {
		ResponseEntity<String> response = call("drop_tables", Map.of(), readToken);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(mapper.readTree(response.getBody()).path("error").asString()).contains("drop_tables",
				"GET /api/agent");
	}

	@Test
	void noTokenOrAnUnknownTokenIsUnauthorized() {
		assertThat(get("/api/agent", null).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
		assertThat(call("list_projects", Map.of(), "outpost_deadbeef").getStatusCode())
			.isEqualTo(HttpStatus.UNAUTHORIZED);
	}

	@Test
	void aTokenWithoutTelemetryReadIsForbidden() {
		assertThat(get("/api/agent", writeOnlyToken).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(call("list_projects", Map.of(), writeOnlyToken).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
	}

	@Test
	void aUiSessionDoesNotOpenTheAgentApi() {
		ResponseEntity<String> login = mcp.rest().postForEntity(mcp.url("/api/internal/auth/login"),
				Map.of("email", "admin@test.local", "password", "test-password"), String.class);
		assertThat(login.getStatusCode()).isEqualTo(HttpStatus.OK);
		HttpHeaders headers = headers(null);
		headers.set(HttpHeaders.COOKIE, login.getHeaders().getFirst(HttpHeaders.SET_COOKIE).split(";")[0]);

		ResponseEntity<String> response = mcp.rest().exchange(mcp.url("/api/agent/tools/list_projects"),
				HttpMethod.POST, new HttpEntity<>("{}", headers), String.class);

		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
	}

	private static Map<String, JsonNode> byName(JsonNode tools) {
		return tools.valueStream()
			.collect(Collectors.toMap(tool -> tool.path("name").asString(), Function.identity()));
	}

	private ResponseEntity<String> get(String path, String token) {
		return mcp.rest().exchange(mcp.url(path), HttpMethod.GET, new HttpEntity<>(headers(token)), String.class);
	}

	private ResponseEntity<String> call(String tool, Map<String, Object> arguments, String token) {
		return mcp.rest().exchange(mcp.url("/api/agent/tools/" + tool), HttpMethod.POST,
				new HttpEntity<>(mapper.writeValueAsString(arguments), headers(token)), String.class);
	}

	private static HttpHeaders headers(String token) {
		HttpHeaders headers = new HttpHeaders();
		headers.setContentType(MediaType.APPLICATION_JSON);
		if (token != null) {
			headers.setBearerAuth(token);
		}
		return headers;
	}

	private String insertTokenRowByHand(String name, String scope) {
		String secret = "outpost_" + UUID.randomUUID().toString().replace("-", "");
		jdbc.sql("INSERT INTO api_token (name, token_hash, scopes) VALUES (?, ?, string_to_array(?, ','))")
			.param(name)
			.param(sha256AsApiTokenServiceStoresIt(secret))
			.param(scope)
			.update();
		return secret;
	}

	private static String sha256AsApiTokenServiceStoresIt(String value) {
		try {
			return HexFormat.of()
				.formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
		}
		catch (NoSuchAlgorithmException e) {
			throw new IllegalStateException(e);
		}
	}

}
