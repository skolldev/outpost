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
class ReleaseFirstSeenBackfillMigrationTest {

	private static final String SCHEMA = "v32_backfill";

	private static final Instant NOW = Instant.now().truncatedTo(ChronoUnit.SECONDS);

	private record FirstSeen(String release, String environment, Instant at) {
	}

	@Autowired
	DataSource dataSource;

	@Autowired
	JdbcClient jdbc;

	long project;

	@BeforeEach
	void migrateToTheVersionBefore() {
		migrateTo("31");
		for (String table : List.of("event", "txn", "log_record")) {
			jdbc.sql("CREATE TABLE %s.%s_backfill PARTITION OF %s.%s FOR VALUES FROM ('2000-01-01') TO ('2100-01-01')"
				.formatted(SCHEMA, table, SCHEMA, table)).update();
		}
		project = jdbc.sql("INSERT INTO %s.project (slug, name) VALUES ('p', 'P') RETURNING id".formatted(SCHEMA))
			.query(Long.class).single();
	}

	@AfterEach
	void dropSchema() {
		jdbc.sql("DROP SCHEMA IF EXISTS " + SCHEMA + " CASCADE").update();
	}

	@Test
	void backfillTakesTheEarliestTelemetryOfAnyKindPerReleaseAndEnvironment() {
		release("shop@1.0.0", daysAgo(10));
		event("shop@1.0.0", "production", daysAgo(3));
		event("shop@1.0.0", "production", daysAgo(5));
		txn("shop@1.0.0", "production", daysAgo(4));
		txn("shop@1.0.0", "staging", daysAgo(8));
		log("shop@1.0.0", "staging", daysAgo(7));
		log("shop@1.0.0", "canary", daysAgo(6));
		event("shop@1.0.0", "canary", daysAgo(2));

		migrateTo("32");

		assertThat(firstSeen()).containsExactlyInAnyOrder(new FirstSeen("shop@1.0.0", "production", daysAgo(5)),
				new FirstSeen("shop@1.0.0", "staging", daysAgo(8)), new FirstSeen("shop@1.0.0", "canary", daysAgo(6)));
	}

	@Test
	void backfillSkipsTelemetryWithoutANamedReleaseAndReleasesWithoutTelemetry() {
		release("shop@1.0.0", daysAgo(10));
		release("uploaded-only", daysAgo(10));
		event("shop@1.0.0", "production", daysAgo(3));
		event(null, "production", daysAgo(9));
		txn("", "production", daysAgo(9));
		log("  ", "production", daysAgo(9));

		migrateTo("32");

		assertThat(firstSeen()).containsExactly(new FirstSeen("shop@1.0.0", "production", daysAgo(3)));
	}

	@Test
	void backfillLeavesOutAReleaseCreatedBeforeTheRetentionWindow() {
		retention("true", "30");
		release("old", daysAgo(31));
		release("recent", daysAgo(29));
		event("old", "production", daysAgo(28));
		event("recent", "production", daysAgo(28));

		migrateTo("32");

		assertThat(firstSeen()).containsExactly(new FirstSeen("recent", "production", daysAgo(28)));
		assertThat(releasesWhoseFirstSeenIsNotRetained()).containsExactly("old");
	}

	@Test
	void backfillKeepsEveryReleaseWhileRetentionIsOff() {
		retention("false", "30");
		release("old", daysAgo(400));
		event("old", "production", daysAgo(390));

		migrateTo("32");

		assertThat(firstSeen()).containsExactly(new FirstSeen("old", "production", daysAgo(390)));
		assertThat(releasesWhoseFirstSeenIsNotRetained()).isEmpty();
	}

	@Test
	void backfillReadsAnUnsupportedRetentionSettingAsTheDefaultNinetyDays() {
		retention("true", "soon");
		release("old", daysAgo(91));
		release("recent", daysAgo(89));
		event("old", "production", daysAgo(80));
		event("recent", "production", daysAgo(80));

		migrateTo("32");

		assertThat(firstSeen()).containsExactly(new FirstSeen("recent", "production", daysAgo(80)));
		assertThat(releasesWhoseFirstSeenIsNotRetained()).containsExactly("old");
	}

	private static Instant daysAgo(int days) {
		return NOW.minus(days, ChronoUnit.DAYS);
	}

	private List<FirstSeen> firstSeen() {
		return jdbc.sql("SELECT release, environment, first_seen FROM %s.release_first_seen".formatted(SCHEMA))
			.query((rs, i) -> new FirstSeen(rs.getString(1), rs.getString(2), rs.getTimestamp(3).toInstant()))
			.list();
	}

	private List<String> releasesWhoseFirstSeenIsNotRetained() {
		return jdbc.sql("SELECT version FROM %s.release WHERE first_seen_not_retained".formatted(SCHEMA))
			.query(String.class)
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

	private void retention(String enabled, String days) {
		jdbc.sql("INSERT INTO %s.setting (key, value) VALUES ('data_retention_enabled', ?), ('data_retention_days', ?)"
			.formatted(SCHEMA)).param(enabled).param(days).update();
	}

	private void release(String version, Instant createdAt) {
		jdbc.sql("INSERT INTO %s.release (project_id, version, created_at) VALUES (?, ?, ?::timestamptz)"
			.formatted(SCHEMA)).param(project).param(version).param(createdAt.toString()).update();
	}

	private void event(String release, String environment, Instant timestamp) {
		jdbc.sql("""
				INSERT INTO %s.event (id, project_id, issue_id, environment, release, "timestamp", data)
				VALUES (?, ?, 1, ?, ?, ?::timestamptz, '{}'::jsonb)
				""".formatted(SCHEMA)).param(UUID.randomUUID()).param(project).param(environment).param(release)
			.param(timestamp.toString()).update();
	}

	private void txn(String release, String environment, Instant start) {
		jdbc.sql("""
				INSERT INTO %s.txn (id, project_id, environment, release, trace_id, span_id, name, start_ts, end_ts,
				                    duration_ms)
				VALUES (?, ?, ?, ?, 't', 's', 'GET /', ?::timestamptz, ?::timestamptz, 1)
				""".formatted(SCHEMA)).param(UUID.randomUUID()).param(project).param(environment).param(release)
			.param(start.toString()).param(start.toString()).update();
	}

	private void log(String release, String environment, Instant timestamp) {
		jdbc.sql("""
				INSERT INTO %s.log_record (id, project_id, environment, release, "timestamp", level, body)
				VALUES (?, ?, ?, ?, ?::timestamptz, 'info', 'hello')
				""".formatted(SCHEMA)).param(UUID.randomUUID()).param(project).param(environment).param(release)
			.param(timestamp.toString()).update();
	}
}
