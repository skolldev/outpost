package dev.outpost.build;

import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

final class CommentBaseline {

	private CommentBaseline() {
	}

	static Map<String, Integer> read(File file) {
		Map<String, Integer> counts = new TreeMap<>();
		if (!file.exists()) {
			return counts;
		}
		try {
			for (String line : Files.readAllLines(file.toPath(), StandardCharsets.UTF_8)) {
				if (line.isBlank()) {
					continue;
				}
				String[] parts = line.split("\t", 2);
				counts.put(parts[1], Integer.parseInt(parts[0]));
			}
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
		return counts;
	}

	static void write(File file, Map<String, Integer> counts) {
		List<String> lines = new ArrayList<>();
		counts.forEach((path, count) -> {
			if (count > 0) {
				lines.add(count + "\t" + path);
			}
		});
		try {
			Files.createDirectories(file.toPath().getParent());
			Files.write(file.toPath(), lines, StandardCharsets.UTF_8);
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}

	static Map<String, Integer> measure(Path root, Iterable<File> files) {
		Map<String, Integer> counts = new TreeMap<>();
		for (File file : files) {
			if (!CommentScanner.supports(file.getName())) {
				continue;
			}
			String text = read(file.toPath());
			int lines = CommentScanner.commentLines(CommentScanner.scan(file.getName(), text));
			if (lines > 0) {
				counts.put(relative(root, file), lines);
			}
		}
		return counts;
	}

	static String relative(Path root, File file) {
		return root.relativize(file.toPath().toAbsolutePath().normalize()).toString().replace(File.separatorChar, '/');
	}

	static String read(Path path) {
		try {
			return Files.readString(path, StandardCharsets.UTF_8);
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}
}
