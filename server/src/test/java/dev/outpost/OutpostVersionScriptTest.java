package dev.outpost;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class OutpostVersionScriptTest {

	private static final Path SCRIPT = Path.of("scripts/outpost-version.sh").toAbsolutePath();

	private static final String BUILD_GRADLE = """
			plugins {
				id 'java'
			}

			group = 'dev.outpost'
			version = '%s'

			dependencies {%s
			}
			""";

	@TempDir
	Path repo;

	@BeforeEach
	void initRepository() throws Exception {
		git("init", "--quiet", "--initial-branch=main");
		writeBuildGradle("0.0.1", "");
		commit("initial");
	}

	@Test
	void commitThatChangesTheVersionLineIsAReleaseBuild() throws Exception {
		writeBuildGradle("0.1.0", "");
		commit("Release 0.1.0");

		assertThat(run()).isEqualTo("0.1.0");
	}

	@Test
	void commitThatLeavesTheVersionLineAloneCarriesItsShortSha() throws Exception {
		Files.writeString(repo.resolve("README.md"), "hello");
		commit("docs");

		assertThat(run()).isEqualTo("0.0.1+" + git("rev-parse", "--short=7", "HEAD"));
	}

	@Test
	void editingBuildGradleElsewhereIsNotARelease() throws Exception {
		writeBuildGradle("0.0.1", "\n\timplementation 'org.example:lib:1.0'");
		commit("add dependency");

		assertThat(run()).isEqualTo("0.0.1+" + git("rev-parse", "--short=7", "HEAD"));
	}

	@Test
	void namedCommitIsJudgedAgainstItsOwnParent() throws Exception {
		writeBuildGradle("0.1.0", "");
		commit("Release 0.1.0");
		String release = git("rev-parse", "HEAD");
		Files.writeString(repo.resolve("README.md"), "after");
		commit("after release");

		assertThat(run(release)).isEqualTo("0.1.0");
	}

	@Test
	void uncommittedEditsDoNotChangeTheAnswer() throws Exception {
		Files.writeString(repo.resolve("README.md"), "hello");
		commit("docs");
		writeBuildGradle("9.9.9", "");

		assertThat(run()).isEqualTo("0.0.1+" + git("rev-parse", "--short=7", "HEAD"));
	}

	private void writeBuildGradle(String version, String dependencies) throws IOException {
		Path file = repo.resolve("server/build.gradle");
		Files.createDirectories(file.getParent());
		Files.writeString(file, BUILD_GRADLE.formatted(version, dependencies), StandardCharsets.UTF_8);
	}

	private void commit(String message) throws Exception {
		git("add", "--all");
		git("commit", "--quiet", "--message", message);
	}

	private String run(String... args) throws Exception {
		List<String> command = new ArrayList<>(List.of("bash", SCRIPT.toString()));
		command.addAll(List.of(args));
		return exec(command);
	}

	private String git(String... args) throws Exception {
		List<String> command = new ArrayList<>(List.of("git"));
		command.addAll(List.of(args));
		return exec(command);
	}

	private String exec(List<String> command) throws Exception {
		ProcessBuilder builder = new ProcessBuilder(command).directory(repo.toFile()).redirectErrorStream(true);
		builder.environment()
			.putAll(Map.of("GIT_CONFIG_GLOBAL", "/dev/null", "GIT_CONFIG_NOSYSTEM", "1", "GIT_AUTHOR_NAME", "Test",
					"GIT_AUTHOR_EMAIL", "test@example.test", "GIT_COMMITTER_NAME", "Test", "GIT_COMMITTER_EMAIL",
					"test@example.test"));
		Process process = builder.start();
		String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8).strip();
		assertThat(process.waitFor()).as(String.join(" ", command) + "\n" + output).isZero();
		return output;
	}
}
