package dev.outpost.db;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class IssueReleaseEnvStatsBackfillMigrationTest {

	private static final String SCHEMA = "v33_backfill";

	private static final Instant NOW = Instant.now().truncatedTo(ChronoUnit.SECONDS);

	private record Stats(long issue, long project, String release, String environment, long events, Instant firstSeen,
			Instant lastSeen) {
	}

	@Autowired
	DataSource dataSource;

	@Autowired
	JdbcClient jdbc;

	long project;

	@BeforeEach
	void migrateToTheVersionBefore() {
		migrateTo("32");
		jdbc.sql("CREATE TABLE %s.event_backfill PARTITION OF %s.event FOR VALUES FROM ('2000-01-01') TO ('2100-01-01')"
			.formatted(SCHEMA, SCHEMA)).update();
		project = jdbc.sql("INSERT INTO %s.project (slug, name) VALUES ('p', 'P') RETURNING id".formatted(SCHEMA))
			.query(Long.class)
			.single();
	}

	@AfterEach
	void dropSchema() {
		jdbc.sql("DROP SCHEMA IF EXISTS " + SCHEMA + " CASCADE").update();
	}

	@Test
	void backfillKeepsOneRowPerIssueReleaseAndEnvironmentWithItsFirstAndLastEvent() {
		long boom = issue("boom");
		long crash = issue("crash");
		event(boom, "shop@1.0.0", "production", daysAgo(5));
		event(boom, "shop@1.0.0", "production", daysAgo(3));
		event(boom, "shop@1.0.0", "production", daysAgo(4));
		event(boom, "shop@1.0.0", "staging", daysAgo(8));
		event(boom, "shop@1.1.0", "production", daysAgo(1));
		event(crash, "shop@1.0.0", "production", daysAgo(2));

		migrateTo("33");

		assertThat(stats()).containsExactlyInAnyOrder(
				new Stats(boom, project, "shop@1.0.0", "production", 3, daysAgo(5), daysAgo(3)),
				new Stats(boom, project, "shop@1.0.0", "staging", 1, daysAgo(8), daysAgo(8)),
				new Stats(boom, project, "shop@1.1.0", "production", 1, daysAgo(1), daysAgo(1)),
				new Stats(crash, project, "shop@1.0.0", "production", 1, daysAgo(2), daysAgo(2)));
	}

	@Test
	void backfillSkipsEventsWithoutANamedReleaseAndEventsWhoseIssueIsGone() {
		long boom = issue("boom");
		event(boom, "shop@1.0.0", "production", daysAgo(3));
		event(boom, null, "production", daysAgo(9));
		event(boom, "", "production", daysAgo(9));
		event(boom, "  ", "production", daysAgo(9));
		event(boom + 1000, "shop@1.0.0", "production", daysAgo(9));

		migrateTo("33");

		assertThat(stats())
			.containsExactly(new Stats(boom, project, "shop@1.0.0", "production", 1, daysAgo(3), daysAgo(3)));
	}

	@Test
	void theRollupItReplacesIsDropped() {
		assertThat(tableNamed("issue_release_stats")).isNotNull();

		migrateTo("33");

		assertThat(tableNamed("issue_release_stats")).isNull();
		assertThat(tableNamed("issue_release_env_stats")).isNotNull();
	}

	private String tableNamed(String table) {
		return jdbc.sql("SELECT to_regclass(?)::text").param(SCHEMA + "." + table).query(String.class).optional().orElse(null);
	}

	private static Instant daysAgo(int days) {
		return NOW.minus(days, ChronoUnit.DAYS);
	}

	private List<Stats> stats() {
		return jdbc.sql("""
				SELECT issue_id, project_id, release, environment, event_count, first_seen, last_seen
				FROM %s.issue_release_env_stats
				""".formatted(SCHEMA))
			.query((rs, i) -> new Stats(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4), rs.getLong(5),
					rs.getTimestamp(6).toInstant(), rs.getTimestamp(7).toInstant()))
			.list();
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

	private long issue(String fingerprint) {
		return jdbc.sql("""
				INSERT INTO %s.issue (project_id, fingerprint, title, first_seen, last_seen)
				VALUES (?, ?, ?, now(), now()) RETURNING id
				""".formatted(SCHEMA)).param(project).param(fingerprint).param(fingerprint).query(Long.class).single();
	}

	private void event(long issue, String release, String environment, Instant timestamp) {
		jdbc.sql("""
				INSERT INTO %s.event (id, project_id, issue_id, environment, release, "timestamp", data)
				VALUES (?, ?, ?, ?, ?, ?::timestamptz, '{}'::jsonb)
				""".formatted(SCHEMA))
			.param(UUID.randomUUID())
			.param(project)
			.param(issue)
			.param(environment)
			.param(release)
			.param(timestamp.toString())
			.update();
	}

}
