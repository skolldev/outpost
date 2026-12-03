package dev.outpost.support;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public final class ScriptRepository {

	public record Outcome(int exitCode, String output) {
	}

	private final Path root;

	public ScriptRepository(Path root) throws Exception {
		this.root = root;
		git("init", "--quiet", "--initial-branch=main");
	}

	public static Path script(String name) {
		return Path.of("scripts", name).toAbsolutePath();
	}

	public Path resolve(String path) {
		return root.resolve(path);
	}

	public Path write(String path, String content) throws IOException {
		Path file = root.resolve(path);
		Files.createDirectories(file.getParent());
		return Files.writeString(file, content, StandardCharsets.UTF_8);
	}

	public void commit(String message) throws Exception {
		git("add", "--all");
		git("commit", "--quiet", "--message", message);
	}

	public String git(String... args) throws Exception {
		return succeed(command("git", args));
	}

	public String run(Path script, String... args) throws Exception {
		return succeed(command("bash", prepend(script.toString(), args)));
	}

	public Outcome attempt(Path script, String... args) throws Exception {
		return exec(command("bash", prepend(script.toString(), args)));
	}

	public Outcome attempt(Path script, Map<String, String> environment, String... args) throws Exception {
		return exec(command("bash", prepend(script.toString(), args)), environment);
	}

	private String succeed(List<String> command) throws Exception {
		Outcome outcome = exec(command);
		assertThat(outcome.exitCode()).as(String.join(" ", command) + "\n" + outcome.output()).isZero();
		return outcome.output();
	}

	private Outcome exec(List<String> command) throws Exception {
		return exec(command, Map.of());
	}

	private Outcome exec(List<String> command, Map<String, String> environment) throws Exception {
		ProcessBuilder builder = new ProcessBuilder(command).directory(root.toFile()).redirectErrorStream(true);
		builder.environment().putAll(environment);
		builder.environment()
			.putAll(Map.of("GIT_CONFIG_GLOBAL", "/dev/null", "GIT_CONFIG_NOSYSTEM", "1", "GIT_AUTHOR_NAME", "Test",
					"GIT_AUTHOR_EMAIL", "test@example.test", "GIT_COMMITTER_NAME", "Test", "GIT_COMMITTER_EMAIL",
					"test@example.test", "JAVA_HOME", System.getProperty("java.home")));
		Process process = builder.start();
		String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8).strip();
		return new Outcome(process.waitFor(), output);
	}

	private static List<String> command(String program, String... args) {
		List<String> command = new ArrayList<>(List.of(program));
		command.addAll(List.of(args));
		return command;
	}

	private static String[] prepend(String first, String... rest) {
		List<String> all = new ArrayList<>(List.of(first));
		all.addAll(List.of(rest));
		return all.toArray(String[]::new);
	}
}
