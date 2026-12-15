package dev.outpost.support;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Map;
import java.util.TreeMap;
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
	void anItemWithoutABaselineEntryIsHeldToItsAdrCap() {
		McpSurfaceLimits limits = McpSurfaceLimits.read(ADR, "");

		assertThat(limits.limit("tools/list")).isEqualTo(1000);
		assertThat(limits.limit("tool/list_issues")).isEqualTo(300);
		assertThat(limits.limit("instructions")).isEqualTo(100);
		assertThat(limits.limit("response/list_issues")).isEqualTo(2000);
	}

	@Test
	void theAgentApiBodyIsHeldToTheToolsListCapPlusTheInstructionsCap() {
		assertThat(McpSurfaceLimits.read(ADR, "").limit("agent-api")).isEqualTo(1100);
	}

	@Test
	void aBaselineEntryReplacesTheCapWhetherItIsAboveOrBelowIt() {
		McpSurfaceLimits limits = McpSurfaceLimits.read(ADR, "tool/get_trace 250\ntools/list 3500\n");

		assertThat(limits.limit("tools/list")).isEqualTo(3500);
		assertThat(limits.limit("tool/get_trace")).isEqualTo(250);
	}

	@Test
	void anAdrWithoutOneOfTheCapsIsRefused() {
		assertThatThrownBy(() -> McpSurfaceLimits.read(ADR.replace("| instructions | 100 |\n", ""), ""))
			.hasMessageContaining("instructions");
	}

	@Test
	void anItemAtItsLimitPassesAndOneByteMoreFails() {
		McpSurfaceLimits limits = McpSurfaceLimits.read(ADR, "");

		assertThat(limits.report(Map.of("instructions", 100))).isEmpty();
		assertThat(limits.report(Map.of("instructions", 101))).isNotEmpty();
	}

	@Test
	void theReportSaysWhatToCutThenTheLargestToolsThenEachSizeAndLimit() {
		Map<String, Integer> measured = Map.of("tools/list", 12511, "tool/a", 1, "tool/b", 4, "tool/c", 3, "tool/d",
				3401);

		assertThat(McpSurfaceLimits.read(ADR.replace("1000", "12288"), "tool/d 3400").report(measured)).isEqualTo("""
				Don't raise the limit: cut a sentence that does not help choose the Tool, fill an input, or prevent \
				a misread, or move the fact into a result field, caveat or error message.
				Largest Tools: d 3,401 B, b 4 B, c 3 B.
				tool/d is 3,401 B; its limit is 3,400 B (server/config/mcp-surface-baseline.txt; ADR-0056 caps it \
				at 300 B).
				tools/list is 12,511 B; its limit is 12,288 B (ADR-0056; after a rename, rename its line in \
				server/config/mcp-surface-baseline.txt).
				""");
	}

	@Test
	void aResponseOverItsLimitSaysToReturnLessRatherThanToCutASentence() {
		assertThat(McpSurfaceLimits.read(ADR, "").report(Map.of("response/get_trace", 2001))).isEqualTo("""
				Don't raise the limit: return less, by ending a list early with a next_cursor, cutting a long string \
				or leaving out a field, and say so in a caveat.
				Largest responses: get_trace 2,001 B.
				response/get_trace is 2,001 B; its limit is 2,000 B (ADR-0056).
				""");
	}

	@Test
	void updatingLowersAnEntryThatShrank() {
		McpSurfaceLimits limits = McpSurfaceLimits.read(ADR, "tool/a 3400\ntools/list 3500\n");

		assertThat(limits.loweredTo(new TreeMap<>(Map.of("tool/a", 3399, "tools/list", 3500))).baselineText())
			.isEqualTo("tool/a 3399\ntools/list 3500\n");
	}

	@Test
	void updatingRefusesAltogetherWhenAnEntryGrew() {
		McpSurfaceLimits limits = McpSurfaceLimits.read(ADR, "tool/a 3400\ntool/b 900\n");

		assertThatThrownBy(() -> limits.loweredTo(Map.of("tool/a", 3401, "tool/b", 800)))
			.hasMessageContaining("tool/a is 3,401 B; its limit is 3,400 B");
	}

	@Test
	void updatingAfterARenameRefusesAndSaysToRenameTheLineInsteadOfLosingTheRecordedSize() {
		McpSurfaceLimits limits = McpSurfaceLimits.read(ADR, "tool/old_name 3400\n");

		assertThatThrownBy(() -> limits.loweredTo(Map.of("tool/new_name", 3400)))
			.hasMessageContaining("tool/new_name is 3,400 B; its limit is 300 B (ADR-0056; after a rename, rename its "
					+ "line in server/config/mcp-surface-baseline.txt)");
	}

	@Test
	void updatingRecordsANewItemThatFitsItsAdrCap() {
		assertThat(McpSurfaceLimits.read(ADR, "").loweredTo(Map.of("tool/new", 299)).limit("tool/new")).isEqualTo(299);
	}

	@Test
	void updatingRecordsAResponseWithTwoPercentToSpareBecauseItsSizeFollowsTheClock() {
		McpSurfaceLimits limits = McpSurfaceLimits.read(ADR, "response/get_trace 5000\n");

		assertThat(limits.loweredTo(Map.of("response/get_trace", 4000)).baselineText())
			.isEqualTo("response/get_trace 4080\n");
		assertThat(limits.loweredTo(Map.of("response/get_trace", 4950)).baselineText())
			.isEqualTo("response/get_trace 5000\n");
	}

	@Test
	void theSpareOfAResponseWithinItsAdrCapNeverLiftsItsLimitOverThatCap() {
		McpSurfaceLimits limits = McpSurfaceLimits.read(ADR, "response/get_trace 5000\n");

		assertThat(limits.loweredTo(Map.of("response/get_trace", 1990)).limit("response/get_trace")).isEqualTo(2000);
	}

	@Test
	void updatingDropsAnItemThatIsNoLongerMeasured() {
		assertThat(McpSurfaceLimits.read(ADR, "tool/gone 3400\n").loweredTo(Map.of()).baselineText()).isEmpty();
	}

}
