package dev.outpost.build.mutation;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

record Git(Path directory) {

	static final class Failed extends RuntimeException {

		Failed(String message) {
			super(message);
		}
	}

	String run(String... args) throws IOException, InterruptedException {
		List<String> command = new ArrayList<>(List.of("git", "-c", "core.quotePath=false"));
		command.addAll(List.of(args));
		Path errors = Files.createTempFile("git-errors", ".txt");
		try {
			Process process = new ProcessBuilder(command).directory(directory.toFile())
				.redirectError(errors.toFile())
				.start();
			String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
			if (process.waitFor() != 0) {
				throw new Failed(Files.readString(errors).strip());
			}
			return output;
		}
		finally {
			Files.deleteIfExists(errors);
		}
	}

	List<String> lines(String... args) throws IOException, InterruptedException {
		return run(args).lines().filter(line -> !line.isEmpty()).toList();
	}
}
