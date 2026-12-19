package dev.outpost.query;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import org.jspecify.annotations.Nullable;

record IssueFilter(@Nullable List<Long> project, @Nullable List<String> environment, List<String> statuses,
		@Nullable String release, @Nullable Instant from, @Nullable Instant to, @Nullable String text,
		TimeWindow eventWindow) {

	IssueFilter(@Nullable List<Long> project, @Nullable List<String> environment, List<String> statuses,
			@Nullable String release, @Nullable Instant from, @Nullable Instant to, @Nullable String text) {
		this(project, environment, statuses, release, from, to, text, TimeWindow.ALL_TIME);
	}

	IssueFilter(@Nullable List<Long> project, @Nullable List<String> environment, @Nullable String status,
			@Nullable String release, @Nullable Instant from, @Nullable Instant to, @Nullable String text) {
		this(project, environment, blank(status) ? List.of() : List.of(status), release, from, to, text);
	}

	IssueFilter until(@Nullable Instant to) {
		return new IssueFilter(project, environment, statuses, release, from, to, text, eventWindow);
	}

	IssueFilter withStatus(String status) {
		return new IssueFilter(project, environment, blank(status) ? List.of() : List.of(status), release, from, to,
				text, eventWindow);
	}

	IssueFilter withEventIn(TimeWindow eventWindow) {
		return new IssueFilter(project, environment, statuses, release, from, to, text, eventWindow);
	}

	void appendTo(StringBuilder sql, List<Object> params) {
		QuerySupport.appendInClause(sql, "project_id", project, params);
		if (statuses.size() == 1) {
			sql.append(" AND status = ?");
			params.add(statuses.getFirst());
		}
		else {
			QuerySupport.appendInClause(sql, "status", statuses, params);
		}
		boolean windowed = !statuses.contains(IssueController.MUTED);
		if (!eventWindow.isAllTime()) {
			appendEventInWindow(sql, params);
		}
		else if (!blank(release)) {
			appendSeenOnRelease(sql, params, windowed && from != null ? " AND s.last_seen >= ?" : "",
					windowed ? from : null);
			if (windowed && to != null) {
				appendSeenOnRelease(sql, params, " AND s.first_seen <= ?", to);
			}
		}
		else {
			if (hasEnvironments()) {
				sql.append(" AND EXISTS (SELECT 1 FROM issue_env_stats s WHERE s.issue_id = issue.id AND s.environment IN ("
						+ QuerySupport.placeholders(environment.size()) + "))");
				params.addAll(environment);
			}
			if (windowed && from != null) {
				appendSince(sql, params, Timestamp.from(from));
			}
			if (windowed && to != null) {
				sql.append(" AND first_seen <= ?");
				params.add(Timestamp.from(to));
			}
		}
		if (!blank(text)) {
			sql.append(" AND (title ILIKE ? OR culprit ILIKE ?)");
			params.add(QuerySupport.containing(text));
			params.add(QuerySupport.containing(text));
		}
	}

	private void appendEventInWindow(StringBuilder sql, List<Object> params) {
		sql.append(" AND EXISTS (SELECT 1 FROM event e WHERE e.issue_id = issue.id");
		eventWindow.appendTo(sql, "e.\"timestamp\"", params);
		QuerySupport.appendInClause(sql, "e.environment", environment, params);
		if (!blank(release)) {
			sql.append(" AND e.release = ?");
			params.add(release);
		}
		sql.append(")");
	}

	private void appendSeenOnRelease(StringBuilder sql, List<Object> params, String bound, @Nullable Instant at) {
		sql.append(" AND EXISTS (SELECT 1 FROM issue_release_env_stats s WHERE s.issue_id = issue.id AND s.release = ?");
		params.add(release);
		if (hasEnvironments()) {
			sql.append(" AND s.environment IN (" + QuerySupport.placeholders(environment.size()) + ")");
			params.addAll(environment);
		}
		sql.append(bound).append(")");
		if (at != null) {
			params.add(Timestamp.from(at));
		}
	}

	private boolean hasEnvironments() {
		return environment != null && !environment.isEmpty();
	}

	private void appendSince(StringBuilder sql, List<Object> params, Timestamp since) {
		boolean canReturnDropping = statuses.isEmpty();
		if (canReturnDropping) {
			sql.append(" AND (last_seen >= ? OR (drops_new_events AND last_dropped_at >= ?))");
			params.add(since);
		}
		else {
			sql.append(" AND last_seen >= ?");
		}
		params.add(since);
	}

	private static boolean blank(@Nullable String value) {
		return value == null || value.isBlank();
	}

}
