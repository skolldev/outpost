package dev.outpost.build.mutation;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

final class Git {

	static final class Failed extends RuntimeException {

		Failed(String message) {
			super(message);
		}
	}

	private final Path directory;

	Git(Path directory) {
		this.directory = directory;
	}

	String run(String... args) throws IOException, InterruptedException {
		List<String> command = new ArrayList<>(List.of("git", "-c", "core.quotePath=false"));
		command.addAll(List.of(args));
		Process process = new ProcessBuilder(command).directory(directory.toFile()).redirectErrorStream(true).start();
		String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
		if (process.waitFor() != 0) {
			throw new Failed(output.strip());
		}
		return output;
	}

	List<String> lines(String... args) throws IOException, InterruptedException {
		return run(args).lines().filter(line -> !line.isEmpty()).toList();
	}
}
