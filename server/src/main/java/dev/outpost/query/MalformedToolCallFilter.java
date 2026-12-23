package dev.outpost.query;

import io.modelcontextprotocol.json.McpJsonDefaults;
import io.modelcontextprotocol.json.McpJsonMapper;
import io.modelcontextprotocol.spec.McpSchema;
import java.io.IOException;
import java.util.Optional;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.servlet.function.HandlerFilterFunction;
import org.springframework.web.servlet.function.HandlerFunction;
import org.springframework.web.servlet.function.ServerRequest;
import org.springframework.web.servlet.function.ServerResponse;

final class MalformedToolCallFilter implements HandlerFilterFunction<ServerResponse, ServerResponse> {

	private static final McpSchema.JSONRPCResponse.JSONRPCError WHAT_TO_SEND_INSTEAD = new McpSchema.JSONRPCResponse.JSONRPCError(
			McpSchema.ErrorCodes.INVALID_PARAMS,
			"The params of tools/call must be an object: name is a string, and arguments and _meta, if sent, are objects, "
					+ "such as {\"name\": \"list_issues\", \"arguments\": {\"limit\": 5}}.");

	private static final McpJsonMapper THE_SERVERS_OWN_MAPPER = McpJsonDefaults.getMapper();

	@Override
	public ServerResponse filter(ServerRequest request, HandlerFunction<ServerResponse> server) throws Exception {
		if (!request.method().equals(HttpMethod.POST)) {
			return server.handle(request);
		}
		byte[] body;
		try {
			body = request.body(byte[].class);
		}
		catch (IOException | IllegalArgumentException bodyOrItsTypeCannotBeRead) {
			return server.handle(request);
		}
		ServerRequest readable = ServerRequest.from(request).body(body).build();
		ServerResponse answer = server.handle(readable);
		if (answer.statusCode() != HttpStatus.OK) {
			return answer;
		}
		Optional<McpSchema.JSONRPCRequest> malformed = malformedToolCall(readable.body(String.class));
		return malformed.isEmpty() ? answer : refusal(malformed.get());
	}

	private static Optional<McpSchema.JSONRPCRequest> malformedToolCall(String body) throws IOException {
		return McpSchema.deserializeJsonRpcMessage(THE_SERVERS_OWN_MAPPER,
				body) instanceof McpSchema.JSONRPCRequest request && request.method().equals(McpSchema.METHOD_TOOLS_CALL)
				&& !canBeRead(request.params()) ? Optional.of(request) : Optional.empty();
	}

	private static boolean canBeRead(Object params) {
		try {
			return THE_SERVERS_OWN_MAPPER.convertValue(params, McpSchema.CallToolRequest.class) != null;
		}
		catch (IllegalArgumentException e) {
			return false;
		}
	}

	private static ServerResponse refusal(McpSchema.JSONRPCRequest request) throws IOException {
		return ServerResponse.ok()
			.contentType(MediaType.APPLICATION_JSON)
			.body(THE_SERVERS_OWN_MAPPER
				.writeValueAsBytes(McpSchema.JSONRPCResponse.error(request.id(), WHAT_TO_SEND_INSTEAD)));
	}

}
