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

	private record IssueUpsert(String fingerprint, long id, boolean inserted) {
	}

	private record EventKey(UUID id, Instant timestamp) {
	}

	private static final String ISSUE_UPSERT = """
			WITH incoming AS (
			    SELECT * FROM unnest(?::text[], ?::text[], ?::text[], ?::text[], ?::timestamptz[], ?::text[], ?::text[])
			        WITH ORDINALITY AS e(fingerprint, title, culprit, level, ts, environment, release, ord)
			), grouped AS (
			    SELECT DISTINCT ON (fingerprint) fingerprint, title, culprit, level,
			           min(ts) OVER occurrences AS first_seen, max(ts) OVER occurrences AS last_seen,
			           count(*) OVER occurrences AS n, min(ord) OVER occurrences AS first_ord
			    FROM incoming
			    WINDOW occurrences AS (PARTITION BY fingerprint)
			    ORDER BY fingerprint, ord DESC
			), issues AS (
			    INSERT INTO issue (project_id, fingerprint, title, culprit, level, status, first_seen, last_seen,
			                       last_received_at, event_count)
			    SELECT ?, fingerprint, title, culprit, level, 'unresolved', first_seen, last_seen, ?, n
			    FROM grouped ORDER BY first_ord
			    ON CONFLICT (project_id, fingerprint) DO UPDATE SET
			        first_seen = LEAST(issue.first_seen, EXCLUDED.first_seen),
			        last_seen = GREATEST(issue.last_seen, EXCLUDED.last_seen),
			        last_received_at = EXCLUDED.last_received_at,
			        title = EXCLUDED.title,
			        culprit = EXCLUDED.culprit,
			        level = EXCLUDED.level,
			        event_count = issue.event_count + EXCLUDED.event_count,
			        status = CASE WHEN issue.status = 'resolved' THEN 'unresolved' ELSE issue.status END
			    RETURNING id, project_id, fingerprint, (xmax = 0) AS inserted
			), environments AS (
			    INSERT INTO issue_env_stats (issue_id, environment, event_count, last_seen)
			    SELECT id, environment, count(*), max(ts)
			    FROM incoming JOIN issues USING (fingerprint)
			    GROUP BY id, environment
			    ON CONFLICT (issue_id, environment) DO UPDATE SET
			        event_count = issue_env_stats.event_count + EXCLUDED.event_count,
			        last_seen = GREATEST(issue_env_stats.last_seen, EXCLUDED.last_seen)
			), releases AS (
			    INSERT INTO issue_release_env_stats (issue_id, project_id, release, environment, event_count,
			                                         first_seen, last_seen)
			    SELECT id, project_id, release, environment, count(*), min(ts), max(ts)
			    FROM incoming JOIN issues USING (fingerprint)
			    WHERE release IS NOT NULL
			    GROUP BY id, project_id, release, environment
			    ON CONFLICT (issue_id, release, environment) DO UPDATE SET
			        event_count = issue_release_env_stats.event_count + EXCLUDED.event_count,
			        first_seen = LEAST(issue_release_env_stats.first_seen, EXCLUDED.first_seen),
			        last_seen = GREATEST(issue_release_env_stats.last_seen, EXCLUDED.last_seen)
			)
			SELECT fingerprint, id, inserted FROM issues
			""";

	private static final String EVENT_INSERT = """
			INSERT INTO event (id, project_id, issue_id, environment, release, "timestamp", trace_id, level,
			                   message, exception_type, user_ident, data, raw, symbolication_status)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?)
			ON CONFLICT DO NOTHING
			""";

	private static final String USER_MEMBERSHIP_INSERT = """
			WITH member AS (
			    INSERT INTO issue_user_stats (issue_id, user_ident_hash)
			    SELECT issue_id, md5(user_ident)::uuid FROM unnest(?::bigint[], ?::text[]) AS u (issue_id, user_ident)
			    ON CONFLICT DO NOTHING
			    RETURNING issue_id
			)
			UPDATE issue SET users_affected = users_affected + added.n
			FROM (SELECT issue_id, count(*) AS n FROM member GROUP BY issue_id) added
			WHERE issue.id = added.issue_id
			""";

	private static final String STORED_EVENTS = """
			SELECT e.id, e."timestamp"
			FROM event e
			JOIN unnest(string_to_array(?, ',')::uuid[], string_to_array(?, ',')::timestamptz[]) AS probe (id, ts)
			  ON e.id = probe.id AND e."timestamp" = probe.ts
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
		Map<String, Long> issueIds = upsertIssues(batch, newIssues);
		List<Long> userIssues = new ArrayList<>(batch.size());
		List<String> userIdents = new ArrayList<>(batch.size());
		List<Object[]> eventRows = batch.stream().map(event -> {
			long issueId = issueIds.get(event.fingerprint());
			if (event.userIdent() != null) {
				userIssues.add(issueId);
				userIdents.add(event.userIdent());
			}
			return new Object[] { event.id(), event.projectId(), issueId, event.environment(), event.release(),
					Timestamp.from(event.timestamp()), event.traceId(), event.level(), event.message(),
					event.exceptionType(), event.userIdent(), json(event), event.rawGzip(),
					event.symbolicationStatus() };
		}).toList();

		if (!userIssues.isEmpty()) {
			jdbc.update(con -> {
				PreparedStatement statement = con.prepareStatement(USER_MEMBERSHIP_INSERT);
				statement.setArray(1, con.createArrayOf("bigint", userIssues.toArray()));
				statement.setArray(2, con.createArrayOf("text", userIdents.toArray()));
				return statement;
			});
		}
		jdbc.batchUpdate(EVENT_INSERT, eventRows);
	}

	private Map<String, Long> upsertIssues(List<ProcessedEvent> batch, List<NotificationOccurrence> newIssues) {
		List<IssueUpsert> results = jdbc.query(ISSUE_UPSERT,
				(rs, i) -> new IssueUpsert(rs.getString("fingerprint"), rs.getLong("id"), rs.getBoolean("inserted")),
				batch.stream().map(ProcessedEvent::fingerprint).toArray(String[]::new),
				batch.stream().map(ProcessedEvent::title).toArray(String[]::new),
				batch.stream().map(ProcessedEvent::culprit).toArray(String[]::new),
				batch.stream().map(ProcessedEvent::level).toArray(String[]::new),
				batch.stream().map(event -> event.timestamp().toString()).toArray(String[]::new),
				batch.stream().map(ProcessedEvent::environment).toArray(String[]::new),
				batch.stream().map(event -> Releases.isNamed(event.release()) ? event.release() : null).toArray(String[]::new),
				batch.getFirst().projectId(), Timestamp.from(Instant.now()));
		Map<String, Long> ids = new LinkedHashMap<>();
		Set<String> inserted = new HashSet<>();
		for (IssueUpsert result : results) {
			ids.put(result.fingerprint(), result.id());
			if (result.inserted()) {
				inserted.add(result.fingerprint());
			}
		}
		for (ProcessedEvent event : batch) {
			if (inserted.remove(event.fingerprint())) {
				newIssues.add(new NotificationOccurrence.NewIssue(event.projectId(), ids.get(event.fingerprint()),
						event.title(), event.culprit(), event.environment(), event.timestamp()));
			}
		}
		return ids;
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
