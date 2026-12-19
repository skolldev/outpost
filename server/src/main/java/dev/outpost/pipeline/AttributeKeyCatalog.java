package dev.outpost.pipeline;

import dev.outpost.logging.LogThrottle;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;

@Component
public class AttributeKeyCatalog {

	private static final Logger log = LoggerFactory.getLogger(AttributeKeyCatalog.class);

	private static final String UPSERT = """
			INSERT INTO log_attribute_key (project_id, key, last_seen, record_count)
			SELECT seen.project_id, seen.key, seen.last_seen, seen.record_count
			FROM jsonb_to_recordset(?::jsonb) AS seen(project_id bigint, key text, last_seen timestamptz,
			                                          record_count bigint)
			ORDER BY seen.project_id, seen.key
			ON CONFLICT (project_id, key) DO UPDATE
			SET last_seen = greatest(log_attribute_key.last_seen, excluded.last_seen),
			    record_count = log_attribute_key.record_count + excluded.record_count
			""";

	private record CatalogEntry(long projectId, String key) implements Comparable<CatalogEntry> {

		@Override
		public int compareTo(CatalogEntry other) {
			int byProject = Long.compare(projectId, other.projectId);
			return byProject != 0 ? byProject : key.compareTo(other.key);
		}
	}

	private record Tally(Instant lastSeen, long records) {

		Tally plus(Instant at) {
			return new Tally(at.isAfter(lastSeen) ? at : lastSeen, records + 1);
		}
	}

	private final LogThrottle failures = new LogThrottle(Duration.ofMinutes(1));

	private final JdbcTemplate jdbc;

	public AttributeKeyCatalog(JdbcTemplate jdbc) {
		this.jdbc = jdbc;
	}

	void record(List<ProcessedLog> stored) {
		Map<CatalogEntry, Tally> tallies = tally(stored);
		if (tallies.isEmpty()) {
			return;
		}
		try {
			jdbc.update(UPSERT, rows(tallies).toString());
			log.debug("catalogued {} attribute keys from {} log records", tallies.size(), stored.size());
		}
		catch (DataAccessException e) {
			failures.suppressedSinceLastLine("catalog")
				.ifPresent(suppressed -> log.warn(
						"attribute key catalog not updated for {} keys: {} ({} similar lines suppressed)",
						tallies.size(), PayloadSafeFailure.describe(e), suppressed));
		}
	}

	private static Map<CatalogEntry, Tally> tally(List<ProcessedLog> stored) {
		Map<CatalogEntry, Tally> tallies = new TreeMap<>();
		for (ProcessedLog record : stored) {
			JsonNode attributes = record.attributes();
			if (attributes == null || !attributes.isObject()) {
				continue;
			}
			for (Map.Entry<String, JsonNode> attribute : attributes.properties()) {
				if (!isScalar(attribute.getValue())) {
					continue;
				}
				tallies.merge(new CatalogEntry(record.projectId(), attribute.getKey()),
						new Tally(record.timestamp(), 1),
						(tally, first) -> tally.plus(record.timestamp()));
			}
		}
		return tallies;
	}

	private static boolean isScalar(JsonNode value) {
		return value.isString() || value.isNumber() || value.isBoolean();
	}

	private static ArrayNode rows(Map<CatalogEntry, Tally> tallies) {
		ArrayNode rows = JsonNodeFactory.instance.arrayNode();
		tallies.forEach((entry, tally) -> rows.addObject()
			.put("project_id", entry.projectId())
			.put("key", entry.key())
			.put("last_seen", tally.lastSeen().toString())
			.put("record_count", tally.records()));
		return rows;
	}
}
