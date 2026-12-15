package dev.outpost.query;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.core.JacksonException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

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

	private final Tools tools;

	private final ObjectMapper mapper;

	AgentApiController(@Value("${spring.ai.mcp.server.instructions}") String instructions, Tools tools,
			ObjectMapper mapper) {
		this.instructions = instructions;
		this.tools = tools;
		this.mapper = mapper;
	}

	@GetMapping
	AgentApiDescription describe() {
		return new AgentApiDescription(instructions, tools.declarations()
			.stream()
			.map(tool -> new ToolDescription(tool.name(), tool.description(), tool.inputSchema()))
			.toList());
	}

	@PostMapping(path = "/tools/{name}", consumes = MediaType.APPLICATION_JSON_VALUE)
	ResponseEntity<Object> call(@PathVariable String name, @RequestBody(required = false) byte @Nullable [] body) {
		Optional<Map<String, Object>> arguments = arguments(body);
		if (arguments.isEmpty()) {
			return error(HttpStatus.BAD_REQUEST, "The body must be a JSON object of inputs, such as {} or "
					+ "{\"project_slugs\": [\"shop\"]}.");
		}
		return tools.call(name, arguments.get())
			.map(AgentApiController::response)
			.orElseGet(() -> error(HttpStatus.NOT_FOUND, "No Tool is named '" + name + "'. Tools: "
					+ tools.declarations().stream().map(ToolDeclaration::name).collect(Collectors.joining(", ")) + "."));
	}

	private Optional<Map<String, Object>> arguments(byte @Nullable [] body) {
		if (body == null) {
			return Optional.of(Map.of());
		}
		try {
			return Optional.ofNullable(mapper.readValue(body, new TypeReference<Map<String, Object>>() {
			}));
		}
		catch (JacksonException e) {
			return Optional.empty();
		}
	}

	private static ResponseEntity<Object> response(ToolAnswer answer) {
		return switch (answer.kind()) {
			case ANSWERED -> ResponseEntity.ok()
				.contentType(MediaType.APPLICATION_JSON)
				.body(answer.text().getBytes(StandardCharsets.UTF_8));
			case REFUSED -> error(HttpStatus.BAD_REQUEST, answer.text());
			case TIMED_OUT -> error(HttpStatus.SERVICE_UNAVAILABLE, answer.text());
			case FAILED -> error(HttpStatus.INTERNAL_SERVER_ERROR, answer.text());
		};
	}

	private static ResponseEntity<Object> error(HttpStatus status, String sentence) {
		return ResponseEntity.status(status).body(new AgentApiError(sentence));
	}

}
