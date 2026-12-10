package dev.outpost.db;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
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
class LogAttributeKeyBackfillMigrationTest {

	private static final String SCHEMA = "v30_backfill";

	@Autowired
	DataSource dataSource;

	@Autowired
	JdbcClient jdbc;

	record Key(long project, String key, Instant lastSeen, long records) {
	}

	@AfterEach
	void dropSchema() {
		jdbc.sql("DROP SCHEMA IF EXISTS " + SCHEMA + " CASCADE").update();
	}

	@Test
	void backfillCatalogsEveryScalarKeyPerProjectWithItsNewestTimestampAndCount() {
		migrateTo("29");
		jdbc.sql(("CREATE TABLE %s.log_record_backfill PARTITION OF %s.log_record "
				+ "FOR VALUES FROM ('2026-01-01') TO ('2027-01-01')").formatted(SCHEMA, SCHEMA)).update();
		long shop = project("shop");
		long billing = project("billing");
		log(shop, "2026-06-01T00:00:00Z", """
				{"logger.name": "Cart", "user.id": 42, "enabled": true, "ctx": {"a": 1}, "tags": ["x"], "none": null}""");
		log(shop, "2026-06-03T00:00:00Z", """
				{"logger.name": "Checkout", "user.id": "42"}""");
		log(shop, "2026-06-02T00:00:00Z", """
				{"logger.name": "Cart"}""");
		log(shop, "2026-06-04T00:00:00Z", "[1, 2]");
		log(billing, "2026-06-05T00:00:00Z", """
				{"logger.name": "Invoice"}""");
		log(999_999, "2026-06-05T00:00:00Z", """
				{"orphan.key": "x"}""");

		migrateTo("30");

		assertThat(jdbc.sql("SELECT project_id, key, last_seen, record_count FROM %s.log_attribute_key"
			.formatted(SCHEMA))
			.query((rs, i) -> new Key(rs.getLong(1), rs.getString(2), rs.getTimestamp(3).toInstant(), rs.getLong(4)))
			.list()).containsExactlyInAnyOrderElementsOf(List.of(
					new Key(shop, "logger.name", Instant.parse("2026-06-03T00:00:00Z"), 3),
					new Key(shop, "user.id", Instant.parse("2026-06-03T00:00:00Z"), 2),
					new Key(shop, "enabled", Instant.parse("2026-06-01T00:00:00Z"), 1),
					new Key(billing, "logger.name", Instant.parse("2026-06-05T00:00:00Z"), 1)));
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

	private long project(String slug) {
		return jdbc.sql("INSERT INTO %s.project (slug, name) VALUES (?, ?) RETURNING id".formatted(SCHEMA))
			.param(slug)
			.param(slug)
			.query(Long.class)
			.single();
	}

	private void log(long project, String timestamp, String attributes) {
		jdbc.sql("""
				INSERT INTO %s.log_record (id, project_id, environment, "timestamp", level, body, attributes)
				VALUES (?, ?, 'prod', ?::timestamptz, 'info', 'body', ?::jsonb)
				""".formatted(SCHEMA)).param(UUID.randomUUID()).param(project).param(timestamp).param(attributes)
			.update();
	}
}
