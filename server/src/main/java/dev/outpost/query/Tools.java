package dev.outpost.query;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
class Tools {

	private static final Logger log = LoggerFactory.getLogger(Tools.class);

	private static final int REFERENCE_LENGTH = 8;

	private static final int LONGEST_REFUSAL_CHARS = 5_000;

	private final Map<String, Tool> byName = new LinkedHashMap<>();

	private final ResponseBudget budget;

	Tools(List<Tool> tools, ObjectMapper mapper) {
		tools.forEach(tool -> byName.put(tool.declaration().name(), tool));
		this.budget = new ResponseBudget(mapper);
	}

	List<ToolDeclaration> declarations() {
		return byName.values().stream().map(Tool::declaration).toList();
	}

	Optional<ToolAnswer> call(String name, Map<String, Object> arguments) {
		return Optional.ofNullable(byName.get(name)).map(tool -> answer(tool, arguments));
	}

	private ToolAnswer answer(Tool tool, Map<String, Object> arguments) {
		String name = tool.declaration().name();
		long started = System.nanoTime();
		Set<String> inputs = Set.of();
		try {
			ToolArguments read = tool.declaration().read(arguments);
			inputs = new TreeSet<>(read.supplied().keySet());
			String text = budget.write(tool.call(read), tool.fieldsAnotherToolReturnsWhole());
			log.debug("Tool {} answered {} characters in {} ms, inputs supplied: {}", name, text.length(),
					millisSince(started), inputs);
			return new ToolAnswer(ToolAnswer.Kind.ANSWERED, text);
		}
		catch (RefusedInputException e) {
			log.debug("Tool {} refused its inputs, inputs supplied: {}", name, inputs);
			return new ToolAnswer(ToolAnswer.Kind.REFUSED,
					ResponseBudget.cut(e.getMessage(), LONGEST_REFUSAL_CHARS));
		}
		catch (StatementTimeoutException e) {
			log.warn("Tool {} timed out after {} ms (limit {} s), inputs supplied: {}", name, millisSince(started),
					e.limitSeconds(), inputs);
			return new ToolAnswer(ToolAnswer.Kind.TIMED_OUT,
					"The query ran for " + e.limitSeconds() + " seconds, Outpost's limit for Tools, and was cancelled. "
							+ (tool.canBeNarrowed() ? "Narrow it, such as with a shorter window or fewer Projects."
									: "Calling again later may work."));
		}
		catch (RuntimeException e) {
			String reference = UUID.randomUUID().toString().substring(0, REFERENCE_LENGTH);
			log.error("Tool {} failed (reference {})", tool.declaration().name(), reference, e);
			return new ToolAnswer(ToolAnswer.Kind.FAILED,
					"Outpost failed to answer (reference " + reference + "). Calling again may work.");
		}
	}

	private static long millisSince(long started) {
		return Duration.ofNanos(System.nanoTime() - started).toMillis();
	}

}
