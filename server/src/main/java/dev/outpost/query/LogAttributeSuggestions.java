package dev.outpost.query;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.JdbcTemplate;

public final class LogAttributeSuggestions {

	static final int MAX_KEYS = 500;

	static final int MAX_VALUES = 50;

	static final int SAMPLE_SIZE = 10_000;

	static final List<String> SDK_ALIASES_OF_RECORD_FIELDS = List.of("sentry.environment", "sentry.release",
			"sentry.trace.parent_span_id");

	public record AttributeKey(String key, long count) {
	}

	public record AttributeValue(String value, long count) {
	}

	record SampledValues(List<AttributeValue> values, long sampledRecords, boolean more) {
	}

	private LogAttributeSuggestions() {
	}

	static SampledValues readValues(JdbcTemplate jdbc, SearchQuery search) {
		record Row(long sampledRecords, @Nullable String value, long count) {
		}
		List<Row> rows = jdbc.query(search.sql(),
				(rs, i) -> new Row(rs.getLong("sampled_records"), rs.getString("value"), rs.getLong("record_count")),
				search.params().toArray());
		List<AttributeValue> values = rows.stream()
			.filter(row -> row.value() != null)
			.map(row -> new AttributeValue(row.value(), row.count()))
			.toList();
		boolean more = values.size() > MAX_VALUES;
		return new SampledValues(more ? values.subList(0, MAX_VALUES) : values, rows.getFirst().sampledRecords(),
				more);
	}

	static SearchQuery buildAttributeValuesQuery(String key, LogRecordFilter filter) {
		StringBuilder sql = new StringBuilder("""
				WITH sample AS MATERIALIZED (
				    SELECT attributes -> ? AS value
				    FROM log_record WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();
		params.add(key);
		filter.withoutAttribute(key).appendTo(sql, params);
		sql.append("""

				    ORDER BY "timestamp" DESC, id DESC
				    LIMIT ?
				), ranked AS (
				    SELECT value #>> '{}' AS value, count(*) AS record_count
				    FROM sample
				    WHERE jsonb_typeof(value) IN ('string', 'number', 'boolean')
				    GROUP BY 1
				    ORDER BY record_count DESC, value
				    LIMIT ?
				)
				SELECT sampled.records AS sampled_records, ranked.value, ranked.record_count
				FROM (SELECT count(*) AS records FROM sample) sampled
				LEFT JOIN ranked ON true
				ORDER BY ranked.record_count DESC, ranked.value
				""");
		params.add(SAMPLE_SIZE);
		params.add(MAX_VALUES + 1);
		return new SearchQuery(sql.toString(), params);
	}

	static List<AttributeKey> readKeys(JdbcTemplate jdbc, SearchQuery search) {
		return jdbc.query(search.sql(), (rs, i) -> new AttributeKey(rs.getString("key"), rs.getLong("record_count")),
				search.params().toArray());
	}

	static SearchQuery buildAttributeKeysQuery(@Nullable List<Long> project, Instant since) {
		StringBuilder sql = new StringBuilder("""
				SELECT key, sum(record_count) AS record_count
				FROM log_attribute_key
				WHERE last_seen >= ?
				  AND strpos(key, '=') = 0
				""");
		List<Object> params = new ArrayList<>();
		params.add(Timestamp.from(since));
		sql.append(" AND key NOT IN (")
			.append(QuerySupport.placeholders(SDK_ALIASES_OF_RECORD_FIELDS.size()))
			.append(")");
		params.addAll(SDK_ALIASES_OF_RECORD_FIELDS);
		QuerySupport.appendInClause(sql, "project_id", project, params);
		sql.append("""

				GROUP BY key
				ORDER BY starts_with(key, 'sentry.'), record_count DESC, key
				LIMIT ?
				""");
		params.add(MAX_KEYS);
		return new SearchQuery(sql.toString(), params);
	}
}
