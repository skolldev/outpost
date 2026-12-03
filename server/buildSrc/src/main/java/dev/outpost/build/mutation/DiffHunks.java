package dev.outpost.build.mutation;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class DiffHunks {

	private static final Pattern HEADER = Pattern.compile("^@@ -\\d+(?:,\\d+)? \\+(\\d+)(?:,(\\d+))? @@.*");

	private DiffHunks() {
	}

	static List<Span> touches(String zeroContextDiff) {
		List<Span> touches = new ArrayList<>();
		Hunk hunk = null;
		for (String line : zeroContextDiff.split("\n")) {
			Matcher header = HEADER.matcher(line);
			if (header.matches()) {
				if (hunk != null) {
					touches.addAll(hunk.touches());
				}
				int count = header.group(2) == null ? 1 : Integer.parseInt(header.group(2));
				hunk = new Hunk(Integer.parseInt(header.group(1)), count);
			}
			else if (hunk != null && line.startsWith("-")) {
				hunk.removed.add(line.substring(1));
			}
			else if (hunk != null && line.startsWith("+")) {
				hunk.added.add(line.substring(1));
			}
		}
		if (hunk != null) {
			touches.addAll(hunk.touches());
		}
		return touches;
	}

	private static final class Hunk {

		private final int newStart;

		private final int newCount;

		private final List<String> removed = new ArrayList<>();

		private final List<String> added = new ArrayList<>();

		private Hunk(int newStart, int newCount) {
			this.newStart = newStart;
			this.newCount = newCount;
		}

		private List<Span> touches() {
			if (removed.stream().allMatch(String::isBlank) && added.stream().allMatch(String::isBlank)) {
				return List.of();
			}
			List<Span> lines = new ArrayList<>();
			for (int i = 0; i < added.size(); i++) {
				if (!added.get(i).isBlank()) {
					lines.add(new Span(newStart + i, newStart + i));
				}
			}
			if (!lines.isEmpty()) {
				return lines;
			}
			return List.of(newCount == 0 ? new Span(newStart, newStart + 1) : new Span(newStart - 1, newStart + newCount));
		}
	}
}
