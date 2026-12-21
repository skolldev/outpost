package dev.outpost.health;

import dev.outpost.ingest.IngestMetrics;
import dev.outpost.ingest.IngestQueue;
import dev.outpost.ingest.IngestWatchdog;
import dev.outpost.logging.LogThrottle;
import dev.outpost.retention.DataRetentionScheduler;
import dev.outpost.retention.DataRetentionSettings;
import dev.outpost.retention.RetentionRun;
import dev.outpost.retention.RetentionRuns;
import dev.outpost.uptime.UptimeScheduler;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.info.BuildProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@PreAuthorize("hasRole('ADMIN')")
public class SystemHealthController {

	public record SystemHealth(Instant generatedAt, Instant startedAt, String outpostVersion, Window window,
			Ingest ingest, SdkDiscards sdkDiscards, Database database, Storage storage, Retention retention,
			Uptime uptime) {
	}

	public record Reason(String code, HealthStatus status) {

		static List<Reason> of(List<HealthReason> reasons) {
			return reasons.stream().map(reason -> new Reason(reason.code(), reason.status())).toList();
		}
	}

	public record Window(Instant from, long minutes, boolean sinceStart) {
	}

	public record Ingest(HealthStatus status, List<Reason> reasons, int queueDepth, int queueCapacity,
			int aliveWorkers, int workerCount, Long stalledSeconds, Rejected rejected, Dropped dropped,
			long spoolWriteFailures, long spoolReapedFiles, long spoolReapedBytes, Map<String, Long> queueWaitP95Millis) {
	}

	public record Rejected(long queueFull, long oversize, long malformed, long forbidden) {
	}

	public record Dropped(long pipeline, long store) {
	}

	public record SdkDiscards(long total, List<ReasonCount> byReason, List<ProjectCount> topProjects) {
	}

	public record ReasonCount(String reason, long count) {
	}

	public record ProjectCount(long projectId, String projectName, String projectSlug, long count) {
	}

	public record Database(HealthStatus status, List<Reason> reasons, boolean reachable) {
	}

	public record Storage(HealthStatus status, Instant measuredAt, Long databaseBytes, Long errorBytes, Long logBytes,
			Long transactionBytes, Long spanBytes, List<Week> weeks, LocalDate oldestWeek) {
	}

	public record Week(LocalDate weekStart, long bytes) {
	}

	public record Retention(HealthStatus status, List<Reason> reasons, Boolean enabled, Integer retentionDays,
			Instant nextRunAt, LastRun lastRun) {
	}

	public record LastRun(Instant finishedAt, long durationMillis, boolean failed, boolean telemetryExpired,
			long events, long issues, long droppedPartitions, long logs, long transactions, long spans,
			long uptimeChecks, long uptimeIncidents, long notifications, int deferredProjects, int timedOutSteps) {

		static LastRun of(RetentionRun run) {
			return run == null ? null
					: new LastRun(run.finishedAt(), run.durationMillis(), run.failed(), run.telemetryExpired(),
							run.events(), run.issues(), run.droppedPartitions(), run.logs(), run.transactions(),
							run.spans(), run.uptimeChecks(), run.uptimeIncidents(), run.notifications(),
							run.deferredProjects(), run.timedOutSteps());
		}
	}

	public record Uptime(HealthStatus status, List<Reason> reasons, boolean enabled, Long overdueMonitors,
			long failedTicks) {
	}

	private record ProjectLabel(String name, String slug) {
	}

	private static final Logger log = LoggerFactory.getLogger(SystemHealthController.class);
	private final LogThrottle failures = new LogThrottle(Duration.ofMinutes(10));
	static final int TOP_PROJECTS = 5;
	private static final int TIMEOUT_SECONDS = 5;

	private final JdbcClient jdbc;
	private final TransactionTemplate quickRead;
	private final BuildProperties build;
	private final HealthSampler sampler;
	private final IngestMetrics metrics;
	private final IngestQueue queue;
	private final IngestWatchdog watchdog;
	private final DatabaseProbe databaseProbe;
	private final StorageProbe storage;
	private final DataRetentionSettings retentionSettings;
	private final RetentionRuns retentionRuns;
	private final UptimeScheduler uptime;

	public SystemHealthController(JdbcClient jdbc, PlatformTransactionManager transactionManager, BuildProperties build,
			HealthSampler sampler, IngestMetrics metrics, IngestQueue queue, IngestWatchdog watchdog,
			DatabaseProbe databaseProbe, StorageProbe storage, DataRetentionSettings retentionSettings,
			RetentionRuns retentionRuns, UptimeScheduler uptime) {
		this.jdbc = jdbc;
		this.quickRead = new TransactionTemplate(transactionManager);
		this.quickRead.setReadOnly(true);
		this.quickRead.setTimeout(TIMEOUT_SECONDS);
		this.build = build;
		this.sampler = sampler;
		this.metrics = metrics;
		this.queue = queue;
		this.watchdog = watchdog;
		this.databaseProbe = databaseProbe;
		this.storage = storage;
		this.retentionSettings = retentionSettings;
		this.retentionRuns = retentionRuns;
		this.uptime = uptime;
	}

	@GetMapping("/api/internal/system-health")
	public SystemHealth systemHealth() {
		Instant now = Instant.now();
		CounterWindow.Windowed<HealthTotals> recent = sampler.recent(now);
		HealthTotals counts = recent.counts();
		boolean reachable = databaseProbe.reachable();
		return new SystemHealth(now, sampler.startedAt(), build.getVersion(),
				new Window(recent.from(), Duration.between(recent.from(), now).toMinutes(), recent.sinceStart()),
				ingest(counts), sdkDiscards(counts, reachable), database(reachable),
				storage(now, reachable), retention(now, reachable), uptime(counts, reachable));
	}

	private static Database database(boolean reachable) {
		List<HealthReason> reasons = HealthRules.database(reachable);
		return new Database(HealthReason.worst(reasons), Reason.of(reasons), reachable);
	}

	private Ingest ingest(HealthTotals counts) {
		IngestWatchdog.Status workers = watchdog.status();
		Map<IngestMetrics.Outcome, Long> requests = counts.ingest().requests();
		Map<IngestMetrics.DropStage, Long> drops = counts.ingest().dropped();
		Rejected rejected = new Rejected(requests.get(IngestMetrics.Outcome.REJECTED),
				requests.get(IngestMetrics.Outcome.OVERSIZE), requests.get(IngestMetrics.Outcome.MALFORMED),
				requests.get(IngestMetrics.Outcome.FORBIDDEN));
		Dropped dropped = new Dropped(drops.get(IngestMetrics.DropStage.PIPELINE),
				drops.get(IngestMetrics.DropStage.STORE));
		int depth = queue.size();
		List<HealthReason> reasons = HealthRules.ingest(new HealthRules.IngestFacts(workers.stalled(),
				workers.aliveWorkers(), workers.workerCount(), dropped.pipeline(), dropped.store(),
				counts.ingest().spoolWriteFailures(), depth, queue.capacity(), rejected.queueFull()));
		Map<String, Long> p95 = new LinkedHashMap<>();
		metrics.recentQueueWaitP95().forEach((signal, wait) -> p95.put(signal.tag(), wait.toMillis()));
		return new Ingest(HealthReason.worst(reasons), Reason.of(reasons), depth, queue.capacity(),
				workers.aliveWorkers(), workers.workerCount(), workers.stalledSeconds(), rejected, dropped,
				counts.ingest().spoolWriteFailures(),
				counts.ingest().spoolReapedFiles(), counts.ingest().spoolReapedBytes(), p95);
	}

	private SdkDiscards sdkDiscards(HealthTotals counts, boolean reachable) {
		Map<String, Long> byReason = new HashMap<>();
		Map<Long, Long> byProject = new HashMap<>();
		counts.sdkDiscards().forEach((key, count) -> {
			int separator = key.indexOf(':');
			byProject.merge(Long.parseLong(key.substring(0, separator)), count, Long::sum);
			byReason.merge(key.substring(separator + 1), count, Long::sum);
		});
		Map<Long, ProjectLabel> labels = reachable && !byProject.isEmpty() ? projectLabels() : Map.of();
		List<ReasonCount> reasons = byReason.entrySet()
			.stream()
			.map(entry -> new ReasonCount(entry.getKey(), entry.getValue()))
			.sorted(Comparator.comparingLong(ReasonCount::count).reversed().thenComparing(ReasonCount::reason))
			.toList();
		List<ProjectCount> projects = byProject.entrySet()
			.stream()
			.map(entry -> {
				ProjectLabel label = labels.get(entry.getKey());
				return new ProjectCount(entry.getKey(), label == null ? null : label.name(),
						label == null ? null : label.slug(), entry.getValue());
			})
			.sorted(Comparator.comparingLong(ProjectCount::count).reversed().thenComparingLong(ProjectCount::projectId))
			.limit(TOP_PROJECTS)
			.toList();
		return new SdkDiscards(reasons.stream().mapToLong(ReasonCount::count).sum(), reasons, projects);
	}

	private Map<Long, ProjectLabel> projectLabels() {
		try {
			Map<Long, ProjectLabel> labels = new HashMap<>();
			quickRead.executeWithoutResult(status -> jdbc.sql("SELECT id, name, slug FROM project")
				.query(rs -> {
					labels.put(rs.getLong("id"), new ProjectLabel(rs.getString("name"), rs.getString("slug")));
				}));
			return labels;
		}
		catch (RuntimeException e) {
			warn("project names", e);
			return Map.of();
		}
	}

	private Storage storage(Instant now, boolean reachable) {
		StorageProbe.Storage measured = reachable ? storage.storage(now) : null;
		if (measured == null) {
			return new Storage(HealthStatus.UNAVAILABLE, null, null, null, null, null, null, null, null);
		}
		return new Storage(HealthStatus.OK, measured.measuredAt(), measured.databaseBytes(), measured.errorBytes(),
				measured.logBytes(), measured.transactionBytes(), measured.spanBytes(),
				measured.weeks().stream().map(week -> new Week(week.weekStart(), week.bytes())).toList(),
				measured.oldestWeek());
	}

	private Retention retention(Instant now, boolean reachable) {
		Instant nextRun = DataRetentionScheduler.nextRunAfter(now);
		if (reachable) {
			try {
				DataRetentionSettings.Policy policy = retentionSettings.get();
				RetentionRun lastRun = retentionRuns.last().orElse(null);
				List<HealthReason> reasons = HealthRules.retention(policy.enabled(), lastRun, now,
						sampler.startedAt());
				return new Retention(HealthReason.worst(reasons), Reason.of(reasons), policy.enabled(),
						policy.retentionDays(), nextRun, LastRun.of(lastRun));
			}
			catch (RuntimeException e) {
				warn("the data retention state", e);
			}
		}
		return new Retention(HealthStatus.UNAVAILABLE, List.of(), null, null, nextRun, null);
	}

	private Uptime uptime(HealthTotals counts, boolean reachable) {
		long failedTicks = counts.uptimeFailedTicks();
		if (!uptime.enabled()) {
			return new Uptime(HealthStatus.OK, List.of(), false, null, failedTicks);
		}
		Long overdue = reachable ? overdueMonitors() : null;
		if (overdue == null) {
			return new Uptime(HealthStatus.UNAVAILABLE, List.of(), true, null, failedTicks);
		}
		List<HealthReason> reasons = HealthRules.uptime(overdue, failedTicks);
		return new Uptime(HealthReason.worst(reasons), Reason.of(reasons), true, overdue, failedTicks);
	}

	private Long overdueMonitors() {
		try {
			return quickRead.execute(status -> jdbc.sql("""
					SELECT count(*) FROM uptime_monitor
					WHERE next_check_at < now() - make_interval(secs => 2 * interval_seconds)
					""").query(Long.class).single());
		}
		catch (RuntimeException e) {
			warn("overdue uptime monitors", e);
			return null;
		}
	}

	private void warn(String what, RuntimeException e) {
		failures.suppressedSinceLastLine(what)
			.ifPresent(suppressed -> log.warn("the system health page could not read {} ({} similar lines suppressed)",
					what, suppressed, e));
	}
}
