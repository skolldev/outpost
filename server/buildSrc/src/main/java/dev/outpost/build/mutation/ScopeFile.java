package dev.outpost.build.mutation;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;

final class ScopeFile {

	private ScopeFile() {
	}

	static void write(Path file, Map<String, List<Span>> rangesBySourcePath) throws IOException {
		List<String> lines = new TreeMap<>(rangesBySourcePath).entrySet()
			.stream()
			.map(entry -> entry.getKey() + " "
					+ entry.getValue().stream().map(Span::toString).collect(Collectors.joining(" ")))
			.toList();
		Files.createDirectories(file.getParent());
		Files.write(file, lines);
	}

	static Map<String, List<Span>> read(Path file) throws IOException {
		Map<String, List<Span>> rangesBySourcePath = new TreeMap<>();
		for (String line : Files.readAllLines(file)) {
			if (line.isBlank()) {
				continue;
			}
			String[] parts = line.split(" ");
			List<Span> ranges = new ArrayList<>();
			for (String range : Arrays.copyOfRange(parts, 1, parts.length)) {
				String[] bounds = range.split("-");
				ranges.add(new Span(Integer.parseInt(bounds[0]), Integer.parseInt(bounds[1])));
			}
			rangesBySourcePath.put(parts[0], ranges);
		}
		return rangesBySourcePath;
	}
}
