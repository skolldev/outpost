package dev.outpost.uptime;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.uptime.UptimeStatusService.FailedCheck;
import dev.outpost.uptime.UptimeStatusService.IncidentEntry;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class UptimeDayBoundsTimeZoneIntegrationTest {

	@Autowired
	PostgreSQLContainer postgres;

	@Autowired
	ObjectMapper json;

	private SingleConnectionDataSource berlinTransactionNeverCommitted;
	private JdbcClient berlin;
	private UptimeStatusService status;
	private LocalDate todayInUtc;
	private long monitorId;

	@BeforeEach
	void openBerlinTransaction() {
		berlinTransactionNeverCommitted = new SingleConnectionDataSource(postgres.getJdbcUrl(), postgres.getUsername(),
				postgres.getPassword(), true);
		berlinTransactionNeverCommitted.setAutoCommit(false);
		berlin = JdbcClient.create(berlinTransactionNeverCommitted);
		berlin.sql("SET TIME ZONE 'Europe/Berlin'").update();
		status = new UptimeStatusService(berlin, json);
		todayInUtc = berlin.sql("SELECT (now() AT TIME ZONE 'UTC')::date").query(LocalDate.class).single();
		String unique = "berlin-" + UUID.randomUUID();
		long projectId = berlin.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param(unique)
			.param(unique)
			.query(Long.class)
			.single();
		monitorId = berlin.sql("""
				INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, next_check_at)
				VALUES (?, 'prod', 'http://localhost/health', 3600, now() + interval '1 hour') RETURNING id
				""").param(projectId).query(Long.class).single();
	}

	@AfterEach
	void closeBerlinTransaction() {
		berlinTransactionNeverCommitted.close();
	}

	@Test
	void failedChecksOnADayAreTheChecksOfThatUtcDay() {
		LocalDate day = todayInUtc.minusDays(1);
		Instant firstInstantOfDay = utcMidnight(day);
		Instant lastSecondOfDay = utcMidnight(day.plusDays(1)).minusSeconds(1);
		insertFailedCheck(firstInstantOfDay.minusSeconds(1));
		insertFailedCheck(firstInstantOfDay);
		insertFailedCheck(lastSecondOfDay);
		insertFailedCheck(lastSecondOfDay.plusSeconds(1));

		assertThat(status.failedChecks(monitorId, day, null, null).failedChecks()).extracting(FailedCheck::checkedAt)
			.containsExactly(lastSecondOfDay, firstInstantOfDay);
	}

	@Test
	void incidentsOnADayAreTheIncidentsOverlappingThatUtcDay() {
		LocalDate day = todayInUtc.minusDays(1);
		Instant firstInstantOfDay = utcMidnight(day);
		Instant firstInstantOfNextDay = utcMidnight(day.plusDays(1));
		insertIncident(firstInstantOfDay.minusSeconds(60), firstInstantOfDay.minusSeconds(1));
		long closedAsTheDayBegan = insertIncident(firstInstantOfDay.minusSeconds(60), firstInstantOfDay);
		long openedAsTheDayEnded = insertIncident(firstInstantOfNextDay.minusSeconds(1),
				firstInstantOfNextDay.plusSeconds(60));
		insertIncident(firstInstantOfNextDay, firstInstantOfNextDay.plusSeconds(60));

		assertThat(status.incidents(monitorId, day).incidents()).extracting(IncidentEntry::id)
			.containsExactly(openedAsTheDayEnded, closedAsTheDayBegan);
	}

	@Test
	void failedChecksReachBackToTheUtcMidnightOpeningTheWindow() {
		Instant windowStart = utcMidnight(todayInUtc.minusDays(UptimeStatusService.WINDOW_DAYS - 1));
		insertFailedCheck(windowStart.minusSeconds(1));
		insertFailedCheck(windowStart);

		assertThat(status.failedChecks(monitorId, null, null, null).failedChecks()).extracting(FailedCheck::checkedAt)
			.containsExactly(windowStart);
	}

	@Test
	void incidentsReachBackToTheUtcMidnightOpeningTheWindow() {
		Instant windowStart = utcMidnight(todayInUtc.minusDays(UptimeStatusService.WINDOW_DAYS - 1));
		insertIncident(windowStart.minusSeconds(60), windowStart.minusSeconds(1));
		long closedAsTheWindowOpened = insertIncident(windowStart.minusSeconds(60), windowStart);

		assertThat(status.incidents(monitorId, null).incidents()).extracting(IncidentEntry::id)
			.containsExactly(closedAsTheWindowOpened);
	}

	private static Instant utcMidnight(LocalDate day) {
		return day.atStartOfDay(ZoneOffset.UTC).toInstant();
	}

	private void insertFailedCheck(Instant at) {
		berlin.sql("""
				INSERT INTO uptime_check (monitor_id, checked_at, success, latency_ms, failure_kind)
				VALUES (?, ?, false, 10, 'timeout')
				""").param(monitorId).param(Timestamp.from(at)).update();
	}

	private long insertIncident(Instant openedAt, Instant closedAt) {
		return berlin.sql("INSERT INTO uptime_incident (monitor_id, opened_at, closed_at) VALUES (?, ?, ?) RETURNING id")
			.param(monitorId)
			.param(Timestamp.from(openedAt))
			.param(Timestamp.from(closedAt))
			.query(Long.class)
			.single();
	}
}
