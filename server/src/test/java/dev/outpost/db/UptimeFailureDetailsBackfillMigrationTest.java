package dev.outpost.db;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import java.util.Map;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * V19's backfill against Uptime Checks recorded before failure details were
 * captured: replays the migrations into a scratch schema, stops at V18,
 * seeds, and only then applies V19.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class UptimeFailureDetailsBackfillMigrationTest {

	private static final String SCHEMA = "v19_backfill";

	@Autowired
	DataSource dataSource;

	@Autowired
	JdbcClient jdbc;

	@AfterEach
	void dropSchema() {
		jdbc.sql("DROP SCHEMA IF EXISTS " + SCHEMA + " CASCADE").update();
	}

	@Test
	void failureKindIsRecoveredFromTheStoredError() {
		migrateTo("18");
		long monitor = monitor();
		check(monitor, "2026-06-01T00:00:00Z", true, 200, null);
		check(monitor, "2026-06-01T00:01:00Z", false, 503, "HTTP 503");
		check(monitor, "2026-06-01T00:02:00Z", false, null,
				"java.net.http.HttpConnectTimeoutException: HTTP connect timed out");
		check(monitor, "2026-06-01T00:03:00Z", false, null, "java.net.http.HttpTimeoutException: request timed out");
		check(monitor, "2026-06-01T00:04:00Z", false, null,
				"javax.net.ssl.SSLHandshakeException: PKIX path building failed");
		check(monitor, "2026-06-01T00:05:00Z", false, null, "java.net.ConnectException: Connection refused");
		check(monitor, "2026-06-01T00:06:00Z", false, null, "interrupted");

		migrateTo("19");

		assertThat(jdbc.sql("SELECT error, failure_kind FROM %s.uptime_check WHERE NOT success".formatted(SCHEMA))
			.query((rs, i) -> Map.entry(rs.getString(1), rs.getString(2)))
			.list()).containsExactlyInAnyOrder(Map.entry("HTTP 503", "http_status"),
					Map.entry("java.net.http.HttpConnectTimeoutException: HTTP connect timed out", "timeout"),
					Map.entry("java.net.http.HttpTimeoutException: request timed out", "timeout"),
					Map.entry("javax.net.ssl.SSLHandshakeException: PKIX path building failed", "tls"),
					Map.entry("java.net.ConnectException: Connection refused", "connection_refused"),
					Map.entry("interrupted", "other"));
		assertThat(jdbc.sql("SELECT failure_kind FROM %s.uptime_check WHERE success".formatted(SCHEMA))
			.query(String.class)
			.list()).containsOnlyNulls();
	}

	@Test
	void incidentsClaimTheirRunOfFailures() {
		migrateTo("18");
		long monitor = monitor();
		check(monitor, "2026-06-01T00:00:00Z", false, 503, "HTTP 503"); // lone, healed below
		check(monitor, "2026-06-01T00:01:00Z", true, 200, null);
		check(monitor, "2026-06-01T00:02:00Z", false, 503, "HTTP 503");
		check(monitor, "2026-06-01T00:03:00Z", false, 503, "HTTP 503");
		check(monitor, "2026-06-01T00:04:00Z", false, 503, "HTTP 503");
		check(monitor, "2026-06-01T00:05:00Z", true, 200, null);
		check(monitor, "2026-06-01T00:06:00Z", false, 503, "HTTP 503"); // still-open Incident
		check(monitor, "2026-06-01T00:07:00Z", false, 503, "HTTP 503");
		check(monitor, "2026-06-01T00:08:00Z", false, 503, "HTTP 503");
		long closed = incident(monitor, "2026-06-01T00:04:00Z", "2026-06-01T00:05:00Z");
		long open = incident(monitor, "2026-06-01T00:08:00Z", null);

		migrateTo("19");

		assertThat(jdbc.sql("""
				SELECT to_char(checked_at AT TIME ZONE 'UTC', 'HH24:MI'), incident_id
				FROM %s.uptime_check WHERE NOT success ORDER BY checked_at
				""".formatted(SCHEMA)).query((rs, i) -> Map.entry(rs.getString(1), rs.getLong(2))).list())
			.containsExactly(Map.entry("00:00", 0L), Map.entry("00:02", closed), Map.entry("00:03", closed),
					Map.entry("00:04", closed), Map.entry("00:06", open), Map.entry("00:07", open),
					Map.entry("00:08", open));
	}

	private void migrateTo(String version) {
		Flyway.configure()
			.dataSource(dataSource)
			.schemas(SCHEMA)
			// pg_trgm's operator classes live in public, where the application's own migration installed it.
			.initSql("SET search_path TO " + SCHEMA + ", public")
			.target(version)
			.load()
			.migrate();
	}

	private long monitor() {
		long project = jdbc.sql("INSERT INTO %s.project (slug, name) VALUES ('p', 'P') RETURNING id".formatted(SCHEMA))
			.query(Long.class)
			.single();
		return jdbc.sql("""
				INSERT INTO %s.uptime_monitor (project_id, environment, url, interval_seconds)
				VALUES (?, 'prod', 'https://shop.test/health', 60) RETURNING id
				""".formatted(SCHEMA)).param(project).query(Long.class).single();
	}

	private void check(long monitor, String at, boolean success, Integer status, String error) {
		jdbc.sql("""
				INSERT INTO %s.uptime_check (monitor_id, checked_at, success, status_code, latency_ms, error)
				VALUES (?, ?::timestamptz, ?, ?, 10, ?)
				""".formatted(SCHEMA)).param(monitor).param(at).param(success).param(status).param(error).update();
	}

	private long incident(long monitor, String openedAt, String closedAt) {
		return jdbc.sql("""
				INSERT INTO %s.uptime_incident (monitor_id, opened_at, closed_at, last_error)
				VALUES (?, ?::timestamptz, ?::timestamptz, 'HTTP 503') RETURNING id
				""".formatted(SCHEMA)).param(monitor).param(openedAt).param(closedAt).query(Long.class).single();
	}
}
