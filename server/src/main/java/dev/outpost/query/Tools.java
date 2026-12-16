package dev.outpost.query;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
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
		try {
			Object result = tool.call(tool.declaration().read(arguments));
			return new ToolAnswer(ToolAnswer.Kind.ANSWERED, budget.write(result, tool.fieldsAnotherToolReturnsWhole()));
		}
		catch (RefusedInputException e) {
			return new ToolAnswer(ToolAnswer.Kind.REFUSED,
					ResponseBudget.cut(e.getMessage(), LONGEST_REFUSAL_CHARS));
		}
		catch (StatementTimeoutException e) {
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

}
