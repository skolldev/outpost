package dev.outpost.query;

import dev.outpost.db.PartitionManager;
import dev.outpost.query.LogAttributeSuggestions.AttributeKey;
import dev.outpost.query.LogAttributeSuggestions.AttributeValue;
import dev.outpost.query.LogAttributeSuggestions.SampledValues;
import java.time.Instant;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/internal/logs")
public class LogAttributeController {

	record AttributeKeys(List<AttributeKey> keys) {
	}

	record AttributeValues(List<AttributeValue> values, long sampledRecords) {
	}

	private final JdbcTemplate jdbc;
	private final PartitionManager partitions;

	public LogAttributeController(JdbcTemplate jdbc, PartitionManager partitions) {
		this.jdbc = jdbc;
		this.partitions = partitions;
	}

	@GetMapping("/attribute-keys")
	public AttributeKeys keys(@RequestParam(required = false) List<Long> project,
			@RequestParam(required = false) Instant from) {
		Instant since = from != null ? from
				: partitions.earliestPartitionStart(PartitionManager.LOG_RECORD).orElseGet(Instant::now);
		return new AttributeKeys(LogAttributeSuggestions.readKeys(jdbc, LogAttributeSuggestions.buildAttributeKeysQuery(project, since)));
	}

	@GetMapping("/attribute-values")
	public AttributeValues values(@RequestParam String key, @RequestParam(required = false) List<Long> project,
			@RequestParam(required = false) List<String> environment,
			@RequestParam(required = false) List<String> level,
			@RequestParam(name = "trace_id", required = false) String traceId,
			@RequestParam(required = false) String release, @RequestParam(required = false) String query,
			@RequestParam(required = false) List<String> attr,
			@RequestParam(name = "attr_not", required = false) List<String> attrNot,
			@RequestParam(required = false) Instant from, @RequestParam(required = false) Instant to) {
		SampledValues sampled = LogAttributeSuggestions.readValues(jdbc,
				LogAttributeSuggestions.buildAttributeValuesQuery(key, LogRecordFilter.of(project,
				environment, level, traceId, release, query, attr, attrNot, TimeWindow.between(from, to))));
		return new AttributeValues(sampled.values(), sampled.sampledRecords());
	}
}
