package dev.outpost;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.support.ScriptRepository;
import dev.outpost.support.ScriptRepository.Outcome;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.nio.file.attribute.PosixFilePermissions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.api.parallel.Execution;
import org.junit.jupiter.api.parallel.ExecutionMode;

@Execution(ExecutionMode.CONCURRENT)
class CheckScriptTest {

	private static final Path SCRIPT = ScriptRepository.script("check.sh");

	private static final String GRADLEW_THAT_REPLAYS_THE_GIVEN_RUN = """
			#!/usr/bin/env bash
			printf '%s\\n' "$@" > gradlew-arguments
			if [ -d ../results ]; then
			  mkdir -p build/test-results/test
			  cp ../results/*.xml build/test-results/test/
			fi
			cat ../gradle-output
			exit "$(cat ../gradle-exit)"
			""";

	private static final String FAILED_SETUP = """
			<?xml version="1.0" encoding="UTF-8"?>
			<testsuite name="dev.outpost.query.McpToolsIntegrationTest" tests="1" failures="1">
			  <testcase name="initializationError" classname="dev.outpost.query.McpToolsIntegrationTest" time="20.1">
			    <failure message="java.lang.AssertionError: expected 1 issue within 20s, the pipeline stored 0" \
			type="java.lang.AssertionError">java.lang.AssertionError: expected 1 issue within 20s, the pipeline stored 0
				at org.junit.platform.commons.util.ReflectionUtils.invokeMethod(ReflectionUtils.java:786)
				at dev.outpost.query.McpToolsIntegrationTest.await(McpToolsIntegrationTest.java:686)
				at dev.outpost.query.McpToolsIntegrationTest.seed(McpToolsIntegrationTest.java:102)
			</failure>
			  </testcase>
			</testsuite>
			""";

	@TempDir
	Path directory;

	@TempDir
	Path elsewhere;

	ScriptRepository repo;

	@BeforeEach
	void initRepository() throws Exception {
		repo = new ScriptRepository(directory);
		Path gradlew = repo.write("server/gradlew", GRADLEW_THAT_REPLAYS_THE_GIVEN_RUN);
		Files.setPosixFilePermissions(gradlew, PosixFilePermissions.fromString("rwxr-xr-x"));
		repo.write("server/.gitignore", "build/\ngradlew-arguments\n");
		repo.commit("initial");
	}

	@Test
	void aFailingTestIsSummarisedByItsMessageAndOwnFrameAndTheBuildsExitCodeIsKept() throws Exception {
		gradleRun(1, "OpenJDK 64-Bit Server VM warning: noise\nBUILD FAILED in 2m 33s\n");
		repo.write("results/TEST-dev.outpost.query.McpToolsIntegrationTest.xml", FAILED_SETUP);

		Outcome outcome = check();

		assertThat(outcome.exitCode()).isEqualTo(1);
		assertThat(outcome.output()).contains("""
				McpToolsIntegrationTest > initializationError
				  java.lang.AssertionError: expected 1 issue within 20s, the pipeline stored 0
				  at dev.outpost.query.McpToolsIntegrationTest.await(McpToolsIntegrationTest.java:686)""")
			.doesNotContain("ReflectionUtils")
			.doesNotContain("McpToolsIntegrationTest.java:102")
			.contains("server/build/check.log");
	}

	@Test
	void aMessageCutToFitSaysSoAndAWholeOneDoesNot() throws Exception {
		String cut = "  (message cut; the whole of it is in server/build/check.log)";
		String eightLines = "line&#10;".repeat(8);

		assertThat(summaryOf(eightLines)).doesNotContain(cut);
		assertThat(summaryOf("x".repeat(200))).doesNotContain(cut);
		assertThat(summaryOf(eightLines + "ninth")).contains(cut).doesNotContain("ninth");
		assertThat(summaryOf("x".repeat(201))).contains(cut);
	}

	private String summaryOf(String message) throws Exception {
		gradleRun(1, "");
		repo.write("results/TEST-cut.xml", "<testcase name=\"t\" classname=\"dev.outpost.T\">\n<failure message=\""
				+ message + "\" type=\"java.lang.AssertionError\">\n</failure>\n</testcase>\n");
		return check().output();
	}

	@Test
	void aPassingRunOfTheDefaultCheckSaysSoInOneLine() throws Exception {
		gradleRun(0, "OpenJDK 64-Bit Server VM warning: noise\nBUILD SUCCESSFUL\n");

		Outcome outcome = check();

		assertThat(outcome.exitCode()).isZero();
		assertThat(outcome.output()).isEqualTo("./gradlew check passed.");
		assertThat(gradlewArguments()).isEqualTo("check");
	}

	@Test
	void theGivenTasksAndFlagsReachGradleUnchanged() throws Exception {
		gradleRun(0, "");

		check("test", "--tests", "dev.outpost.query.*");

		assertThat(gradlewArguments()).isEqualTo("test\n--tests\ndev.outpost.query.*");
	}

	@Test
	void aFailureNoTestReportedShowsWhatGradleSaysWentWrong() throws Exception {
		gradleRun(1, """
				> Task :compileJava FAILED
				Foo.java:3: error: ';' expected

				* What went wrong:
				Execution failed for task ':compileJava'.
				> Compilation failed; see the compiler output below.

				* Try:
				> Run with --stacktrace option to get the stack trace.
				""");

		Outcome outcome = check();

		assertThat(outcome.exitCode()).isEqualTo(1);
		assertThat(outcome.output()).contains("Execution failed for task ':compileJava'.")
			.doesNotContain("--stacktrace");
	}

	@Test
	void resultsLeftByAnEarlierRunAreNotReportedAsThisRunsFailures() throws Exception {
		repo.write("server/build/test-results/test/TEST-dev.outpost.query.McpToolsIntegrationTest.xml", FAILED_SETUP);
		Files.setLastModifiedTime(
				repo.resolve("server/build/test-results/test/TEST-dev.outpost.query.McpToolsIntegrationTest.xml"),
				FileTime.fromMillis(0));
		gradleRun(1, "* What went wrong:\nA lint rule failed.\n* Try:\n");

		Outcome outcome = check();

		assertThat(outcome.output()).contains("A lint rule failed.").doesNotContain("initializationError");
	}

	@Test
	void aBranchBehindOriginMainIsToldByHowManyCommitsOnALineAfterTheVerdict() throws Exception {
		originMainIsAhead(2);
		gradleRun(0, "BUILD SUCCESSFUL\n");

		Outcome outcome = check();

		assertThat(outcome.exitCode()).isZero();
		assertThat(outcome.output()).isEqualTo("./gradlew check passed.\n"
				+ "This branch is 2 commits behind origin/main: merge or rebase before you diff or review against it.");
	}

	@Test
	void aBranchOneCommitBehindIsToldSoInTheSingular() throws Exception {
		originMainIsAhead(1);
		gradleRun(0, "");

		assertThat(check().output()).endsWith("\nThis branch is 1 commit behind origin/main: "
				+ "merge or rebase before you diff or review against it.");
	}

	@Test
	void aBranchLevelWithOriginMainStillPassesInOneLine() throws Exception {
		originMainIsAhead(0);
		gradleRun(0, "");

		assertThat(check().output()).isEqualTo("./gradlew check passed.");
	}

	@Test
	void aBranchAheadOfOriginMainIsNotBehindIt() throws Exception {
		originMainIsAhead(0);
		repo.write("server/Local.java", "class Local {}\n");
		repo.commit("local work");
		gradleRun(0, "");

		assertThat(check().output()).isEqualTo("./gradlew check passed.");
	}

	@Test
	void aFailingCheckOnABranchBehindKeepsItsExitCodeAndEndsWithTheWarning() throws Exception {
		originMainIsAhead(2);
		gradleRun(1, "* What went wrong:\nA lint rule failed.\n* Try:\n");

		Outcome outcome = check();

		assertThat(outcome.exitCode()).isEqualTo(1);
		assertThat(outcome.output()).contains("A lint rule failed.")
			.endsWith("Full log: server/build/check.log\n"
					+ "This branch is 2 commits behind origin/main: merge or rebase before you diff or review against it.");
	}

	@Test
	void anUnreachableOriginIsSilentAndTheCheckStillPassesInOneLine() throws Exception {
		originMainIsAhead(0);
		repo.git("remote", "set-url", "origin", elsewhere.resolve("gone.git").toString());
		gradleRun(0, "");

		Outcome outcome = check();

		assertThat(outcome.exitCode()).isZero();
		assertThat(outcome.output()).isEqualTo("./gradlew check passed.");
	}

	@Test
	void anUnreachableOriginStillCountsAgainstTheOriginMainLastFetched() throws Exception {
		originMainIsAhead(2);
		repo.git("fetch", "--quiet", "origin", "main");
		repo.git("remote", "set-url", "origin", elsewhere.resolve("gone.git").toString());
		gradleRun(0, "");

		assertThat(check().output()).isEqualTo("./gradlew check passed.\n"
				+ "This branch is 2 commits behind origin/main: merge or rebase before you diff or review against it.");
	}

	private void originMainIsAhead(int commits) throws Exception {
		Path origin = elsewhere.resolve("origin.git");
		repo.git("init", "--quiet", "--bare", "--initial-branch=main", origin.toString());
		repo.git("remote", "add", "origin", origin.toString());
		repo.git("push", "--quiet", "origin", "main");
		repo.git("fetch", "--quiet", "origin", "main");
		for (int i = 1; i <= commits; i++) {
			repo.write("server/Upstream" + i + ".java", "class Upstream" + i + " {}\n");
			repo.commit("upstream " + i);
		}
		if (commits > 0) {
			repo.git("push", "--quiet", "origin", "main");
			repo.git("reset", "--quiet", "--hard", "HEAD~" + commits);
			repo.git("update-ref", "refs/remotes/origin/main", "HEAD");
		}
	}

	private void gradleRun(int exitCode, String output) throws IOException {
		repo.write("gradle-output", output);
		repo.write("gradle-exit", Integer.toString(exitCode));
	}

	private Outcome check(String... args) throws Exception {
		return repo.attempt(SCRIPT, args);
	}

	private String gradlewArguments() throws IOException {
		return Files.readString(repo.resolve("server/gradlew-arguments"), StandardCharsets.UTF_8).strip();
	}
}
