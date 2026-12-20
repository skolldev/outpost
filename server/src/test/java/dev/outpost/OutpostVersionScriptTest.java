package dev.outpost;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.support.ScriptRepository;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.api.parallel.Execution;
import org.junit.jupiter.api.parallel.ExecutionMode;

@Execution(ExecutionMode.CONCURRENT)
class OutpostVersionScriptTest {

	private static final Path SCRIPT = ScriptRepository.script("outpost-version.sh");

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
	Path directory;

	ScriptRepository repo;

	@BeforeEach
	void initRepository() throws Exception {
		repo = new ScriptRepository(directory);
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
	void changingTheVersionLineToZeroIsNeverARelease() throws Exception {
		writeBuildGradle("0.0.0", "");
		commit("Mark nothing as released");

		assertThat(run()).isEqualTo("0.0.0+" + git("rev-parse", "--short=7", "HEAD"));
	}

	@Test
	void firstReleaseFromZeroIsAReleaseBuild() throws Exception {
		writeBuildGradle("0.0.0", "");
		commit("Mark nothing as released");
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
		repo.write("server/build.gradle", BUILD_GRADLE.formatted(version, dependencies));
	}

	private void commit(String message) throws Exception {
		repo.commit(message);
	}

	private String run(String... args) throws Exception {
		return repo.run(SCRIPT, args);
	}

	private String git(String... args) throws Exception {
		return repo.git(args);
	}
}
