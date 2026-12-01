package dev.outpost.db;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.outpost.TestcontainersConfiguration;
import java.util.Map;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class ProjectNameUniquenessMigrationTest {

	private static final String SCHEMA = "v21_project_names";

	@Autowired
	DataSource dataSource;

	@Autowired
	JdbcClient jdbc;

	@AfterEach
	void dropSchema() {
		jdbc.sql("DROP SCHEMA IF EXISTS " + SCHEMA + " CASCADE").update();
	}

	@Test
	void keepsTheOldestOfEachClashingNameAndSuffixesTheRestWithTheirSlug() {
		migrateTo("20");
		project("shop-web", "Frontend");
		project("admin-web", " frontend ");
		project("api", "API");
		project("worker", "");

		migrateTo("21");

		assertThat(jdbc.sql("SELECT slug, name FROM %s.project".formatted(SCHEMA))
			.query((rs, i) -> Map.entry(rs.getString(1), rs.getString(2))).list())
			.containsExactlyInAnyOrder(Map.entry("shop-web", "Frontend"), Map.entry("admin-web", "frontend (admin-web)"),
					Map.entry("api", "API"), Map.entry("worker", "worker"));
	}

	@Test
	void picksAnUnusedNameWhenTheSlugSuffixIsAlreadyTaken() {
		migrateTo("20");
		project("shop-web", "Frontend");
		project("admin-web", "frontend");
		project("legacy", "Frontend (admin-web)");

		migrateTo("21");

		assertThat(jdbc.sql("SELECT slug, name FROM %s.project".formatted(SCHEMA))
			.query((rs, i) -> Map.entry(rs.getString(1), rs.getString(2))).list())
			.containsExactlyInAnyOrder(Map.entry("shop-web", "Frontend"), Map.entry("admin-web", "frontend (admin-web 2)"),
					Map.entry("legacy", "Frontend (admin-web)"));
	}

	@Test
	void rejectsANameThatDiffersOnlyInLetterCaseAfterMigrating() {
		migrateTo("21");
		project("shop-web", "Frontend");

		assertThatThrownBy(() -> project("admin-web", "FRONTEND")).isInstanceOf(DuplicateKeyException.class);
	}

	private void migrateTo(String version) {
		Flyway.configure()
			.dataSource(dataSource)
			.schemas(SCHEMA)
			.initSql("SET search_path TO " + SCHEMA + ", public")
			.target(version)
			.load()
			.migrate();
	}

	private void project(String slug, String name) {
		jdbc.sql("INSERT INTO %s.project (slug, name) VALUES (?, ?)".formatted(SCHEMA)).param(slug).param(name).update();
	}
}
