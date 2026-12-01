package dev.outpost.query;

import io.modelcontextprotocol.json.McpJsonDefaults;
import io.modelcontextprotocol.server.McpServerFeatures;
import io.modelcontextprotocol.spec.McpSchema;
import io.modelcontextprotocol.util.ToolInputValidator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/agent")
class AgentApiController {

	record AgentApiDescription(String instructions, List<ToolDescription> tools) {
	}

	record ToolDescription(String name, String description, Map<String, Object> inputSchema) {
	}

	record AgentApiError(String error) {
	}

	private final String instructions;

	private final Map<String, McpServerFeatures.SyncToolSpecification> tools;

	AgentApiController(@Value("${spring.ai.mcp.server.instructions}") String instructions,
			@Qualifier(ToolErrorLines.ANNOTATED_TOOL_SPECIFICATIONS) List<McpServerFeatures.SyncToolSpecification> tools) {
		this.instructions = instructions;
		this.tools = tools.stream()
			.collect(Collectors.toMap(spec -> spec.tool().name(), Function.identity(), (a, b) -> a,
					LinkedHashMap::new));
	}

	@GetMapping
	AgentApiDescription describe() {
		return new AgentApiDescription(instructions, tools.values()
			.stream()
			.map(McpServerFeatures.SyncToolSpecification::tool)
			.map(tool -> new ToolDescription(tool.name(), tool.description(), tool.inputSchema()))
			.toList());
	}

	@PostMapping("/tools/{name}")
	ResponseEntity<Object> call(@PathVariable String name, @RequestBody(required = false) @Nullable Map<String, Object> arguments) {
		McpServerFeatures.SyncToolSpecification spec = tools.get(name);
		if (spec == null) {
			return ResponseEntity.status(HttpStatus.NOT_FOUND)
				.body(new AgentApiError("no Tool is named '" + name + "'; GET /api/agent lists the Tools this "
						+ "installation offers"));
		}
		Map<String, Object> supplied = arguments == null ? Map.of() : arguments;
		McpSchema.CallToolResult refused = ToolInputValidator.validate(spec.tool(), supplied, true,
				McpJsonDefaults.getSchemaValidator());
		McpSchema.CallToolResult result = refused != null ? refused
				: spec.callHandler().apply(null, McpSchema.CallToolRequest.builder(name).arguments(supplied).build());
		if (Boolean.TRUE.equals(result.isError())) {
			String error = text(result);
			HttpStatus status = error.contains(ToolSupport.QUERY_CANCELLED) ? HttpStatus.SERVICE_UNAVAILABLE
					: HttpStatus.BAD_REQUEST;
			return ResponseEntity.status(status).body(new AgentApiError(error));
		}
		return ResponseEntity.ok(result.structuredContent());
	}

	private static String text(McpSchema.CallToolResult result) {
		return result.content()
			.stream()
			.filter(McpSchema.TextContent.class::isInstance)
			.map(content -> ((McpSchema.TextContent) content).text())
			.collect(Collectors.joining("\n"));
	}

}
