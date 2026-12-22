package dev.outpost.db;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import java.util.List;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class DeletedProjectTelemetryMigrationTest {

	private static final String SCHEMA = "v34_deleted_projects";

	@Autowired
	DataSource dataSource;

	@Autowired
	JdbcClient jdbc;

	@AfterEach
	void dropSchema() {
		jdbc.sql("DROP SCHEMA IF EXISTS " + SCHEMA + " CASCADE").update();
	}

	@Test
	void removesWhatEarlierProjectDeletionsLeftBehindAndNothingElse() {
		migrateTo("33");
		for (String table : List.of("txn", "span", "log_record")) {
			jdbc.sql("CREATE TABLE %s.%s_all PARTITION OF %s.%s FOR VALUES FROM ('2000-01-01') TO ('2100-01-01')"
				.formatted(SCHEMA, table, SCHEMA, table)).update();
		}
		long project = project("kept");
		long newestProject = project("deleted");
		telemetryOf(project);
		telemetryOf(newestProject);
		jdbc.sql("DELETE FROM %s.project WHERE id = ?".formatted(SCHEMA)).param(newestProject).update();

		migrateTo("34");

		for (String table : List.of("txn", "span", "log_record")) {
			assertThat(jdbc.sql("SELECT project_id FROM %s.%s".formatted(SCHEMA, table)).query(Long.class).list()).as(table)
				.containsExactly(project);
		}
	}

	private long project(String name) {
		return jdbc.sql("INSERT INTO %s.project (slug, name) VALUES (?, ?) RETURNING id".formatted(SCHEMA)).param(name)
			.param(name).query(Long.class).single();
	}

	private void telemetryOf(long project) {
		jdbc.sql("""
				INSERT INTO %s.log_record (id, project_id, environment, "timestamp", level, body)
				VALUES (gen_random_uuid(), ?, 'prod', now(), 'info', 'body')
				""".formatted(SCHEMA)).param(project).update();
		jdbc.sql("""
				INSERT INTO %s.txn (id, project_id, environment, trace_id, span_id, name, start_ts, end_ts, duration_ms)
				VALUES (gen_random_uuid(), ?, 'prod', 't', 's', 'GET /', now(), now(), 0)
				""".formatted(SCHEMA)).param(project).update();
		jdbc.sql("""
				INSERT INTO %s.span (id, txn_id, project_id, trace_id, span_id, start_ts, end_ts, duration_ms)
				VALUES (gen_random_uuid(), gen_random_uuid(), ?, 't', 's', now(), now(), 0)
				""".formatted(SCHEMA)).param(project).update();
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
}
