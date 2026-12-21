package dev.outpost.health;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.outpost.ingest.IngestMetrics;
import dev.outpost.ingest.IngestQueue;
import dev.outpost.ingest.IngestWatchdog;
import dev.outpost.retention.DataRetentionSettings;
import dev.outpost.retention.RetentionRun;
import dev.outpost.retention.RetentionRuns;
import dev.outpost.uptime.UptimeScheduler;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.Properties;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.info.BuildProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;

class SystemHealthControllerTest {

	private static final IngestMetrics.Totals QUIET = totals(0, 0);

	private final JdbcClient jdbc = mock(JdbcClient.class);
	private final HealthSampler sampler = mock(HealthSampler.class);
	private final IngestMetrics metrics = mock(IngestMetrics.class);
	private final IngestQueue queue = mock(IngestQueue.class);
	private final IngestWatchdog watchdog = mock(IngestWatchdog.class);
	private final DatabaseProbe databaseProbe = mock(DatabaseProbe.class);
	private final StorageProbe storage = mock(StorageProbe.class);
	private final DataRetentionSettings retentionSettings = mock(DataRetentionSettings.class);
	private final RetentionRuns retentionRuns = mock(RetentionRuns.class);
	private final UptimeScheduler uptime = mock(UptimeScheduler.class);

	@BeforeEach
	void aQuietInstallation() {
		when(sampler.startedAt()).thenReturn(Instant.parse("2026-12-20T00:00:00Z"));
		recentCounts(QUIET);
		when(metrics.recentQueueWaitP95()).thenReturn(Map.of());
		when(queue.capacity()).thenReturn(1000);
		when(watchdog.status()).thenReturn(new IngestWatchdog.Status(false, null, 2, 2));
		when(retentionSettings.get()).thenReturn(new DataRetentionSettings.Policy(true, 30));
		when(retentionRuns.last()).thenReturn(Optional.empty());
		when(uptime.enabled()).thenReturn(true);
	}

	@Test
	void anUnreachableDatabaseLeavesEverySectionThatNeedsItUnavailable() {
		SystemHealthController.SystemHealth health = controller().systemHealth();

		assertThat(health.database().reachable()).isFalse();
		assertThat(health.database().status()).isEqualTo(HealthStatus.PROBLEM);
		assertThat(health.database().reasons())
			.containsExactly(new SystemHealthController.Reason("database_unreachable", HealthStatus.PROBLEM));
		assertThat(health.storage().status()).isEqualTo(HealthStatus.UNAVAILABLE);
		assertThat(health.storage().databaseBytes()).isNull();
		assertThat(health.retention().status()).isEqualTo(HealthStatus.UNAVAILABLE);
		assertThat(health.retention().nextRunAt()).isAfter(health.generatedAt());
		assertThat(health.uptime().status()).isEqualTo(HealthStatus.UNAVAILABLE);
		assertThat(health.uptime().overdueMonitors()).isNull();
		verify(storage, never()).storage(any());
	}

	@Test
	void unreadableRetentionSettingsLeaveRetentionUnavailable() {
		databaseAnswers();
		when(retentionSettings.get()).thenThrow(new IllegalStateException("setting table locked"));

		SystemHealthController.Retention retention = controller().systemHealth().retention();

		assertThat(retention.status()).isEqualTo(HealthStatus.UNAVAILABLE);
		assertThat(retention.enabled()).isNull();
		assertThat(retention.nextRunAt()).isNotNull();
	}

	@Test
	void aFailedStorageMeasurementLeavesOnlyStorageUnavailable() {
		databaseAnswers();

		SystemHealthController.SystemHealth health = controller().systemHealth();

		assertThat(health.database().status()).isEqualTo(HealthStatus.OK);
		assertThat(health.storage().status()).isEqualTo(HealthStatus.UNAVAILABLE);
	}

	@Test
	void anUnanswerableOverdueQueryLeavesTheUptimeCheckerUnavailable() {
		databaseAnswers();

		SystemHealthController.Uptime section = controller().systemHealth().uptime();

		assertThat(section.status()).isEqualTo(HealthStatus.UNAVAILABLE);
		assertThat(section.enabled()).isTrue();
		assertThat(section.overdueMonitors()).isNull();
	}

	@Test
	void uptimeCheckingTurnedOffIsOkWithoutAskingTheDatabase() {
		databaseAnswers();
		when(uptime.enabled()).thenReturn(false);

		SystemHealthController.Uptime section = controller().systemHealth().uptime();

		assertThat(section.status()).isEqualTo(HealthStatus.OK);
		assertThat(section.enabled()).isFalse();
		assertThat(section.overdueMonitors()).isNull();
	}

	@Test
	void telemetryDroppedWhileStoringIsAProblem() {
		databaseAnswers();
		recentCounts(totals(0, 3));

		SystemHealthController.Ingest ingest = controller().systemHealth().ingest();

		assertThat(ingest.dropped()).isEqualTo(new SystemHealthController.Dropped(0, 3));
		assertThat(ingest.status()).isEqualTo(HealthStatus.PROBLEM);
		assertThat(ingest.reasons())
			.containsExactly(new SystemHealthController.Reason("dropped_storing", HealthStatus.PROBLEM));
	}

	@Test
	void telemetryDroppedWhileProcessingIsAProblem() {
		databaseAnswers();
		recentCounts(totals(2, 0));

		SystemHealthController.Ingest ingest = controller().systemHealth().ingest();

		assertThat(ingest.status()).isEqualTo(HealthStatus.PROBLEM);
		assertThat(ingest.reasons())
			.containsExactly(new SystemHealthController.Reason("dropped_processing", HealthStatus.PROBLEM));
	}

	@Test
	void aDeadWorkerNeedsAttentionAndIsNamedAsTheReason() {
		databaseAnswers();
		when(watchdog.status()).thenReturn(new IngestWatchdog.Status(false, null, 1, 2));

		SystemHealthController.Ingest ingest = controller().systemHealth().ingest();

		assertThat(ingest.status()).isEqualTo(HealthStatus.ATTENTION);
		assertThat(ingest.reasons())
			.containsExactly(new SystemHealthController.Reason("worker_died", HealthStatus.ATTENTION));
	}

	@Test
	void aFailedRetentionRunIsNamedAsTheReason() {
		databaseAnswers();
		when(retentionRuns.last()).thenReturn(Optional
			.of(new RetentionRun(Instant.now(), 1200, true, true, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)));

		SystemHealthController.Retention retention = controller().systemHealth().retention();

		assertThat(retention.status()).isEqualTo(HealthStatus.PROBLEM);
		assertThat(retention.reasons())
			.containsExactly(new SystemHealthController.Reason("retention_failed", HealthStatus.PROBLEM));
	}

	private void recentCounts(IngestMetrics.Totals ingest) {
		when(sampler.recent(any())).thenAnswer(invocation -> new CounterWindow.Windowed<>(
				new HealthTotals(ingest, 0, Map.of()), Instant.parse("2026-12-20T00:00:00Z"), true));
	}

	private void databaseAnswers() {
		when(databaseProbe.reachable()).thenReturn(true);
	}

	private static IngestMetrics.Totals totals(long droppedWhileProcessing, long droppedWhileStoring) {
		return new IngestMetrics.Totals(
				Map.of(IngestMetrics.Outcome.REJECTED, 0L, IngestMetrics.Outcome.OVERSIZE, 0L,
						IngestMetrics.Outcome.MALFORMED, 0L, IngestMetrics.Outcome.FORBIDDEN, 0L),
				Map.of(IngestMetrics.DropStage.PIPELINE, droppedWhileProcessing, IngestMetrics.DropStage.STORE,
						droppedWhileStoring),
				0, 0, 0);
	}

	private SystemHealthController controller() {
		Properties build = new Properties();
		build.setProperty("version", "1.8.0");
		return new SystemHealthController(jdbc, mock(PlatformTransactionManager.class), new BuildProperties(build),
				sampler, metrics, queue, watchdog, databaseProbe, storage, retentionSettings, retentionRuns, uptime);
	}
}
