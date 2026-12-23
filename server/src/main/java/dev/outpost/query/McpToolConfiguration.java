package dev.outpost.query;

import io.modelcontextprotocol.server.McpServer;
import io.modelcontextprotocol.server.McpServerFeatures;
import io.modelcontextprotocol.spec.McpSchema;
import java.util.List;
import java.util.Map;
import org.springframework.ai.mcp.customizer.McpServerCustomizer;
import org.springframework.ai.mcp.server.webmvc.transport.WebMvcStreamableServerTransportProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.function.RouterFunction;
import org.springframework.web.servlet.function.ServerResponse;

@Configuration(proxyBeanMethods = false)
class McpToolConfiguration {

	@Bean
	List<McpServerFeatures.SyncToolSpecification> mcpToolSpecifications(Tools tools) {
		return tools.declarations().stream().map(tool -> specification(tool, tools)).toList();
	}

	@Bean
	McpServerCustomizer<McpServer.SyncSpecification<?>> toolInputsAreReadByTheirDeclaration() {
		return server -> server.validateToolInputs(false);
	}

	@Bean
	RouterFunction<ServerResponse> webMvcStreamableServerRouterFunction(WebMvcStreamableServerTransportProvider server) {
		return server.getRouterFunction().filter(new MalformedToolCallFilter());
	}

	private static McpServerFeatures.SyncToolSpecification specification(ToolDeclaration declaration, Tools tools) {
		McpSchema.Tool tool = McpSchema.Tool.builder(declaration.name(), declaration.inputSchema())
			.description(declaration.description())
			.annotations(McpSchema.ToolAnnotations.builder().readOnlyHint(true).openWorldHint(false).build())
			.build();
		return new McpServerFeatures.SyncToolSpecification(tool, (exchange, request) -> {
			Map<String, Object> arguments = request.arguments() == null ? Map.of() : request.arguments();
			ToolAnswer answer = tools.call(declaration.name(), arguments).orElseThrow();
			return McpSchema.CallToolResult.builder()
				.addTextContent(answer.text())
				.isError(answer.kind() != ToolAnswer.Kind.ANSWERED)
				.build();
		});
	}

}
