package dev.outpost;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.support.ScriptRepository;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.api.parallel.Execution;
import org.junit.jupiter.api.parallel.ExecutionMode;

@Execution(ExecutionMode.CONCURRENT)
class MutateDiffScriptTest {

	private static final Path SCRIPT = ScriptRepository.script("mutate-diff.sh");

	private static final String BUILD_LOGIC_JAR = "buildSrc/build/libs/buildSrc.jar";

	private static final String GRADLEW_WHOSE_PITEST_RECORDS_ITS_ARGUMENTS_AND_WRITES_THE_GIVEN_REPORT = """
			#!/usr/bin/env bash
			[ "$1" = pitest ] || exit 0
			printf '%s\\n' "$@" > gradlew-arguments
			mkdir -p build/reports/pitest
			cp ../pit-report.xml build/reports/pitest/mutations.xml
			""";

	private static final String GRADLEW_WHOSE_PITEST_FAILS_THE_WAY_PIT_DOES_ON_A_RED_SUITE = """
			#!/usr/bin/env bash
			[ "$1" = pitest ] || exit 0
			echo "Starting PIT"
			echo "SEVERE : Description [testClass=dev.outpost.query.GreeterTest, name=[engine:junit-jupiter]/[class:dev.outpost.query.GreeterTest]/[method:greets()]] did not pass without mutation."
			exit 1
			""";

	private static final String GRADLEW_WHOSE_PITEST_FAILS_ON_TWO_RED_TESTS_UNLESS_THEY_ARE_EXCLUDED = """
			#!/usr/bin/env bash
			[ "$1" = pitest ] || exit 0
			printf '%s\\n' "$@" > gradlew-arguments
			if [[ "$*" != *-Ppit.excludedTests=* ]]; then
				echo 'SEVERE : Description [testClass=dev.outpost.query.GreeterTest, name=[engine:junit-jupiter]/[class:dev.outpost.query.GreeterTest]/[method:greets()]] did not pass without mutation.'
				echo 'SEVERE : Description [testClass=dev.outpost.query.ParserTest$Nested, name=[engine:junit-jupiter]/[class:dev.outpost.query.ParserTest$Nested]/[method:parses()]] did not pass without mutation.'
				echo 'SEVERE : Description [testClass=dev.outpost.query.GreeterTest, name=[engine:junit-jupiter]/[class:dev.outpost.query.GreeterTest]/[method:waves()]] did not pass without mutation.'
				exit 1
			fi
			mkdir -p build/reports/pitest
			cp ../pit-report.xml build/reports/pitest/mutations.xml
			""";

	private static final String GRADLEW_WHOSE_PITEST_FAILS_WITHOUT_NAMING_A_CAUSE = """
			#!/usr/bin/env bash
			[ "$1" = pitest ] || exit 0
			echo "Starting PIT"
			echo "Killed"
			exit 137
			""";

	private static final String GRADLEW_WHOSE_PITEST_SUCCEEDS_WITHOUT_WRITING_A_REPORT = """
			#!/usr/bin/env bash
			exit 0
			""";

	private static final String GRADLEW_WHOSE_PITEST_LOGS_ONE_TIMEOUT_THEN_TAKES_THREE_SECONDS = """
			#!/usr/bin/env bash
			[ "$1" = pitest ] || exit 0
			echo "PIT >> INFO : Calculated coverage in 1 seconds."
			echo "PIT >> WARNING : Minion exited abnormally due to TIMED_OUT"
			sleep 3
			mkdir -p build/reports/pitest
			cp ../pit-report.xml build/reports/pitest/mutations.xml
			""";

	private static final Path AGENT_PROMPT = Path.of("../.claude/agents/mutation-tester.md");

	private static final String MUTATION = """
			<mutation detected='%s' status='%s' numberOfTestsRun='1'><sourceFile>Greeter.java</sourceFile>\
			<mutatedClass>dev.outpost.query.Greeter</mutatedClass><mutatedMethod>greet</mutatedMethod>\
			<methodDescription>()V</methodDescription><lineNumber>%d</lineNumber><mutator>m</mutator>\
			<indexes><index>1</index></indexes><blocks><block>1</block></blocks>%s\
			<description>%s</description></mutation>
			""";

	private static final String GREETER = """
			package dev.outpost.query;

			import java.util.List;

			public class Greeter {

				private static final int LIMIT = 3;

				private final String greeting;

				public Greeter(String greeting) {
					this.greeting = greeting;
				}

				public String greet(List<String> names) {
					return names.stream()
						.limit(LIMIT)
						.map(name -> greeting + " " + name)
						.toList()
						.toString();
				}

				public String shout(String name) {
					if (name.isBlank()) {
						return "";
					}
					return greeting.toUpperCase() + " " + name;
				}

				record Farewell(String name) {

					String wave() {
						return "Bye " + name;
					}
				}
			}
			""";

	private static final String GREETER_PATH = "server/src/main/java/dev/outpost/query/Greeter.java";

	private static final String MOOD = """
			package dev.outpost.query;

			public enum Mood {

				HAPPY("yay"),
				GRUMPY("meh");

				private final String sound;

				Mood(String sound) {
					this.sound = sound;
				}

				String sound() {
					return sound;
				}

				static Mood cheerful() {
					return HAPPY;
				}

				static boolean isGrumpy(Mood mood) {
					return mood == GRUMPY;
				}
			}
			""";

	private static final String MOOD_PATH = "server/src/main/java/dev/outpost/query/Mood.java";

	@TempDir
	Path directory;

	ScriptRepository repo;

	@BeforeEach
	void initRepository() throws Exception {
		repo = new ScriptRepository(directory);
		gradlew(GRADLEW_WHOSE_PITEST_RECORDS_ITS_ARGUMENTS_AND_WRITES_THE_GIVEN_REPORT);
		Path buildLogicJar = repo.resolve("server").resolve(BUILD_LOGIC_JAR);
		Files.createDirectories(buildLogicJar.getParent());
		Files.createSymbolicLink(buildLogicJar, Path.of(BUILD_LOGIC_JAR).toAbsolutePath());
		write("server/.gitignore", "build/\ngradlew-arguments\n");
		write("pit-report.xml", report(mutation("KILLED", 3, method("GreeterTest", "greets"), "negated conditional")));
		write("server/src/main/java/dev/outpost/query/Parser.java", "package dev.outpost.query;\n\npublic class Parser {\n}\n");
		write("server/src/test/java/dev/outpost/OutpostApplicationTests.java", "class OutpostApplicationTests {}");
		write("server/src/test/java/dev/outpost/query/GreeterTest.java", "class GreeterTest {}");
		write("server/src/test/java/dev/outpost/query/ParserTest.java", "class ParserTest {}");
		write("server/src/test/java/dev/outpost/uptime/ProberTest.java", "class ProberTest {}");
		repo.commit("initial");
	}

	@Test
	void aNewClassIsMutatedWholeAgainstTheTestsInItsPackage() throws Exception {
		write(GREETER_PATH, "package dev.outpost.query;\n\npublic class Greeter {\n}\n");

		String output = run();

		assertThat(gradlewArguments()).containsExactly("pitest",
				"-Ppit.classes=dev.outpost.query.Greeter,dev.outpost.query.Greeter$*",
				"-Ppit.tests=dev.outpost.query.GreeterTest,dev.outpost.query.ParserTest",
				"-Ppit.scope=build/mutation-scope.txt");
		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 3-4");
		assertThat(output).contains("Mutating: dev.outpost.query.Greeter (whole class: new file)")
			.contains("Tests in: dev.outpost.query");
	}

	@Test
	void aChangeInTheRootPackageRunsOnlyTheRootPackageTests() throws Exception {
		write("server/src/main/java/dev/outpost/OutpostApplication.java",
				"package dev.outpost;\n\npublic class OutpostApplication {\n}\n");

		run();

		assertThat(gradlewArguments()).contains("-Ppit.tests=dev.outpost.OutpostApplicationTests");
	}

	@Test
	void everyTopLevelTypeInANewFileIsMutated() throws Exception {
		write(GREETER_PATH, """
				package dev.outpost.query;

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
		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 3-6 8-9");
	}

	@Test
	void aCommittedChangeIsMeasuredAgainstTheBaseRef() throws Exception {
		repo.git("checkout", "--quiet", "-b", "feature");
		write(GREETER_PATH, "package dev.outpost.query;\n\npublic class Greeter {\n}\n");
		repo.commit("add greeter");

		run("main");

		assertThat(gradlewArguments()).contains("-Ppit.classes=dev.outpost.query.Greeter,dev.outpost.query.Greeter$*");
	}

	@Test
	void aChangeThatTouchesNoProductionClassOrTestRunsNothing() throws Exception {
		write("README.md", "changed");

		assertThat(run()).isEqualTo("No production classes changed against HEAD.");
		assertThat(repo.resolve("server/gradlew-arguments")).doesNotExist();
	}

	@Test
	void aPackageWithoutTestsRunsNothing() throws Exception {
		write("server/src/main/java/dev/outpost/ingest/Spool.java", "package dev.outpost.ingest;\n\npublic class Spool {\n}\n");

		assertThat(run()).endsWith("No tests sit in the packages of the changed classes, and no other test names them.");
		assertThat(repo.resolve("server/gradlew-arguments")).doesNotExist();
	}

	@Test
	void everyTestThatNamesOrImportsAChangedClassJoinsTheRunAndTheRunSaysWhy() throws Exception {
		commitGreeter();
		write("server/src/test/java/dev/outpost/uptime/ProberTest.java",
				"package dev.outpost.uptime;\n\nimport dev.outpost.query.Greeter;\n\nclass ProberTest {}\n");
		write("server/src/test/java/dev/outpost/ingest/SpoolTest.java", "class SpoolTest { Greeter greeter; }");
		write("server/src/test/java/dev/outpost/ingest/SpoolIntegrationTest.java",
				"class SpoolIntegrationTest { Greeters greeters; }");
		write("server/src/test/java/dev/outpost/support/GreeterFixtures.java", "class GreeterFixtures { Greeter greeter; }");
		repo.commit("add tests that reach greeter from elsewhere");
		changeGreet();

		String output = run();

		assertThat(gradlewArguments()).contains("-Ppit.tests=dev.outpost.query.GreeterTest,dev.outpost.query.ParserTest,"
				+ "dev.outpost.ingest.SpoolTest,dev.outpost.uptime.ProberTest");
		assertThat(output).contains("""
				Tests in: dev.outpost.query
				Tests added: dev.outpost.ingest.SpoolTest (names Greeter), \
				dev.outpost.uptime.ProberTest (imports dev.outpost.query.Greeter)
				""");
	}

	@Test
	void aNamedClassRunAndATestOnlyRunAddNoTestsFromOtherPackages() throws Exception {
		write("server/src/test/java/dev/outpost/uptime/ProberTest.java", "class ProberTest { Greeter greeter; }");
		commitGreeter();

		String named = run("--class", "Greeter");
		List<String> namedArguments = gradlewArguments();
		write("server/src/test/java/dev/outpost/query/GreeterTest.java", "class GreeterTest { int changed; }");
		String testOnly = run();

		assertThat(namedArguments).contains("-Ppit.tests=dev.outpost.query.GreeterTest,dev.outpost.query.ParserTest");
		assertThat(gradlewArguments()).contains("-Ppit.tests=dev.outpost.query.GreeterTest,dev.outpost.query.ParserTest");
		assertThat(named).doesNotContain("Tests added");
		assertThat(testOnly).doesNotContain("Tests added");
	}

	@Test
	void aChangedClassWhosePackageHasNoTestsRunsAgainstTheTestsThatNameIt() throws Exception {
		write("server/src/test/java/dev/outpost/uptime/ProberTest.java", "class ProberTest { Spool spool; }");
		repo.commit("add a test that names spool");
		write("server/src/main/java/dev/outpost/ingest/Spool.java", "package dev.outpost.ingest;\n\npublic class Spool {\n}\n");

		String output = run();

		assertThat(gradlewArguments()).contains("-Ppit.tests=dev.outpost.uptime.ProberTest");
		assertThat(output).contains("Tests added: dev.outpost.uptime.ProberTest (names Spool)");
	}

	@Test
	void aNamedClassRunListsOnlyMutantsNoTestMethodKilledWithTheirSourceLineAndMethod() throws Exception {
		commitGreeter();
		write("pit-report.xml",
				report(mutation("KILLED", 3, method("GreeterTest", "greets"), "negated conditional"),
						mutation("SURVIVED", 19, "<killingTest/>", "changed conditional boundary"),
						mutation("NO_COVERAGE", 15, "<killingTest/>", "removed call to java/util/List::clear")));

		assertThat(run("--class", "Greeter")).contains("""
				1 KILLED, 1 NO_COVERAGE, 1 SURVIVED

				NO_COVERAGE server/src/main/java/dev/outpost/query/Greeter.java:15 greet: removed call to java/util/List::clear
				SURVIVED server/src/main/java/dev/outpost/query/Greeter.java:19 greet: changed conditional boundary
				""")
			.doesNotContain("negated conditional");
	}

	@Test
	void whenATestMethodKilledEveryMutantOfANamedClassNoneIsListed() throws Exception {
		commitGreeter();

		assertThat(run("--class", "Greeter")).contains("""
				1 KILLED

				Every mutant was killed.

				HTML report: server/build/reports/pitest/index.html""");
	}

	@Test
	void aChangeRunListsEveryMutantOnAChangedLineWithItsKillerApartFromTheRestOfTheScope() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("return \"\";", "return \"?\";"));
		write("pit-report.xml",
				report(mutation("KILLED", 25, method("GreeterTest", "shouts"), "replaced return value"),
						mutation("SURVIVED", 25, "<killingTest/>", "mutated return"),
						mutation("SURVIVED", 24, "<killingTest/>", "negated conditional"),
						mutation("KILLED", 27, method("GreeterTest", "shoutsLoudly"), "removed call to toUpperCase")));

		assertThat(run()).contains("""
				2 KILLED, 2 SURVIVED

				On changed lines (must be killed):
				KILLED server/src/main/java/dev/outpost/query/Greeter.java:25 greet: replaced return value \
				(killed by dev.outpost.query.GreeterTest.shouts)
				SURVIVED server/src/main/java/dev/outpost/query/Greeter.java:25 greet: mutated return

				Elsewhere in scope (a baseline question):
				SURVIVED server/src/main/java/dev/outpost/query/Greeter.java:24 greet: negated conditional

				HTML report: server/build/reports/pitest/index.html""");
	}

	@Test
	void everyMutantInAMethodChangedOnlyByDeletedLinesMustBeKilled() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("""
					if (name.isBlank()) {
						return "";
					}
			""", ""));
		write("pit-report.xml", report(mutation("SURVIVED", 24, "<killingTest/>", "removed call to toUpperCase")));

		assertThat(run()).contains("""
				On changed lines (must be killed):
				SURVIVED server/src/main/java/dev/outpost/query/Greeter.java:24 greet: removed call to toUpperCase

				Elsewhere in scope (a baseline question): nothing else was mutated.
				""");
	}

	@Test
	void mutantsOnTheLinesThatUseAChangedConstantMustBeKilled() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("LIMIT = 3", "LIMIT = 4"));
		write("pit-report.xml",
				report(mutation("SURVIVED", 17, "<killingTest/>", "removed call to limit"),
						mutation("SURVIVED", 18, "<killingTest/>", "removed call to map"),
						mutation("KILLED", 19, method("GreeterTest", "greets"), "removed call to toList")));

		assertThat(run()).contains("""
				On changed lines (must be killed):
				SURVIVED server/src/main/java/dev/outpost/query/Greeter.java:17 greet: removed call to limit

				Elsewhere in scope (a baseline question):
				SURVIVED server/src/main/java/dev/outpost/query/Greeter.java:18 greet: removed call to map
				""");
	}

	@Test
	void whenNoMutantSitsOnAChangedLineBothGroupsSaySo() throws Exception {
		commitGreeter();
		changeGreet();
		write("pit-report.xml", report(mutation("KILLED", 19, method("GreeterTest", "greets"), "removed call to toList")));

		assertThat(run()).contains("""
				On changed lines (must be killed): PIT made no mutant on them.

				Elsewhere in scope (a baseline question): every mutant was killed.
				""");
	}

	@Test
	void aKillCreditedToATestClassInsteadOfATestMethodIsListedAsKilledInSetup() throws Exception {
		write(GREETER_PATH, GREETER);
		write("pit-report.xml", report(mutation("KILLED", 3,
				"<killingTest>[engine:junit-jupiter]/[class:dev.outpost.query.GreeterTest]</killingTest>",
				"negated conditional")));

		assertThat(run()).contains("1 KILLED_IN_SETUP")
			.contains("KILLED_IN_SETUP server/src/main/java/dev/outpost/query/Greeter.java:3 greet: negated conditional");
	}

	@Test
	void characterReferencesAndEntitiesInAMutationDescriptionAreDecoded() throws Exception {
		write(GREETER_PATH, GREETER);
		write("pit-report.xml", report(mutation("SURVIVED", 3, "<killingTest/>",
				"replaced return value with &#34;&#34; for Greeter::&lt;init&gt; &amp; &apos;x&apos;")));

		assertThat(run()).contains("replaced return value with \"\" for Greeter::<init> & 'x'");
	}

	@Test
	void aReportWithoutMutantsSaysThereWasNothingToMutate() throws Exception {
		write(GREETER_PATH, GREETER);
		write("pit-report.xml", report());

		assertThat(run()).endsWith("PIT found nothing to mutate in the code in scope.");
	}

	@Test
	void aFailedPitRunPrintsTheCauseFromItsLogAndFails() throws Exception {
		write(GREETER_PATH, GREETER);
		gradlew(GRADLEW_WHOSE_PITEST_FAILS_THE_WAY_PIT_DOES_ON_A_RED_SUITE);

		ScriptRepository.Outcome outcome = attempt();

		assertThat(outcome.exitCode()).isEqualTo(1);
		assertThat(outcome.output())
			.contains("Left out of this run, red without mutation: dev.outpost.query.GreeterTest.")
			.contains("PIT failed. Full log: server/build/pitest.log")
			.contains("[testClass=dev.outpost.query.GreeterTest, name=")
			.doesNotContain("Starting PIT");
	}

	@Test
	void testsRedWithoutMutationAreLeftOutAndPitRunsOnceMoreWithoutThem() throws Exception {
		write(GREETER_PATH, GREETER);
		gradlew(GRADLEW_WHOSE_PITEST_FAILS_ON_TWO_RED_TESTS_UNLESS_THEY_ARE_EXCLUDED);

		ScriptRepository.Outcome outcome = attempt();

		assertThat(outcome.exitCode()).isZero();
		assertThat(outcome.output()).contains("Left out of this run, red without mutation: "
				+ "dev.outpost.query.GreeterTest, dev.outpost.query.ParserTest. PIT needs every test it runs green, "
				+ "so it runs again without them, and they kill nothing. Run them on their own to tell a broken test "
				+ "from a busy machine. First log: server/build/pitest-first-attempt.log")
			.contains("1 KILLED")
			.doesNotContain("PIT failed");
		assertThat(gradlewArguments()).contains("-Ppit.excludedTests=dev.outpost.query.GreeterTest,"
				+ "dev.outpost.query.GreeterTest$*,dev.outpost.query.ParserTest,dev.outpost.query.ParserTest$*");
		assertThat(repo.resolve("server/build/pitest-first-attempt.log")).content()
			.contains("[testClass=dev.outpost.query.ParserTest$Nested, name=");
	}

	@Test
	void aChangeInsideALambdaPutsItsEnclosingMethodInScopeAndNothingElse() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("greeting + \" \" + name)", "greeting + \", \" + name)"));

		String output = run();

		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 15-21");
		assertThat(output).contains("Mutating: dev.outpost.query.Greeter (greet)");
	}

	@Test
	void changesInTwoMethodsPutBothInScopeAndNameANestedTypesMethodByItsType() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("return \"\";", "return \"?\";").replace("\"Bye \"", "\"Goodbye \""));

		String output = run();

		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 23-28 32-34");
		assertThat(output).contains("Mutating: dev.outpost.query.Greeter (shout, Farewell.wave)");
	}

	@Test
	void linesRemovedFromAMethodPutThatMethodInScope() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("""
					if (name.isBlank()) {
						return "";
					}
			""", ""));

		String output = run();

		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 23-25");
		assertThat(output).contains("Mutating: dev.outpost.query.Greeter (shout)");
	}

	@Test
	void aChangedConstantScopesTheRunToTheMethodsThatUseIt() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("LIMIT = 3", "LIMIT = 4"));

		String output = run();

		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 7-7 15-21");
		assertThat(output).contains("Mutating: dev.outpost.query.Greeter (users of LIMIT: greet)");
	}

	@Test
	void aChangedFieldScopesTheRunToTheMethodsThatUseItAndTheConstructors() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("private final String greeting;", "private String greeting;"));

		String output = run();

		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 9-9 11-13 15-21 23-28");
		assertThat(output).contains("Mutating: dev.outpost.query.Greeter (users of greeting: <init>, greet, shout)");
	}

	@Test
	void aChangedEnumConstantScopesTheRunToTheMethodsThatUseIt() throws Exception {
		write(MOOD_PATH, MOOD);
		repo.commit("add mood");
		write(MOOD_PATH, MOOD.replace("GRUMPY(\"meh\")", "GRUMPY(\"hmph\")"));

		String output = run();

		assertThat(scope()).containsExactly("dev/outpost/query/Mood.java 6-6 22-24");
		assertThat(output).contains("Mutating: dev.outpost.query.Mood (users of GRUMPY: isGrumpy)");
	}

	@Test
	void aMemberUsedByQualifiedNameOrStaticImportInAnotherClassBringsInThoseMethodsAndTheirPackagesTests()
			throws Exception {
		write(MOOD_PATH, MOOD);
		write("server/src/main/java/dev/outpost/uptime/Prober.java", """
				package dev.outpost.uptime;

				import dev.outpost.query.Mood;

				public class Prober {

					boolean grumpy(Mood mood) {
						return mood == Mood.GRUMPY;
					}

					boolean happy(Mood mood) {
						return mood == Mood.HAPPY;
					}
				}
				""");
		write("server/src/main/java/dev/outpost/ingest/Spool.java", """
				package dev.outpost.ingest;

				import static dev.outpost.query.Mood.GRUMPY;

				import dev.outpost.query.Mood;

				public class Spool {

					boolean sulks(Mood mood) {
						return mood == GRUMPY;
					}
				}
				""");
		write("server/src/main/java/dev/outpost/ingest/Bystander.java", """
				package dev.outpost.ingest;

				public class Bystander {

					String grumpy() {
						return "GRUMPY";
					}
				}
				""");
		repo.commit("add mood and its users");
		write(MOOD_PATH, MOOD.replace("GRUMPY(\"meh\")", "GRUMPY(\"hmph\")"));

		String output = run();

		assertThat(gradlewArguments()).containsExactly("pitest",
				"-Ppit.classes=dev.outpost.query.Mood,dev.outpost.query.Mood$*,dev.outpost.ingest.Spool,"
						+ "dev.outpost.ingest.Spool$*,dev.outpost.uptime.Prober,dev.outpost.uptime.Prober$*",
				"-Ppit.tests=dev.outpost.query.GreeterTest,dev.outpost.query.ParserTest,dev.outpost.uptime.ProberTest",
				"-Ppit.scope=build/mutation-scope.txt");
		assertThat(scope()).containsExactly("dev/outpost/ingest/Spool.java 9-11", "dev/outpost/query/Mood.java 6-6 22-24",
				"dev/outpost/uptime/Prober.java 7-9");
		assertThat(output).contains("Mutating: dev.outpost.query.Mood (users of GRUMPY: isGrumpy), "
				+ "dev.outpost.ingest.Spool (users of Mood.GRUMPY: sulks), "
				+ "dev.outpost.uptime.Prober (users of Mood.GRUMPY: grumpy)")
			.contains("Tests in: dev.outpost.ingest dev.outpost.query dev.outpost.uptime");
	}

	@Test
	void aChangedInterfaceConstantBringsInItsUsersInOtherClasses() throws Exception {
		write("server/src/main/java/dev/outpost/query/Limits.java",
				"package dev.outpost.query;\n\npublic interface Limits {\n\n\tint PAGE = 50;\n}\n");
		write("server/src/main/java/dev/outpost/uptime/Pager.java", """
				package dev.outpost.uptime;

				import dev.outpost.query.Limits;

				class Pager {

					int page() {
						return Limits.PAGE;
					}
				}
				""");
		repo.commit("add limits and pager");
		write("server/src/main/java/dev/outpost/query/Limits.java",
				"package dev.outpost.query;\n\npublic interface Limits {\n\n\tint PAGE = 100;\n}\n");

		assertThat(run()).contains("dev.outpost.uptime.Pager (users of Limits.PAGE: page)");
	}

	@Test
	void aChangedRecordComponentWidensTheScopeToTheWholeClass() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("record Farewell(String name)", "record Farewell(String name, int times)"));

		String output = run();

		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 5-36");
		assertThat(output).contains("Mutating: dev.outpost.query.Greeter (whole class: line 30 declares a record component)");
	}

	@Test
	void aChangeToImportsAndBlankLinesAloneMutatesNothing() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("import java.util.List;", "import java.util.List;\nimport java.util.Map;")
			.replace("\t}\n\n\tpublic String shout", "\t}\n\n\n\tpublic String shout"));

		assertThat(run()).isEqualTo("No production code changed against HEAD beyond imports and blank lines.");
		assertThat(repo.resolve("server/gradlew-arguments")).doesNotExist();
	}

	@Test
	void anAddedMethodIsInScopeWithoutTheBlankLineBeforeItWideningToTheClass() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("\trecord Farewell", """
					public String whisper(String name) {
						return greeting.toLowerCase() + " " + name;
					}

				\trecord Farewell"""));

		String output = run();

		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 30-32");
		assertThat(output).contains("Mutating: dev.outpost.query.Greeter (whisper)");
	}

	@Test
	void aRemovedMethodWidensTheScopeToTheWholeClass() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("""
					public String shout(String name) {
						if (name.isBlank()) {
							return "";
						}
						return greeting.toUpperCase() + " " + name;
					}

				""", ""));

		String output = run();

		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 5-29");
		assertThat(output).contains("Mutating: dev.outpost.query.Greeter (whole class: shout was removed)");
	}

	@Test
	void aTopLevelTypeTheDiffLeftAloneIsNotMutated() throws Exception {
		String twoTypes = GREETER + """

				record Greeting(String text) {

					String loud() {
						return text.toUpperCase();
					}
				}
				""";
		write(GREETER_PATH, twoTypes);
		repo.commit("add greeter and greeting");
		write(GREETER_PATH, twoTypes.replace("text.toUpperCase()", "text.toUpperCase() + \"!\""));

		String output = run();

		assertThat(gradlewArguments()).contains("-Ppit.classes=dev.outpost.query.Greeting,dev.outpost.query.Greeting$*");
		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 40-42");
		assertThat(output).contains("Mutating: dev.outpost.query.Greeting (loud)");
	}

	@Test
	void anAnnotationRemovedFromAMethodPutsThatMethodInScope() throws Exception {
		write(GREETER_PATH, GREETER.replace("\tpublic String shout", "\t@Deprecated\n\tpublic String shout"));
		repo.commit("add greeter with a deprecated shout");
		write(GREETER_PATH, GREETER);

		String output = run();

		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 23-28");
		assertThat(output).contains("Mutating: dev.outpost.query.Greeter (shout)");
	}

	@Test
	void anAnnotationRemovedFromTheClassWidensTheScopeToTheWholeClass() throws Exception {
		write(GREETER_PATH, GREETER.replace("public class Greeter", "@Deprecated\npublic class Greeter"));
		repo.commit("add deprecated greeter");
		write(GREETER_PATH, GREETER);

		String output = run();

		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 5-36");
		assertThat(output)
			.contains("Mutating: dev.outpost.query.Greeter (whole class: a line outside a method or field was removed)");
	}

	@Test
	void aRemovedFieldBringsInTheMethodsThatUsedItBeforeTheChange() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("""
					private final String greeting;

					public Greeter(String greeting) {
				""", """
					public Greeter(String salutation) {
				"""));

		String output = run();

		assertThat(scope()).containsExactly("dev/outpost/query/Greeter.java 9-11 13-19 21-26");
		assertThat(output).contains("Mutating: dev.outpost.query.Greeter (<init>; users of greeting: greet, shout)");
	}

	@Test
	void aRenamedFileIsMutatedWhole() throws Exception {
		commitGreeter();
		repo.git("mv", GREETER_PATH, "server/src/main/java/dev/outpost/query/Welcomer.java");
		write("server/src/main/java/dev/outpost/query/Welcomer.java", GREETER.replace("Greeter", "Welcomer"));
		repo.git("add", "--all");

		String output = run();

		assertThat(scope()).containsExactly("dev/outpost/query/Welcomer.java 5-36");
		assertThat(output).contains("Mutating: dev.outpost.query.Welcomer (whole class: renamed file)");
	}

	@Test
	void aChangeToImportsBesideChangedTestsStillMutatesTheClassTheTestsAreNamedAfter() throws Exception {
		commitGreeter();
		write(GREETER_PATH, GREETER.replace("import java.util.List;", "import java.util.List;\nimport java.util.Map;"));
		write("server/src/test/java/dev/outpost/query/GreeterTest.java", "class GreeterTest { int changed; }");

		run();

		assertThat(gradlewArguments()).contains("-Ppit.classes=dev.outpost.query.Greeter,dev.outpost.query.Greeter$*");
	}

	@Test
	void aNamedClassIsMutatedWholeWithNoScopeAgainstTheTestsInItsPackage() throws Exception {
		commitGreeter();

		String output = run("--class", "dev.outpost.query.Greeter");

		assertThat(gradlewArguments()).containsExactly("pitest",
				"-Ppit.classes=dev.outpost.query.Greeter,dev.outpost.query.Greeter$*",
				"-Ppit.tests=dev.outpost.query.GreeterTest,dev.outpost.query.ParserTest");
		assertThat(output).contains("Mutating: dev.outpost.query.Greeter (whole class)")
			.contains("Tests in: dev.outpost.query");
	}

	@Test
	void classesCanBeNamedWithoutTheirPackageAndSeveralAtOnce() throws Exception {
		commitGreeter();

		run("--class", "Greeter,Parser");

		assertThat(gradlewArguments()).contains("-Ppit.classes=dev.outpost.query.Greeter,dev.outpost.query.Greeter$*,"
				+ "dev.outpost.query.Parser,dev.outpost.query.Parser$*");
	}

	@Test
	void aNamedClassThatDoesNotExistIsRefused() throws Exception {
		ScriptRepository.Outcome outcome = attempt("--class", "Missing");

		assertThat(outcome.exitCode()).isEqualTo(2);
		assertThat(outcome.output()).isEqualTo("No class named Missing under server/src/main/java.");
	}

	@Test
	void aClassNameSharedByTwoPackagesMustBeGivenInFull() throws Exception {
		write("server/src/main/java/dev/outpost/uptime/Parser.java", "package dev.outpost.uptime;\n\npublic class Parser {\n}\n");

		ScriptRepository.Outcome outcome = attempt("--class", "Parser");

		assertThat(outcome.exitCode()).isEqualTo(2);
		assertThat(outcome.output())
			.isEqualTo("Parser names more than one class: dev.outpost.query.Parser, dev.outpost.uptime.Parser.");
	}

	@Test
	void theWholeSuiteRunsWhenAskedFor() throws Exception {
		commitGreeter();

		String output = run("--class", "Greeter", "--all-tests");

		assertThat(gradlewArguments()).contains("-Ppit.tests=dev.outpost.*");
		assertThat(output).contains("Tests in: the whole suite");
	}

	@Test
	void aChangeToTestsAloneMutatesTheClassTheChangedTestIsNamedAfter() throws Exception {
		commitGreeter();
		write("server/src/test/java/dev/outpost/query/GreeterTest.java", "class GreeterTest { int changed; }");
		write("server/src/test/java/dev/outpost/query/GreeterIntegrationTest.java", "class GreeterIntegrationTest {}");

		String output = run();

		assertThat(gradlewArguments()).containsExactly("pitest",
				"-Ppit.classes=dev.outpost.query.Greeter,dev.outpost.query.Greeter$*",
				"-Ppit.tests=dev.outpost.query.GreeterIntegrationTest,dev.outpost.query.GreeterTest,dev.outpost.query.ParserTest");
		assertThat(output).startsWith("""
				Only tests changed against HEAD: mutating the classes they are named after.
				Mutating: dev.outpost.query.Greeter (whole class: pinned by GreeterIntegrationTest, GreeterTest)
				""");
	}

	@Test
	void aRemovedTestStillNamesTheClassItPinned() throws Exception {
		Files.delete(repo.resolve("server/src/test/java/dev/outpost/query/ParserTest.java"));

		run();

		assertThat(gradlewArguments()).contains("-Ppit.classes=dev.outpost.query.Parser,dev.outpost.query.Parser$*");
	}

	@Test
	void aChangedTestNamedAfterNoClassAsksForTheClassItPins() throws Exception {
		write("server/src/test/java/dev/outpost/uptime/ProberTest.java", "class ProberTest { int changed; }");

		assertThat(run()).isEqualTo("Only tests changed against HEAD, and they (ProberTest) are named after no production "
				+ "class: pass the class they pin with --class.");
		assertThat(repo.resolve("server/gradlew-arguments")).doesNotExist();
	}

	@Test
	void argumentsOtherThanOneBaseRefOrNamedClassesPrintTheUsage() throws Exception {
		for (String[] args : List.of(new String[] { "--bogus" }, new String[] { "main", "--class", "Parser" },
				new String[] { "--class" }, new String[] { "main", "other" })) {
			ScriptRepository.Outcome outcome = attempt(args);

			assertThat(outcome.exitCode()).isEqualTo(2);
			assertThat(outcome.output()).startsWith("Usage: mutate-diff.sh [--all-tests] [base-ref]");
		}
	}

	@Test
	void aFailedPitRunThatNamesNoCausePrintsTheEndOfItsLog() throws Exception {
		write(GREETER_PATH, GREETER);
		gradlew(GRADLEW_WHOSE_PITEST_FAILS_WITHOUT_NAMING_A_CAUSE);

		ScriptRepository.Outcome outcome = attempt();

		assertThat(outcome.exitCode()).isEqualTo(1);
		assertThat(outcome.output()).contains("PIT failed. Full log: server/build/pitest.log")
			.contains("Starting PIT")
			.contains("Killed")
			.doesNotContain("Left out");
	}

	@Test
	void aPitRunThatSucceedsWithoutWritingAReportFails() throws Exception {
		write(GREETER_PATH, GREETER);
		gradlew(GRADLEW_WHOSE_PITEST_SUCCEEDS_WITHOUT_WRITING_A_REPORT);

		ScriptRepository.Outcome outcome = attempt();

		assertThat(outcome.exitCode()).isEqualTo(1);
		assertThat(outcome.output()).endsWith("PIT wrote no report. Full log: server/build/pitest.log");
	}

	@Test
	void theLogIsNamedBeforePitStartsAndALongRunReportsWhatTheLogShowsSoFar() throws Exception {
		write(GREETER_PATH, GREETER);
		gradlew(GRADLEW_WHOSE_PITEST_LOGS_ONE_TIMEOUT_THEN_TAKES_THREE_SECONDS);

		ScriptRepository.Outcome outcome = repo.attempt(SCRIPT, Map.of("MUTATE_DIFF_PROGRESS_SECONDS", "1"), "HEAD");

		assertThat(outcome.output()).contains("Tests in: dev.outpost.query\nPIT log: server/build/pitest.log\n")
			.containsPattern("PIT has run for 0 min 0[12] s: coverage calculated, 1 mutant timed out\\.\n")
			.contains("1 KILLED");
	}

	@Test
	void aRunTheAgentPromptStopsOnIsOneThatMutatedNothingAndEveryRunThatMutatedNothingIsOneItStopsOn() throws Exception {
		commitGreeter();
		List<String> stopPhrases = phrasesTheAgentPromptStopsOn();
		List<String> stopped = List.of(outputAfter(() -> write("README.md", "changed")),
				outputAfter(() -> write(GREETER_PATH,
						GREETER.replace("import java.util.List;", "import java.util.List;\nimport java.util.Map;"))),
				outputAfter(() -> write("server/src/test/java/dev/outpost/uptime/ProberTest.java", "class ProberTest { int changed; }")),
				outputAfter(() -> write("server/src/main/java/dev/outpost/ingest/Spool.java",
						"package dev.outpost.ingest;\n\npublic class Spool {\n}\n")),
				outputAfter(() -> {
					changeGreet();
					write("pit-report.xml", report());
				}), outputAfter(() -> {
					changeGreet();
					gradlew(GRADLEW_WHOSE_PITEST_FAILS_THE_WAY_PIT_DOES_ON_A_RED_SUITE);
				}), outputAfter(() -> {
					changeGreet();
					gradlew(GRADLEW_WHOSE_PITEST_SUCCEEDS_WITHOUT_WRITING_A_REPORT);
				}));
		List<String> mutated = List.of(outputAfter(this::changeGreet),
				outputAfter(() -> write("server/src/main/java/dev/outpost/query/Welcomer.java",
						GREETER.replace("Greeter", "Welcomer"))),
				outputAfter(() -> write("server/src/test/java/dev/outpost/query/GreeterTest.java", "class GreeterTest { int changed; }")),
				outputAfter(() -> {
					write("server/src/test/java/dev/outpost/query/GreeterTest.java", "class GreeterTest { int changed; }");
					write("server/src/test/java/dev/outpost/uptime/ProberTest.java", "class ProberTest { int changed; }");
				}), outputAfter(() -> {
				}, "--class", "Greeter"));

		assertThat(stopPhrases).contains("Mutating:", "PIT failed");
		assertThat(stopPhrases).filteredOn(phrase -> !phrase.equals("Mutating:"))
			.allSatisfy(phrase -> {
				assertThat(stopped).as("a run that stops prints '%s'", phrase).anySatisfy(output -> assertThat(output).contains(phrase));
				assertThat(mutated).as("no run that mutated prints '%s'", phrase).allSatisfy(output -> assertThat(output).doesNotContain(phrase));
			});
		assertThat(stopped).allSatisfy(output -> assertThat(output).satisfiesAnyOf(
				stoppedOutput -> assertThat(stoppedOutput).doesNotContain("Mutating:"),
				stoppedOutput -> assertThat(stopPhrases.stream().filter(phrase -> !phrase.equals("Mutating:")))
					.anySatisfy(phrase -> assertThat(stoppedOutput).contains(phrase))));
		assertThat(mutated).allSatisfy(output -> assertThat(output).contains("Mutating:").contains("1 KILLED"));
	}

	@Test
	void theLinesTheAgentPromptReadsAreTheLinesTheScriptPrints() throws Exception {
		String prompt = Files.readString(AGENT_PROMPT);
		commitGreeter();
		String withASurvivor = outputAfter(() -> {
			changeGreet();
			write("pit-report.xml", report(mutation("SURVIVED", 19, "<killingTest/>", "changed conditional boundary")));
		});
		String withATestNamedAfterNoClass = outputAfter(() -> {
			write("server/src/test/java/dev/outpost/query/GreeterTest.java", "class GreeterTest { int changed; }");
			write("server/src/test/java/dev/outpost/uptime/ProberTest.java", "class ProberTest { int changed; }");
		});

		assertThat(prompt).contains("`STATUS path:line method: description`");
		assertThat(withASurvivor).containsPattern("(?m)^SURVIVED \\S+:19 greet: changed conditional boundary$");
		assertThat(prompt).contains("`Changed tests named after no production class`");
		assertThat(withATestNamedAfterNoClass).contains("Changed tests named after no production class: ProberTest.");
		assertThat(prompt).contains("`On changed lines (must be killed)`")
			.contains("`Elsewhere in scope (a baseline question)`")
			.contains("`(killed by <test>)`");
		assertThat(withASurvivor).contains("On changed lines (must be killed)")
			.contains("Elsewhere in scope (a baseline question):\nSURVIVED");
		assertThat(prompt).contains("`whole class`");
		assertThat(withATestNamedAfterNoClass).contains("(whole class: pinned by GreeterTest)");
	}

	private interface Change {

		void apply() throws Exception;
	}

	private String outputAfter(Change change, String... args) throws Exception {
		repo.git("reset", "--quiet", "--hard");
		repo.git("clean", "--quiet", "--force", "-d");
		change.apply();
		return attempt(args).output();
	}

	private void changeGreet() throws IOException {
		write(GREETER_PATH, GREETER.replace("greeting + \" \" + name)", "greeting + \", \" + name)"));
	}

	private static List<String> phrasesTheAgentPromptStopsOn() throws IOException {
		String prompt = Files.readString(AGENT_PROMPT);
		String stopRules = prompt.substring(prompt.indexOf("Finish here"), prompt.indexOf("Otherwise the script prints"));
		return Pattern.compile("`([^`]+)`")
			.matcher(stopRules)
			.results()
			.map(match -> match.group(1).replaceAll("\\s+", " "))
			.toList();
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

	private void commitGreeter() throws Exception {
		write(GREETER_PATH, GREETER);
		repo.commit("add greeter");
	}

	private void gradlew(String script) throws IOException {
		Path gradlew = write("server/gradlew", script);
		Files.setPosixFilePermissions(gradlew, PosixFilePermissions.fromString("rwxr-xr-x"));
	}

	private List<String> gradlewArguments() throws IOException {
		return Files.readAllLines(repo.resolve("server/gradlew-arguments"), StandardCharsets.UTF_8);
	}

	private List<String> scope() throws IOException {
		return Files.readAllLines(repo.resolve("server/build/mutation-scope.txt"), StandardCharsets.UTF_8);
	}

	private Path write(String path, String content) throws IOException {
		return repo.write(path, content);
	}

	private String run(String... args) throws Exception {
		ScriptRepository.Outcome outcome = attempt(args);
		assertThat(outcome.exitCode()).as(outcome.output()).isZero();
		return outcome.output();
	}

	private ScriptRepository.Outcome attempt(String... args) throws Exception {
		return repo.attempt(SCRIPT, args.length == 0 ? new String[] { "HEAD" } : args);
	}
}
