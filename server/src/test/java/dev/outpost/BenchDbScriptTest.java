package dev.outpost;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.bench.BenchContainerConfiguration;
import dev.outpost.support.ScriptRepository;
import dev.outpost.support.ScriptRepository.Outcome;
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
import org.junit.jupiter.api.parallel.Execution;
import org.junit.jupiter.api.parallel.ExecutionMode;

@Execution(ExecutionMode.CONCURRENT)
class BenchDbScriptTest {

	private static final Path SCRIPT = ScriptRepository.script("bench-db.sh");

	private static final String CHECKOUT = "feature checkout+1";

	private static final String CONTAINER = "outpost-bench-db-feature-checkout-1";

	private static final String REMOVE_CONTAINER = "rm --force --volumes " + CONTAINER;

	private static final String DOCKER_THAT_RECORDS_ITS_CALLS_AND_PUBLISHES_PORT_54329 = """
			#!/usr/bin/env bash
			printf '%s\\n' "$*" >> "$DOCKER_CALLS"
			case "$1" in
			  run)
			    if [ -f "$DOCKER_CALLS.refuse-run" ]; then
			      echo "Cannot connect to the Docker daemon. Is the docker daemon running?" >&2
			      exit 125
			    fi
			    ;;
			  port) echo "127.0.0.1:54329" ;;
			esac
			""";

	private static final String GRADLEW_THAT_REPLAYS_THE_GIVEN_RUN = """
			#!/usr/bin/env bash
			printf '%s\\n' "$@" > gradlew-arguments
			cat ../gradle-output
			exit "$(cat ../gradle-exit)"
			""";

	@TempDir
	Path directory;

	ScriptRepository repo;

	Path dockerCalls;

	@BeforeEach
	void initRepository() throws Exception {
		Path checkout = Files.createDirectory(directory.resolve(CHECKOUT));
		repo = new ScriptRepository(checkout);
		executable(repo.write("server/gradlew", GRADLEW_THAT_REPLAYS_THE_GIVEN_RUN));
		executable(repo.write("bin/docker", DOCKER_THAT_RECORDS_ITS_CALLS_AND_PUBLISHES_PORT_54329));
		repo.write("server/.gitignore", "build/\ngradlew-arguments\n");
		repo.commit("initial");
		dockerCalls = directory.resolve("docker-calls");
		gradleRun(0, "BUILD SUCCESSFUL\n");
	}

	@Test
	void aSeededDatabaseIsLeftRunningAndAnnouncedInOneLineHoldingThePsqlCommand() throws Exception {
		Outcome outcome = benchDb("0.1");

		assertThat(outcome.exitCode()).isZero();
		assertThat(outcome.output()).isEqualTo("Seeded at scale 0.1. Query it with: docker exec -i " + CONTAINER
				+ " psql -U test -d test (remove it with: server/scripts/bench-db.sh stop)");
		assertThat(dockerCalls()).first().isEqualTo(REMOVE_CONTAINER);
		assertThat(dockerCalls()).filteredOn(call -> call.startsWith("rm ")).hasSize(1);
	}

	@Test
	void theSeederIsPointedAtThePortDockerPublishedAndGivenTheScale() throws Exception {
		benchDb("0.1");

		assertThat(gradlewArguments())
			.isEqualTo("benchDatabase\n-Pbench.scale=0.1\n-Pbench.jdbcUrl=jdbc:postgresql://127.0.0.1:54329/test");
	}

	@Test
	void theScaleDefaultsToTheBenchmarksOwn() throws Exception {
		benchDb();

		assertThat(gradlewArguments()).contains("-Pbench.scale=1.0");
	}

	@Test
	void postgresRunsTheImageAndSettingsOfTheBenchmarkContainer() throws Exception {
		benchDb("0.1");

		String run = dockerCalls().stream().filter(call -> call.startsWith("run ")).findFirst().orElseThrow();
		String credentials = BenchContainerConfiguration.DATABASE_USER_AND_PASSWORD_AS_TESTCONTAINERS_NAMES_THEM;
		assertThat(run).contains("--name " + CONTAINER + " ")
			.contains("--shm-size=" + BenchContainerConfiguration.SHARED_MEMORY_BYTES + " ")
			.contains("--publish 127.0.0.1::5432 ")
			.contains("POSTGRES_USER=" + credentials + " ")
			.contains("POSTGRES_PASSWORD=" + credentials + " ")
			.contains("POSTGRES_DB=" + credentials + " ")
			.contains(" " + TestcontainersConfiguration.POSTGRES_IMAGE.asCanonicalNameString() + " postgres ");
		assertThat(settingsOf(run)).isEqualTo(BenchContainerConfiguration.SERVER_SETTINGS);
	}

	@Test
	void aSeedThatFailsRemovesItsContainerAndShowsWhatGradleSaysWentWrong() throws Exception {
		gradleRun(1, """
				* What went wrong:
				Execution failed for task ':benchDatabase'.

				* Try:
				> Run with --stacktrace option to get the stack trace.
				""");

		Outcome outcome = benchDb("0.1");

		assertThat(outcome.exitCode()).isEqualTo(1);
		assertThat(outcome.output()).contains("seeding at scale 0.1 did not finish")
			.contains("Execution failed for task ':benchDatabase'.")
			.doesNotContain("--stacktrace")
			.doesNotContain("Query it with")
			.contains("server/build/bench-db.log");
		assertThat(dockerCalls()).last().isEqualTo(REMOVE_CONTAINER);
	}

	@Test
	void aDockerThatCannotStartTheContainerIsReportedWithoutSeeding() throws Exception {
		Files.writeString(Path.of(dockerCalls + ".refuse-run"), "");

		Outcome outcome = benchDb("0.1");

		assertThat(outcome.exitCode()).isEqualTo(1);
		assertThat(outcome.output()).contains("docker could not start " + CONTAINER)
			.contains("Cannot connect to the Docker daemon");
		assertThat(repo.resolve("server/gradlew-arguments")).doesNotExist();
	}

	@Test
	void stopRemovesTheContainerAndSeedsNothing() throws Exception {
		Outcome outcome = benchDb("stop");

		assertThat(outcome.exitCode()).isZero();
		assertThat(outcome.output()).isEqualTo(CONTAINER + " removed.");
		assertThat(dockerCalls()).containsExactly(REMOVE_CONTAINER);
		assertThat(repo.resolve("server/gradlew-arguments")).doesNotExist();
	}

	private static List<String> settingsOf(String run) {
		String[] words = run.split(" ");
		List<String> settings = new ArrayList<>();
		for (int i = 0; i < words.length - 1; i++) {
			if (words[i].equals("-c")) {
				settings.add(words[i + 1]);
			}
		}
		return settings;
	}

	private void gradleRun(int exitCode, String output) throws IOException {
		repo.write("gradle-output", output);
		repo.write("gradle-exit", Integer.toString(exitCode));
	}

	private Outcome benchDb(String... args) throws Exception {
		String path = repo.resolve("bin") + ":" + System.getenv("PATH");
		return repo.attempt(SCRIPT, Map.of("PATH", path, "DOCKER_CALLS", dockerCalls.toString()), args);
	}

	private List<String> dockerCalls() throws IOException {
		return Files.readAllLines(dockerCalls, StandardCharsets.UTF_8);
	}

	private String gradlewArguments() throws IOException {
		return Files.readString(repo.resolve("server/gradlew-arguments"), StandardCharsets.UTF_8).strip();
	}

	private static void executable(Path file) throws IOException {
		Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rwxr-xr-x"));
	}
}
