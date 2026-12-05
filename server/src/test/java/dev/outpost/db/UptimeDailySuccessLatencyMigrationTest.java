package dev.outpost.db;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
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
class UptimeDailySuccessLatencyMigrationTest {

	private static final String SCHEMA = "v27_backfill";

	@Autowired
	DataSource dataSource;

	@Autowired
	JdbcClient jdbc;

	@AfterEach
	void dropSchema() {
		jdbc.sql("DROP SCHEMA IF EXISTS " + SCHEMA + " CASCADE").update();
	}

	@Test
	void successLatencyIsSummedFromRetainedChecksAndUnknownWhereRetentionTrimmedTheDay() {
		migrateTo("26");
		long monitor = monitor();
		check(monitor, "2026-06-01T00:00:00Z", true, 100);
		check(monitor, "2026-06-01T00:01:00Z", false, 10_000);
		check(monitor, "2026-06-01T00:02:00Z", true, 300);
		rollupDay(monitor, "2026-06-01", 3, 1, 10_400);
		check(monitor, "2026-06-02T23:59:00Z", true, 50);
		rollupDay(monitor, "2026-06-02", 4, 0, 200);
		check(monitor, "2026-06-03T00:00:00Z", false, 10_000);
		check(monitor, "2026-06-03T00:01:00Z", false, 10_000);
		rollupDay(monitor, "2026-06-03", 2, 2, 20_000);

		migrateTo("27");

		Map<LocalDate, Long> sums = new HashMap<>();
		jdbc.sql("SELECT day, success_latency_sum_ms FROM %s.uptime_check_daily".formatted(SCHEMA))
			.query(rs -> {
				sums.put(rs.getObject(1, LocalDate.class), rs.getObject(2, Long.class));
			});
		assertThat(sums).hasSize(3)
			.containsEntry(LocalDate.parse("2026-06-01"), 400L)
			.containsEntry(LocalDate.parse("2026-06-02"), null)
			.containsEntry(LocalDate.parse("2026-06-03"), 0L);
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

	private long monitor() {
		long project = jdbc.sql("INSERT INTO %s.project (slug, name) VALUES ('p', 'P') RETURNING id".formatted(SCHEMA))
			.query(Long.class)
			.single();
		return jdbc.sql("""
				INSERT INTO %s.uptime_monitor (project_id, environment, url, interval_seconds)
				VALUES (?, 'prod', 'https://shop.test/health', 60) RETURNING id
				""".formatted(SCHEMA)).param(project).query(Long.class).single();
	}

	private void check(long monitor, String at, boolean success, int latencyMs) {
		jdbc.sql("""
				INSERT INTO %s.uptime_check (monitor_id, checked_at, success, latency_ms, failure_kind)
				VALUES (?, ?::timestamptz, ?, ?, ?)
				""".formatted(SCHEMA))
			.param(monitor)
			.param(at)
			.param(success)
			.param(latencyMs)
			.param(success ? null : "timeout")
			.update();
	}

	private void rollupDay(long monitor, String day, int total, int failures, long latencySumMs) {
		jdbc.sql("""
				INSERT INTO %s.uptime_check_daily (monitor_id, day, total, failures, latency_sum_ms)
				VALUES (?, ?::date, ?, ?, ?)
				""".formatted(SCHEMA)).param(monitor).param(day).param(total).param(failures).param(latencySumMs)
			.update();
	}
}
