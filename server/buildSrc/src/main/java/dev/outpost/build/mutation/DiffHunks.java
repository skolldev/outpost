package dev.outpost.build.mutation;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class DiffHunks {

	record NonBlankLines(List<Integer> addedInTheNewSource, List<Integer> removedFromTheOldSource) {
	}

	private static final Pattern HEADER = Pattern.compile("^@@ -(\\d+)(?:,\\d+)? \\+(\\d+)(?:,\\d+)? @@.*");

	private DiffHunks() {
	}

	static NonBlankLines nonBlankLines(String zeroContextDiff) {
		List<Integer> added = new ArrayList<>();
		List<Integer> removed = new ArrayList<>();
		boolean inHunk = false;
		int oldLine = 0;
		int newLine = 0;
		for (String line : zeroContextDiff.split("\n")) {
			Matcher header = HEADER.matcher(line);
			if (header.matches()) {
				inHunk = true;
				oldLine = Integer.parseInt(header.group(1));
				newLine = Integer.parseInt(header.group(2));
			}
			else if (inHunk && line.startsWith("-")) {
				if (!line.substring(1).isBlank()) {
					removed.add(oldLine);
				}
				oldLine++;
			}
			else if (inHunk && line.startsWith("+")) {
				if (!line.substring(1).isBlank()) {
					added.add(newLine);
				}
				newLine++;
			}
		}
		return new NonBlankLines(added, removed);
	}
}
