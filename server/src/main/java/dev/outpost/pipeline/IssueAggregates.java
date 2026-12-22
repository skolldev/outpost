package dev.outpost.pipeline;

import dev.outpost.notifications.NotificationOccurrence;
import java.sql.PreparedStatement;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.jdbc.core.JdbcTemplate;

final class IssueAggregates {

	private record IssueUpsert(String fingerprint, long id, boolean inserted) {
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

	private static final String CREATE_AFFECTED_ISSUES = """
			CREATE TEMPORARY TABLE retention_affected_issue (
			    issue_id bigint PRIMARY KEY
			) ON COMMIT DROP
			""";

	private static final String SELECT_AFFECTED_ISSUES = """
			INSERT INTO retention_affected_issue (issue_id)
			SELECT DISTINCT issue_id FROM retention_expired_event
			""";

	private static final String DELETE_ISSUES_WITHOUT_EVENTS = """
			DELETE FROM issue i
			WHERE i.project_id = ?
			  AND i.status <> 'muted'
			  AND NOT EXISTS (SELECT 1 FROM event e WHERE e.issue_id = i.id)
			""";

	private static final String ZERO_ISSUES_WITHOUT_EVENTS = """
			UPDATE issue i SET event_count = 0, users_affected = 0
			FROM retention_affected_issue affected
			WHERE i.id = affected.issue_id
			  AND NOT EXISTS (SELECT 1 FROM event e WHERE e.issue_id = i.id)
			""";

	private static final List<String> REBUILD_FROM_REMAINING_EVENTS = List.of("""
			UPDATE issue i SET
			    event_count = aggregate.event_count,
			    first_seen = aggregate.first_seen,
			    last_seen = aggregate.last_seen,
			    users_affected = aggregate.users_affected
			FROM (
			    SELECT e.issue_id,
			           count(*) AS event_count,
			           count(DISTINCT md5(e.user_ident)::uuid) AS users_affected,
			           min(e."timestamp") AS first_seen,
			           max(e."timestamp") AS last_seen
			    FROM event e
			    JOIN retention_affected_issue affected ON affected.issue_id = e.issue_id
			    GROUP BY e.issue_id
			) aggregate
			WHERE i.id = aggregate.issue_id
			""", """
			DELETE FROM issue_env_stats stats
			USING retention_affected_issue affected
			WHERE stats.issue_id = affected.issue_id
			""", """
			INSERT INTO issue_env_stats (issue_id, environment, event_count, last_seen)
			SELECT e.issue_id, e.environment, count(*), max(e."timestamp")
			FROM event e
			JOIN retention_affected_issue affected ON affected.issue_id = e.issue_id
			JOIN issue i ON i.id = e.issue_id
			GROUP BY e.issue_id, e.environment
			""", """
			DELETE FROM issue_user_stats stats
			USING retention_affected_issue affected
			WHERE stats.issue_id = affected.issue_id
			""", """
			INSERT INTO issue_user_stats (issue_id, user_ident_hash)
			SELECT DISTINCT e.issue_id, md5(e.user_ident)::uuid
			FROM event e
			JOIN retention_affected_issue affected ON affected.issue_id = e.issue_id
			JOIN issue i ON i.id = e.issue_id
			WHERE e.user_ident IS NOT NULL
			""", """
			DELETE FROM issue_release_env_stats stats
			USING retention_affected_issue affected
			WHERE stats.issue_id = affected.issue_id
			""", """
			INSERT INTO issue_release_env_stats (issue_id, project_id, release, environment, event_count,
			                                     first_seen, last_seen)
			SELECT e.issue_id, i.project_id, e.release, e.environment, count(*), min(e."timestamp"),
			       max(e."timestamp")
			FROM event e
			JOIN retention_affected_issue affected ON affected.issue_id = e.issue_id
			JOIN issue i ON i.id = e.issue_id
			WHERE e.release ~ '\\S'
			GROUP BY e.issue_id, i.project_id, e.release, e.environment
			""");

	private final JdbcTemplate jdbc;

	IssueAggregates(JdbcTemplate jdbc) {
		this.jdbc = jdbc;
	}

	Map<String, Long> add(List<ProcessedEvent> batch, List<NotificationOccurrence> newIssues) {
		Map<String, Long> issueIds = upsert(batch, newIssues);
		addUsers(batch, issueIds);
		return issueIds;
	}

	int rebuildAfterExpiry(long projectId) {
		jdbc.update(CREATE_AFFECTED_ISSUES);
		jdbc.update(SELECT_AFFECTED_ISSUES);
		int deleted = jdbc.update(DELETE_ISSUES_WITHOUT_EVENTS, projectId);
		jdbc.update(ZERO_ISSUES_WITHOUT_EVENTS);
		REBUILD_FROM_REMAINING_EVENTS.forEach(jdbc::update);
		return deleted;
	}

	private void addUsers(List<ProcessedEvent> batch, Map<String, Long> issueIds) {
		List<ProcessedEvent> withUser = batch.stream().filter(event -> event.userIdent() != null).toList();
		if (withUser.isEmpty()) {
			return;
		}
		jdbc.update(con -> {
			PreparedStatement statement = con.prepareStatement(USER_MEMBERSHIP_INSERT);
			statement.setArray(1, con.createArrayOf("bigint",
					withUser.stream().map(event -> issueIds.get(event.fingerprint())).toArray()));
			statement.setArray(2, con.createArrayOf("text", withUser.stream().map(ProcessedEvent::userIdent).toArray()));
			return statement;
		});
	}

	private Map<String, Long> upsert(List<ProcessedEvent> batch, List<NotificationOccurrence> newIssues) {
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
}
