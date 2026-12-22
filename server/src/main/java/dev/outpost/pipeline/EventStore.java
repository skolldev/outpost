package dev.outpost.pipeline;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import dev.outpost.db.PartitionManager;
import dev.outpost.ingest.IngestMetrics;
import dev.outpost.notifications.NotificationOccurrence;
import dev.outpost.notifications.NotificationPublisher;
import java.sql.PreparedStatement;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class EventStore {

	private static final Logger log = LoggerFactory.getLogger(EventStore.class);

	public record ExpiredEvents(int events, int issues, boolean projectBusy) {
	}

	private record EventKey(UUID id, Instant timestamp) {
	}

	private static final String EVENT_INSERT = """
			INSERT INTO event (id, project_id, issue_id, environment, release, "timestamp", trace_id, level,
			                   message, exception_type, user_ident, data, raw, symbolication_status)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?)
			ON CONFLICT DO NOTHING
			""";

	private static final String STORED_EVENTS = """
			SELECT e.id, e."timestamp"
			FROM event e
			JOIN unnest(string_to_array(?, ',')::uuid[], string_to_array(?, ',')::timestamptz[]) AS probe (id, ts)
			  ON e.id = probe.id AND e."timestamp" = probe.ts
			""";

	private static final String CREATE_EXPIRED_EVENTS = """
			CREATE TEMPORARY TABLE retention_expired_event (
			    id uuid NOT NULL,
			    "timestamp" timestamptz NOT NULL,
			    issue_id bigint NOT NULL,
			    PRIMARY KEY (id, "timestamp")
			) ON COMMIT DROP
			""";

	private static final String SELECT_EXPIRED_EVENTS = """
			INSERT INTO retention_expired_event (id, "timestamp", issue_id)
			SELECT id, "timestamp", issue_id FROM event
			WHERE project_id = ? AND "timestamp" < ?
			ORDER BY "timestamp", id
			LIMIT ?
			""";

	private static final String DELETE_EXPIRED_EVENTS = """
			DELETE FROM event e USING retention_expired_event expired
			WHERE e.id = expired.id AND e."timestamp" = expired."timestamp"
			""";

	private static final String REMOVE_EVENTS_FROM_PARTITION = """
			DELETE FROM %1$s WHERE ctid = ANY (ARRAY(
			    SELECT ctid FROM %1$s WHERE project_id = ? ORDER BY "timestamp" LIMIT ?
			))
			""";

	private static final int PROBES_WORTH_REPLANNING = 50;

	private static final String DROPPING_FINGERPRINTS = """
			SELECT fingerprint FROM issue
			WHERE project_id = ? AND drops_new_events AND fingerprint = ANY (?::text[])
			""";

	private static final String COUNT_DROPPED = """
			UPDATE issue SET
			    dropped_event_count = issue.dropped_event_count + dropped.n,
			    last_dropped_at = GREATEST(issue.last_dropped_at, dropped.latest)
			FROM (
			    SELECT fingerprint, count(*) AS n, max(ts) AS latest
			    FROM unnest(?::text[], ?::timestamptz[]) AS d (fingerprint, ts)
			    GROUP BY fingerprint
			) dropped
			WHERE issue.project_id = ? AND issue.fingerprint = dropped.fingerprint
			""";

	private final JdbcTemplate jdbc;
	private final TransactionTemplate transaction;
	private final PartitionManager partitions;
	private final ObjectMapper mapper;
	private final EventIssueLock eventIssueLock;
	private final NotificationPublisher notifications;
	private final IngestMetrics metrics;
	private final TelemetryOrigins origins;
	private final IssueAggregates issues;

	public EventStore(JdbcTemplate jdbc, PlatformTransactionManager transactionManager, PartitionManager partitions,
			ObjectMapper mapper, EventIssueLock eventIssueLock, NotificationPublisher notifications,
			IngestMetrics metrics, TelemetryOrigins origins) {
		this.jdbc = jdbc;
		this.transaction = new TransactionTemplate(transactionManager);
		this.partitions = partitions;
		this.mapper = mapper;
		this.eventIssueLock = eventIssueLock;
		this.notifications = notifications;
		this.metrics = metrics;
		this.origins = origins;
		this.issues = new IssueAggregates(jdbc);
	}

	public void store(List<ProcessedEvent> batch) {
		if (batch.isEmpty()) {
			return;
		}
		partitions.ensurePartitions(PartitionManager.EVENT, batch.stream().map(ProcessedEvent::timestamp).toList());
		Map<Long, List<ProcessedEvent>> byProject = batch.stream()
			.collect(Collectors.groupingBy(ProcessedEvent::projectId, LinkedHashMap::new, Collectors.toList()));
		byProject.values().forEach(this::storeProject);
	}

	public ExpiredEvents expireEvents(long projectId, Instant cutoff, int atMost) {
		return Objects.requireNonNull(transaction.execute(status -> {
			if (!eventIssueLock.tryAcquire(projectId)) {
				return new ExpiredEvents(0, 0, true);
			}
			jdbc.update(CREATE_EXPIRED_EVENTS);
			jdbc.update(SELECT_EXPIRED_EVENTS, projectId, Timestamp.from(cutoff), atMost);
			int events = jdbc.update(DELETE_EXPIRED_EVENTS);
			return new ExpiredEvents(events, issues.rebuildAfterExpiry(projectId), false);
		}));
	}

	int removeEvents(long projectId, int atMost) {
		return Objects.requireNonNull(transaction.execute(status -> {
			eventIssueLock.acquire(projectId);
			int removed = 0;
			for (String partition : partitions.partitionsOf(PartitionManager.EVENT)) {
				if (removed == atMost) {
					break;
				}
				removed += jdbc.update(REMOVE_EVENTS_FROM_PARTITION.formatted(partition), projectId, atMost - removed);
			}
			return removed;
		}));
	}

	private void storeProject(List<ProcessedEvent> batch) {
		PoisonIsolation.run(IngestMetrics.Signal.ERROR, batch, ProcessedEvent::projectId, events -> {
			List<NotificationOccurrence> newIssues = new ArrayList<>();
			transaction.executeWithoutResult(status -> storeAll(events, newIssues));
			reportNewIssues(events.getFirst().projectId(), newIssues);
			for (NotificationOccurrence occurrence : newIssues) {
				try {
					notifications.publish(occurrence);
				}
				catch (RuntimeException e) {
					log.warn("failed to publish the notification of a new Issue in project {}: {}",
							events.getFirst().projectId(), PayloadSafeFailure.describe(e));
				}
			}
		}, (event, failure) -> metrics.dropped(IngestMetrics.DropStage.STORE));
	}

	private static void reportNewIssues(long projectId, List<NotificationOccurrence> newIssues) {
		if (!newIssues.isEmpty() && log.isDebugEnabled()) {
			log.debug("created {} Issues in project {}: {}", newIssues.size(), projectId,
					newIssues.stream()
						.map(occurrence -> occurrence instanceof NotificationOccurrence.NewIssue issue ? issue.issueId() : null)
						.toList());
		}
	}

	private void storeAll(List<ProcessedEvent> unfiltered, List<NotificationOccurrence> newIssues) {
		eventIssueLock.acquire(unfiltered.getFirst().projectId());
		List<ProcessedEvent> batch = withoutDropped(firstDeliveries(unfiltered));
		if (batch.isEmpty()) {
			return;
		}
		origins.ensure(batch);
		Map<String, Long> issueIds = issues.add(batch, newIssues);
		List<Object[]> eventRows = batch.stream()
			.map(event -> new Object[] { event.id(), event.projectId(), issueIds.get(event.fingerprint()),
					event.environment(), event.release(), Timestamp.from(event.timestamp()), event.traceId(),
					event.level(), event.message(), event.exceptionType(), event.userIdent(), json(event),
					event.rawGzip(), event.symbolicationStatus() })
			.toList();
		jdbc.batchUpdate(EVENT_INSERT, eventRows);
	}

	private List<ProcessedEvent> withoutDropped(List<ProcessedEvent> batch) {
		if (batch.isEmpty()) {
			return batch;
		}
		long projectId = batch.getFirst().projectId();
		Set<String> dropping = new HashSet<>(jdbc.query(con -> {
			PreparedStatement statement = con.prepareStatement(DROPPING_FINGERPRINTS);
			statement.setLong(1, projectId);
			statement.setArray(2,
					con.createArrayOf("text", batch.stream().map(ProcessedEvent::fingerprint).distinct().toArray()));
			return statement;
		}, (rs, i) -> rs.getString("fingerprint")));
		if (dropping.isEmpty()) {
			return batch;
		}
		List<ProcessedEvent> kept = new ArrayList<>(batch.size());
		List<String> droppedFingerprints = new ArrayList<>();
		List<String> droppedTimestamps = new ArrayList<>();
		for (ProcessedEvent event : batch) {
			if (dropping.contains(event.fingerprint())) {
				droppedFingerprints.add(event.fingerprint());
				droppedTimestamps.add(event.timestamp().toString());
			}
			else {
				kept.add(event);
			}
		}
		jdbc.update(con -> {
			PreparedStatement statement = con.prepareStatement(COUNT_DROPPED);
			statement.setArray(1, con.createArrayOf("text", droppedFingerprints.toArray()));
			statement.setArray(2, con.createArrayOf("text", droppedTimestamps.toArray()));
			statement.setLong(3, projectId);
			return statement;
		});
		log.debug("dropped {} of {} Events of muted Issues in project {}", droppedFingerprints.size(), batch.size(),
				projectId);
		return kept;
	}

	private List<ProcessedEvent> firstDeliveries(List<ProcessedEvent> batch) {
		Set<EventKey> seen = storedKeys(batch);
		List<ProcessedEvent> fresh = new ArrayList<>(batch.size());
		for (ProcessedEvent event : batch) {
			if (seen.add(new EventKey(event.id(), event.timestamp()))) {
				fresh.add(event);
			}
		}
		metrics.duplicates(batch.size() - fresh.size());
		return fresh;
	}

	private Set<EventKey> storedKeys(List<ProcessedEvent> batch) {
		String ids = batch.stream().map(event -> event.id().toString()).collect(Collectors.joining(","));
		String timestamps = batch.stream().map(event -> event.timestamp().toString()).collect(Collectors.joining(","));
		boolean replan = batch.size() >= PROBES_WORTH_REPLANNING;
		if (replan) {
			jdbc.execute("SET LOCAL plan_cache_mode = force_custom_plan");
		}
		Set<EventKey> stored = new HashSet<>(jdbc.query(STORED_EVENTS,
				(rs, i) -> new EventKey(rs.getObject("id", UUID.class), rs.getTimestamp("timestamp").toInstant()), ids,
				timestamps));
		if (replan) {
			jdbc.execute("SET LOCAL plan_cache_mode = DEFAULT");
		}
		return stored;
	}

	private String json(ProcessedEvent event) {
		try {
			return mapper.writeValueAsString(event.data());
		}
		catch (JacksonException e) {
			throw new IllegalStateException("event data not serializable", e);
		}
	}
}
