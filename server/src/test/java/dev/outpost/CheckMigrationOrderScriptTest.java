package dev.outpost;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.support.ScriptRepository;
import dev.outpost.support.ScriptRepository.Outcome;
import java.nio.file.Path;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.api.parallel.Execution;
import org.junit.jupiter.api.parallel.ExecutionMode;

@Execution(ExecutionMode.CONCURRENT)
class CheckMigrationOrderScriptTest {

	private static final Path SCRIPT = ScriptRepository.script("check-migration-order.sh");

	private static final String MIGRATIONS = "server/src/main/resources/db/migration/";

	@TempDir
	Path directory;

	ScriptRepository repo;

	@BeforeEach
	void aBaseWithTwoMigrationsAndABranchOffIt() throws Exception {
		repo = new ScriptRepository(directory);
		repo.write(MIGRATIONS + "V1__init.sql", "SELECT 1;");
		repo.write(MIGRATIONS + "V2__projects.sql", "SELECT 2;");
		repo.commit("initial");
		repo.git("checkout", "--quiet", "-b", "feature");
	}

	@Test
	void aNewMigrationAboveTheHighestOnTheBasePasses() throws Exception {
		repo.write(MIGRATIONS + "V3__uptime.sql", "SELECT 3;");
		repo.commit("add uptime");

		assertThat(repo.run(SCRIPT, "main")).isEqualTo("New migrations sort above V2 on main.");
	}

	@Test
	void aBranchWithoutNewMigrationsPasses() throws Exception {
		repo.write("README.md", "hello");
		repo.commit("docs");

		assertThat(repo.run(SCRIPT, "main")).isEqualTo("New migrations sort above V2 on main.");
	}

	@Test
	void aNewMigrationThatReusesANumberFromTheBaseFailsAndNamesTheNextFreeNumber() throws Exception {
		repo.write(MIGRATIONS + "V2__uptime.sql", "SELECT 3;");
		repo.commit("add uptime");

		Outcome outcome = repo.attempt(SCRIPT, "main");

		assertThat(outcome.exitCode()).isEqualTo(1);
		assertThat(outcome.output()).isEqualTo(MIGRATIONS
				+ "V2__uptime.sql: V2 is not above V2, the highest migration on main. Renumber it to V3 or later.");
	}

	@Test
	void aMigrationThatLandedOnTheBaseAfterTheBranchStartedStillCounts() throws Exception {
		repo.write(MIGRATIONS + "V3__uptime.sql", "SELECT 3;");
		repo.commit("add uptime");
		repo.git("checkout", "--quiet", "main");
		repo.write(MIGRATIONS + "V3__releases.sql", "SELECT 3;");
		repo.commit("add releases");
		repo.git("checkout", "--quiet", "feature");

		Outcome outcome = repo.attempt(SCRIPT, "main");

		assertThat(outcome.exitCode()).isEqualTo(1);
		assertThat(outcome.output()).contains("V3__uptime.sql: V3 is not above V3").contains("Renumber it to V4 or later.");
	}

	@Test
	void theBaseRefIsRequired() throws Exception {
		Outcome outcome = repo.attempt(SCRIPT);

		assertThat(outcome.exitCode()).isNotZero();
		assertThat(outcome.output()).contains("usage: check-migration-order.sh <base-ref>");
	}
}
