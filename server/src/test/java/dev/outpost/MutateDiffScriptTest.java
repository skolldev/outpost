package dev.outpost;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class MutateDiffScriptTest {

	private static final Path SCRIPT = Path.of("scripts/mutate-diff.sh").toAbsolutePath();

	private static final String GRADLEW_THAT_RECORDS_ITS_ARGUMENTS_AND_WRITES_THE_GIVEN_REPORT = """
			#!/usr/bin/env bash
			printf '%s\\n' "$@" > gradlew-arguments
			mkdir -p build/reports/pitest
			cp ../pit-report.xml build/reports/pitest/mutations.xml
			""";

	private static final String MUTATION = """
			<mutation detected='%s' status='%s' numberOfTestsRun='1'><sourceFile>Greeter.java</sourceFile>\
			<mutatedClass>dev.outpost.query.Greeter</mutatedClass><mutatedMethod>greet</mutatedMethod>\
			<methodDescription>()V</methodDescription><lineNumber>%d</lineNumber><mutator>m</mutator>\
			<indexes><index>1</index></indexes><blocks><block>1</block></blocks>%s\
			<description>%s</description></mutation>
			""";

	@TempDir
	Path repo;

	@BeforeEach
	void initRepository() throws Exception {
		git("init", "--quiet", "--initial-branch=main");
		Path gradlew = write("server/gradlew", GRADLEW_THAT_RECORDS_ITS_ARGUMENTS_AND_WRITES_THE_GIVEN_REPORT);
		Files.setPosixFilePermissions(gradlew, PosixFilePermissions.fromString("rwxr-xr-x"));
		write("server/.gitignore", "build/\ngradlew-arguments\n");
		write("pit-report.xml", report(mutation("KILLED", 3, method("GreeterTest", "greets"), "negated conditional")));
		write("server/src/main/java/dev/outpost/query/Parser.java", "public class Parser {\n}\n");
		write("server/src/test/java/dev/outpost/OutpostApplicationTests.java", "class OutpostApplicationTests {}");
		write("server/src/test/java/dev/outpost/query/GreeterTest.java", "class GreeterTest {}");
		write("server/src/test/java/dev/outpost/query/ParserTest.java", "class ParserTest {}");
		write("server/src/test/java/dev/outpost/uptime/ProberTest.java", "class ProberTest {}");
		commit("initial");
	}

	@Test
	void aChangedClassIsMutatedAgainstTheTestsInItsPackage() throws Exception {
		write("server/src/main/java/dev/outpost/query/Greeter.java", "public class Greeter {\n}\n");

		run();

		assertThat(gradlewArguments()).containsExactly("pitest",
				"-Ppit.classes=dev.outpost.query.Greeter,dev.outpost.query.Greeter$*",
				"-Ppit.tests=dev.outpost.query.GreeterTest,dev.outpost.query.ParserTest");
	}

	@Test
	void aChangeInTheRootPackageRunsOnlyTheRootPackageTests() throws Exception {
		write("server/src/main/java/dev/outpost/OutpostApplication.java", "public class OutpostApplication {\n}\n");

		run();

		assertThat(gradlewArguments()).contains("-Ppit.tests=dev.outpost.OutpostApplicationTests");
	}

	@Test
	void everyTopLevelTypeInAChangedFileIsMutated() throws Exception {
		write("server/src/main/java/dev/outpost/query/Greeter.java", """
				public final class Greeter {
					record Nested(String name) {
					}
				}

				record Greeting<T>(T value) {
				}
				""");

		run();

		assertThat(gradlewArguments()).contains("-Ppit.classes=dev.outpost.query.Greeter,dev.outpost.query.Greeter$*,"
				+ "dev.outpost.query.Greeting,dev.outpost.query.Greeting$*");
	}

	@Test
	void aCommittedChangeIsMeasuredAgainstTheBaseRef() throws Exception {
		git("checkout", "--quiet", "-b", "feature");
		write("server/src/main/java/dev/outpost/query/Greeter.java", "public class Greeter {\n}\n");
		commit("add greeter");

		run("main");

		assertThat(gradlewArguments()).contains("-Ppit.classes=dev.outpost.query.Greeter,dev.outpost.query.Greeter$*");
	}

	@Test
	void aChangeThatTouchesNoProductionClassRunsNothing() throws Exception {
		write("server/src/test/java/dev/outpost/query/GreeterTest.java", "class GreeterTest { int changed; }");

		assertThat(run()).isEqualTo("No production classes changed against HEAD.");
		assertThat(repo.resolve("server/gradlew-arguments")).doesNotExist();
	}

	@Test
	void aPackageWithoutTestsRunsNothing() throws Exception {
		write("server/src/main/java/dev/outpost/ingest/Spool.java", "public class Spool {\n}\n");

		assertThat(run()).endsWith("No tests sit in the packages of the changed classes.");
		assertThat(repo.resolve("server/gradlew-arguments")).doesNotExist();
	}

	@Test
	void onlyMutantsNoTestMethodKilledAreListedWithTheirSourceLine() throws Exception {
		write("server/src/main/java/dev/outpost/query/Greeter.java", "public class Greeter {\n}\n");
		write("pit-report.xml",
				report(mutation("KILLED", 3, method("GreeterTest", "greets"), "negated conditional"),
						mutation("SURVIVED", 9, "<killingTest/>", "changed conditional boundary"),
						mutation("NO_COVERAGE", 5, "<killingTest/>", "removed call to java/util/List::clear")));

		assertThat(run()).contains("1 KILLED, 1 NO_COVERAGE, 1 SURVIVED")
			.contains("""
					NO_COVERAGE server/src/main/java/dev/outpost/query/Greeter.java:5 removed call to java/util/List::clear
					SURVIVED server/src/main/java/dev/outpost/query/Greeter.java:9 changed conditional boundary
					""")
			.doesNotContain("negated conditional");
	}

	@Test
	void aKillCreditedToATestClassInsteadOfATestMethodIsListedAsKilledInSetup() throws Exception {
		write("server/src/main/java/dev/outpost/query/Greeter.java", "public class Greeter {\n}\n");
		write("pit-report.xml", report(mutation("KILLED", 3,
				"<killingTest>[engine:junit-jupiter]/[class:dev.outpost.query.GreeterTest]</killingTest>",
				"negated conditional")));

		assertThat(run()).contains("1 KILLED_IN_SETUP")
			.contains("KILLED_IN_SETUP server/src/main/java/dev/outpost/query/Greeter.java:3 negated conditional");
	}

	@Test
	void characterReferencesInAMutationDescriptionAreDecoded() throws Exception {
		write("server/src/main/java/dev/outpost/query/Greeter.java", "public class Greeter {\n}\n");
		write("pit-report.xml", report(mutation("SURVIVED", 3, "<killingTest/>",
				"replaced return value with &#34;&#34; for dev/outpost/query/Greeter::&#60;init&#62;")));

		assertThat(run()).contains("replaced return value with \"\" for dev/outpost/query/Greeter::<init>");
	}

	@Test
	void aReportWithoutMutantsSaysThereWasNothingToMutate() throws Exception {
		write("server/src/main/java/dev/outpost/query/Greeter.java", "public class Greeter {\n}\n");
		write("pit-report.xml", report());

		assertThat(run()).endsWith("PIT found nothing to mutate in the changed classes.");
	}

	private static String report(String... mutations) {
		return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<mutations partial=\"true\">\n" + String.join("", mutations)
				+ "</mutations>\n";
	}

	private static String mutation(String status, int line, String killingTest, String description) {
		return MUTATION.formatted(!killingTest.equals("<killingTest/>"), status, line, killingTest, description);
	}

	private static String method(String testClass, String method) {
		return "<killingTest>[engine:junit-jupiter]/[class:dev.outpost.query.%s]/[method:%s()]</killingTest>"
			.formatted(testClass, method);
	}

	private List<String> gradlewArguments() throws IOException {
		return Files.readAllLines(repo.resolve("server/gradlew-arguments"), StandardCharsets.UTF_8);
	}

	private Path write(String path, String content) throws IOException {
		Path file = repo.resolve(path);
		Files.createDirectories(file.getParent());
		return Files.writeString(file, content, StandardCharsets.UTF_8);
	}

	private void commit(String message) throws Exception {
		git("add", "--all");
		git("commit", "--quiet", "--message", message);
	}

	private String run(String... args) throws Exception {
		List<String> command = new ArrayList<>(List.of("bash", SCRIPT.toString()));
		command.addAll(args.length == 0 ? List.of("HEAD") : List.of(args));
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
