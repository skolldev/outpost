package dev.outpost.support;

import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.SortedMap;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

public record McpSurfaceLimits(Caps caps, SortedMap<String, Integer> baseline) {

	public record Caps(int toolsList, int tool, int instructions, int response) {

		static Caps in(String adr) {
			return new Caps(row(adr, "tools/list result"), row(adr, "one Tool definition"), row(adr, "instructions"),
					row(adr, "one Tool response"));
		}

		private static int row(String adr, String measured) {
			Matcher row = Pattern.compile("(?m)^\\s*\\| " + Pattern.quote(measured) + " \\| (\\d+) \\|$").matcher(adr);
			if (!row.find()) {
				throw new IllegalArgumentException("ADR-0056's cap table has no row '" + measured + "'");
			}
			return Integer.parseInt(row.group(1));
		}

		int of(String item) {
			return switch (item) {
				case TOOLS_LIST -> toolsList;
				case INSTRUCTIONS -> instructions;
				case AGENT_API -> toolsList + instructions;
				default -> item.startsWith(RESPONSE) ? response : tool;
			};
		}
	}

	public static final String TOOLS_LIST = "tools/list";

	public static final String INSTRUCTIONS = "instructions";

	public static final String AGENT_API = "agent-api";

	private static final String BASELINE_FILE = "server/config/mcp-surface-baseline.txt";

	private static final String TOOL = "tool/";

	private static final String RESPONSE = "response/";

	private static final int LARGEST_NAMED = 3;

	private static final int RESPONSE_HEADROOM_PERCENT = 2;

	public static String tool(String name) {
		return TOOL + name;
	}

	public static String response(String name) {
		return RESPONSE + name;
	}

	public static McpSurfaceLimits read(String adr, String baseline) {
		SortedMap<String, Integer> entries = new TreeMap<>();
		baseline.lines().filter(line -> !line.isBlank()).forEach(line -> {
			String[] itemAndBytes = line.split(" ");
			entries.put(itemAndBytes[0], Integer.parseInt(itemAndBytes[1]));
		});
		return new McpSurfaceLimits(Caps.in(adr), entries);
	}

	public int limit(String item) {
		return baseline.getOrDefault(item, caps.of(item));
	}

	public McpSurfaceLimits loweredTo(Map<String, Integer> measured) {
		String report = report(measured);
		if (!report.isEmpty()) {
			throw new IllegalStateException("\n" + report);
		}
		SortedMap<String, Integer> lowered = new TreeMap<>();
		measured.forEach((item, bytes) -> lowered.put(item, Math.min(recorded(item, bytes), limit(item))));
		return new McpSurfaceLimits(caps, lowered);
	}

	private int recorded(String item, int bytes) {
		if (!item.startsWith(RESPONSE)) {
			return bytes;
		}
		int withSpare = bytes + bytes * RESPONSE_HEADROOM_PERCENT / 100;
		return bytes <= caps.response() ? Math.min(withSpare, caps.response()) : withSpare;
	}

	public String baselineText() {
		return baseline.entrySet()
			.stream()
			.map(entry -> entry.getKey() + " " + entry.getValue() + "\n")
			.collect(Collectors.joining());
	}

	public String report(Map<String, Integer> measured) {
		List<String> over = measured.keySet().stream().filter(item -> measured.get(item) > limit(item)).sorted().toList();
		StringBuilder report = new StringBuilder();
		if (over.stream().anyMatch(item -> !item.startsWith(RESPONSE))) {
			report.append("Don't raise the limit: cut a sentence that does not help choose the Tool, fill an input, or "
					+ "prevent a misread, or move the fact into a result field, caveat or error message.\n")
				.append("Largest Tools: ")
				.append(largest(TOOL, measured))
				.append(".\n");
		}
		if (over.stream().anyMatch(item -> item.startsWith(RESPONSE))) {
			report.append("Don't raise the limit: return less, by ending a list early with a next_cursor, cutting a "
					+ "long string or leaving out a field, and say so in a caveat.\n")
				.append("Largest responses: ")
				.append(largest(RESPONSE, measured))
				.append(".\n");
		}
		over.forEach(item -> report.append(sizeAndLimit(item, measured.get(item))));
		return report.toString();
	}

	private String sizeAndLimit(String item, int bytes) {
		String source = "ADR-0056";
		if (baseline.containsKey(item)) {
			source = BASELINE_FILE + "; ADR-0056 caps it at " + bytes(caps.of(item));
		}
		else if (!baseline.isEmpty()) {
			source = "ADR-0056; after a rename, rename its line in " + BASELINE_FILE;
		}
		return item + " is " + bytes(bytes) + "; its limit is " + bytes(limit(item)) + " (" + source + ").\n";
	}

	private static String largest(String prefix, Map<String, Integer> measured) {
		return measured.entrySet()
			.stream()
			.filter(entry -> entry.getKey().startsWith(prefix))
			.sorted(Map.Entry.<String, Integer>comparingByValue(Comparator.reverseOrder())
				.thenComparing(Map.Entry.comparingByKey()))
			.limit(LARGEST_NAMED)
			.map(entry -> entry.getKey().substring(prefix.length()) + " " + bytes(entry.getValue()))
			.collect(Collectors.joining(", "));
	}

	private static String bytes(int count) {
		return String.format(Locale.ROOT, "%,d B", count);
	}

}
