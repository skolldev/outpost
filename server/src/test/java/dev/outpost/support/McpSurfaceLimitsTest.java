package dev.outpost.support;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Map;
import org.junit.jupiter.api.Test;

class McpSurfaceLimitsTest {

	private static final String ADR = """
			| measured | cap (bytes) |
			|---|---|
			| tools/list result | 1000 |
			| one Tool definition | 300 |
			| instructions | 100 |
			| one Tool response | 2000 |
			""";

	@Test
	void eachItemIsHeldToItsAdrCap() {
		McpSurfaceLimits limits = McpSurfaceLimits.read(ADR);

		assertThat(limits.limit("tools/list")).isEqualTo(1000);
		assertThat(limits.limit("tool/list_issues")).isEqualTo(300);
		assertThat(limits.limit("instructions")).isEqualTo(100);
		assertThat(limits.limit("response/list_issues")).isEqualTo(2000);
	}

	@Test
	void theAgentApiBodyIsHeldToTheToolsListCapPlusTheInstructionsCap() {
		assertThat(McpSurfaceLimits.read(ADR).limit("agent-api")).isEqualTo(1100);
	}

	@Test
	void anAdrWithoutOneOfTheCapsIsRefused() {
		assertThatThrownBy(() -> McpSurfaceLimits.read(ADR.replace("| instructions | 100 |\n", "")))
			.hasMessageContaining("instructions");
	}

	@Test
	void anItemAtItsLimitPassesAndOneByteMoreFails() {
		McpSurfaceLimits limits = McpSurfaceLimits.read(ADR);

		assertThat(limits.report(Map.of("instructions", 100))).isEmpty();
		assertThat(limits.report(Map.of("instructions", 101))).isNotEmpty();
	}

	@Test
	void theReportSaysWhatToCutThenTheLargestToolsThenEachSizeAndLimit() {
		Map<String, Integer> measured = Map.of("tools/list", 12511, "tool/a", 1, "tool/b", 4, "tool/c", 3, "tool/d",
				3401);

		assertThat(McpSurfaceLimits.read(ADR.replace("1000", "12288").replace("300", "3400")).report(measured)).isEqualTo("""
				Don't raise the limit: cut a sentence that does not help choose the Tool, fill an input, or prevent \
				a misread, or move the fact into a result field, caveat or error message.
				Largest Tools: d 3,401 B, b 4 B, c 3 B.
				tool/d is 3,401 B; its limit is 3,400 B (ADR-0056).
				tools/list is 12,511 B; its limit is 12,288 B (ADR-0056).
				""");
	}

	@Test
	void aResponseOverItsLimitSaysToReturnLessRatherThanToCutASentence() {
		assertThat(McpSurfaceLimits.read(ADR).report(Map.of("response/get_trace", 2001))).isEqualTo("""
				Don't raise the limit: return less, by ending a list early with a next_cursor, cutting a long string \
				or leaving out a field, and say so in a caveat.
				Largest responses: get_trace 2,001 B.
				response/get_trace is 2,001 B; its limit is 2,000 B (ADR-0056).
				""");
	}

}
