package dev.outpost.query;

import io.modelcontextprotocol.server.McpServerFeatures;
import io.modelcontextprotocol.spec.McpSchema;
import java.util.List;
import java.util.stream.Collectors;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.stereotype.Component;

@Component
class ToolErrorLines implements BeanPostProcessor {

	static final String ANNOTATED_TOOL_SPECIFICATIONS = "toolSpecs";

	@Override
	public Object postProcessAfterInitialization(Object bean, String beanName) {
		if (!ANNOTATED_TOOL_SPECIFICATIONS.equals(beanName) || !(bean instanceof List<?> specs)) {
			return bean;
		}
		return specs.stream().map(spec -> {
			if (!(spec instanceof McpServerFeatures.SyncToolSpecification tool)) {
				return spec;
			}
			return new McpServerFeatures.SyncToolSpecification(tool.tool(),
					(exchange, request) -> withoutRepeatedLines(tool.callHandler().apply(exchange, request)));
		}).toList();
	}

	private static McpSchema.CallToolResult withoutRepeatedLines(McpSchema.CallToolResult result) {
		if (!Boolean.TRUE.equals(result.isError())) {
			return result;
		}
		List<McpSchema.Content> content = result.content().stream().map(item -> {
			if (!(item instanceof McpSchema.TextContent text)) {
				return item;
			}
			return (McpSchema.Content) McpSchema.TextContent
				.builder(text.text().lines().distinct().collect(Collectors.joining("\n")))
				.build();
		}).toList();
		return McpSchema.CallToolResult.builder().content(content).isError(true).build();
	}

}
