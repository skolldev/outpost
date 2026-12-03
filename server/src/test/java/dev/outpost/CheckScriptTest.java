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
