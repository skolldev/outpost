package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.support.ApiTokenRows;
import dev.outpost.support.McpTestClient;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class ApprovedMcpSurfaceTest {

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	McpTestClient client;

	String token;

	JsonNode approved;

	@BeforeEach
	void setUp() throws IOException {
		client = new McpTestClient(port, mapper);
		token = ApiTokenRows.insert(jdbc, "approved-surface", ApiTokenService.SCOPE_TELEMETRY_READ);
		approved = mapper.readTree(new ClassPathResource("approved-mcp-surface.json").getContentAsByteArray());
	}

	@Test
	void theInstructionsAreTheApprovedOnes() {
		JsonNode handshake = client.unwrap(client.post(client.initialize(), token).getBody()).path("result");

		assertThat(handshake.path("instructions")).isEqualTo(approved.path("instructions"));
	}

	@Test
	void theToolsListResultIsTheApprovedOne() {
		JsonNode live = client.connect(token).rpc(token, "tools/list", Map.of());

		assertThat(live.propertyNames()).containsExactly("tools");
		assertThat(names(live)).isEqualTo(names(approved));
		for (int i = 0; i < approved.path("tools").size(); i++) {
			JsonNode tool = approved.path("tools").get(i);
			assertThat(live.path("tools").get(i)).as(tool.path("name").asString()).isEqualTo(tool);
		}
	}

	private static List<String> names(JsonNode surface) {
		return surface.path("tools").valueStream().map(tool -> tool.path("name").asString()).toList();
	}

}
