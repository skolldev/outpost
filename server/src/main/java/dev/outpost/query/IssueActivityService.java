package dev.outpost.query;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class IssueActivityService {

	static final int FREQUENCY_MAX_BUCKETS = 72;

	record EdgeReleases(@Nullable String first, @Nullable String last) {
	}

	record FrequencyBucket(Instant start, long count) {
	}

	record EventFrequency(Instant from, Instant to, long bucketSeconds, List<FrequencyBucket> buckets) {
	}

	static final String EDGE_RELEASES = """
			SELECT (SELECT max(e.release) FROM event e
			        WHERE e.issue_id = i.id AND e."timestamp" = i.first_seen) AS first_release,
			       (SELECT max(e.release) FROM event e
			        WHERE e.issue_id = i.id AND e."timestamp" = i.last_seen) AS last_release
			FROM issue i WHERE i.id = ?
			""";

	private final JdbcTemplate jdbc;

	public IssueActivityService(JdbcTemplate jdbc) {
		this.jdbc = jdbc;
	}

	EdgeReleases edgeReleases(long issueId) {
		return jdbc
			.query(EDGE_RELEASES,
					(rs, i) -> new EdgeReleases(rs.getString("first_release"), rs.getString("last_release")), issueId)
			.stream()
			.findFirst()
			.orElse(new EdgeReleases(null, null));
	}

	Optional<Instant> firstSeen(long issueId) {
		return jdbc
			.query("SELECT first_seen FROM issue WHERE id = ?", (rs, i) -> rs.getTimestamp("first_seen").toInstant(),
					issueId)
			.stream()
			.findFirst();
	}

	EventFrequency eventFrequency(long issueId, @Nullable List<String> environment, Instant from, Instant to) {
		Instant lower = from.isAfter(to) ? to : from;
		Duration bucket = TimeBuckets.widthWithin(lower, to, FREQUENCY_MAX_BUCKETS);
		Instant firstBucket = TimeBuckets.alignDown(lower, bucket);
		SearchQuery search = buildFrequencyQuery(issueId, environment, lower, to, bucket);
		Map<Instant, Long> counts = new HashMap<>();
		jdbc.query(search.sql(), rs -> {
			counts.put(rs.getTimestamp("bucket").toInstant(), rs.getLong("n"));
		}, search.params().toArray());
		List<FrequencyBucket> buckets = new ArrayList<>();
		for (Instant at = firstBucket; at.isBefore(to) || buckets.isEmpty(); at = at.plus(bucket)) {
			buckets.add(new FrequencyBucket(at, counts.getOrDefault(at, 0L)));
		}
		return new EventFrequency(lower, to, bucket.toSeconds(), buckets);
	}

	static SearchQuery buildFrequencyQuery(long issueId, @Nullable List<String> environment, Instant from,
			Instant to, Duration bucket) {
		StringBuilder sql = new StringBuilder("""
				SELECT date_bin(?::interval, "timestamp", ?) AS bucket, count(*) AS n
				FROM event WHERE issue_id = ?
				""");
		List<Object> params = new ArrayList<>();
		params.add(bucket.toSeconds() + " seconds");
		params.add(TimeBuckets.originParam());
		params.add(issueId);
		if (environment != null && !environment.isEmpty()) {
			sql.append(" AND environment IN (").append(QuerySupport.placeholders(environment.size())).append(")");
			params.addAll(environment);
		}
		TimeWindow.between(from, to).appendTo(sql, "\"timestamp\"", params);
		sql.append(" GROUP BY bucket");
		return new SearchQuery(sql.toString(), params);
	}
}
