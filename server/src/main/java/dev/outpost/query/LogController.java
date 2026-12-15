package dev.outpost.query;

import tools.jackson.databind.ObjectMapper;
import dev.outpost.db.PartitionManager;
import dev.outpost.pipeline.LogTail;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
@RequestMapping("/api/internal")
public class LogController {

	static final int PAGE_SIZE = 100;

	static final int NEWEST_LEVELS_SAMPLE = 10_000;

	private static final KeysetPage PAGE = KeysetPage.of(KeysetPage.KeyColumn.instant("\"timestamp\"", "timestamp"),
			KeysetPage.KeyColumn.uuid("id"), PAGE_SIZE);

	private static final KeysetPage OLDEST_FIRST = PAGE.ascending();

	private static final Map<String, KeysetPage> PAGES_BY_ORDER = Map.of("desc", PAGE, "asc", OLDEST_FIRST);

	private final JdbcTemplate jdbc;
	private final LogTail tail;
	private final ObjectMapper mapper;
	private final PartitionManager partitions;

	public LogController(JdbcTemplate jdbc, LogTail tail, ObjectMapper mapper, PartitionManager partitions) {
		this.jdbc = jdbc;
		this.tail = tail;
		this.mapper = mapper;
		this.partitions = partitions;
	}

	@GetMapping("/logs")
	public ResponseEntity<Map<String, Object>> logs(@RequestParam(required = false) List<Long> project,
			@RequestParam(required = false) List<String> environment,
			@RequestParam(required = false) List<String> level,
			@RequestParam(name = "trace_id", required = false) String traceId,
			@RequestParam(required = false) String release,
			@RequestParam(required = false) String query,
			@RequestParam(required = false) List<String> attr,
			@RequestParam(name = "attr_not", required = false) List<String> attrNot,
			@RequestParam(required = false) Instant from,
			@RequestParam(required = false) Instant to,
			@RequestParam(required = false) String cursor,
			@RequestParam(defaultValue = "desc") String order) {

		KeysetPage keyset = PAGES_BY_ORDER.get(order);
		if (keyset == null) {
			return ResponseEntity.badRequest().body(Map.of("detail", "Order must be asc or desc.", "field", "order"));
		}
		SearchQuery search = buildLogQuery(LogRecordFilter.of(project, environment, level, traceId, release, query,
				attr, attrNot, TimeWindow.between(from, to)), cursor, keyset);

		List<Map<String, Object>> rows = jdbc.query(search.sql(), (rs, i) -> {
			Map<String, Object> row = new LinkedHashMap<>();
			row.put("id", rs.getObject("id", UUID.class));
			row.put("project_id", rs.getLong("project_id"));
			row.put("environment", rs.getString("environment"));
			row.put("timestamp", rs.getTimestamp("timestamp").toInstant());
			row.put("trace_id", rs.getString("trace_id"));
			row.put("span_id", rs.getString("span_id"));
			row.put("level", rs.getString("level"));
			row.put("severity_number", rs.getObject("severity_number", Integer.class));
			row.put("body", rs.getString("body"));
			row.put("attributes", QuerySupport.parseJson(mapper, rs.getString("attributes")));
			row.put("release", rs.getString("release"));
			return row;
		}, search.params().toArray());

		KeysetPage.Page page = keyset.paginate(rows);
		Map<String, Object> body = new LinkedHashMap<>();
		body.put("logs", page.rows());
		body.put("next_cursor", page.nextCursor());
		return ResponseEntity.ok(body);
	}

	static KeysetPage logPage() {
		return PAGE;
	}

	static KeysetPage oldestFirstLogPage() {
		return OLDEST_FIRST;
	}

	static SearchQuery buildLogQuery(LogRecordFilter filter, String cursor) {
		return buildLogQuery(filter, cursor, PAGE);
	}

	static SearchQuery buildLogQuery(LogRecordFilter filter, String cursor, KeysetPage keyset) {

		StringBuilder sql = new StringBuilder("""
				SELECT id, project_id, environment, "timestamp", trace_id, span_id, level, severity_number,
				       body, attributes, release
				FROM log_record WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();

		filter.appendTo(sql, params);

		KeysetPage.Tail tail = keyset.build(cursor);
		sql.append(tail.sql());
		params.addAll(tail.params());
		return new SearchQuery(sql.toString(), params);
	}

	static SearchQuery buildLogCountQuery(LogRecordFilter filter) {
		StringBuilder sql = new StringBuilder("SELECT 1 FROM log_record WHERE 1=1");
		List<Object> params = new ArrayList<>();
		filter.appendTo(sql, params);
		return new SearchQuery(BoundedCount.of(sql.toString()), params);
	}

	static SearchQuery buildNewestLevelsQuery(LogRecordFilter filter) {
		StringBuilder sql = new StringBuilder("""
				SELECT level, count(*) AS records FROM (
				    SELECT level FROM log_record WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();
		filter.appendTo(sql, params);
		sql.append(" ORDER BY \"timestamp\" DESC, id DESC LIMIT ").append(NEWEST_LEVELS_SAMPLE).append("""
				) newest
				GROUP BY level ORDER BY records DESC, level
				""");
		return new SearchQuery(sql.toString(), params);
	}

	record TimelineBucket(Instant start, Map<String, Long> counts) {
	}

	record Timeline(Instant from, Instant to, long bucketSeconds, List<TimelineBucket> buckets) {
	}

	@GetMapping("/logs/timeline")
	public Timeline timeline(@RequestParam(required = false) List<Long> project,
			@RequestParam(required = false) List<String> environment,
			@RequestParam(required = false) List<String> level,
			@RequestParam(name = "trace_id", required = false) String traceId,
			@RequestParam(required = false) String release, @RequestParam(required = false) String query,
			@RequestParam(required = false) List<String> attr,
			@RequestParam(name = "attr_not", required = false) List<String> attrNot, @RequestParam(required = false) Instant from,
			@RequestParam(required = false) Instant to) {

		Instant upper = to != null ? to : Instant.now();
		Instant lower = from != null ? from
				: partitions.earliestPartitionStart(PartitionManager.LOG_RECORD).orElse(upper);
		if (lower.isAfter(upper)) {
			lower = upper;
		}
		Duration bucket = TimeBuckets.width(lower, upper);
		Instant gridFrom = TimeBuckets.alignDown(lower, bucket);

		SearchQuery search = buildTimelineQuery(LogRecordFilter.of(project, environment, level, traceId, release, query,
				attr, attrNot, TimeWindow.between(lower, upper)));
		Map<Instant, Map<String, Long>> buckets = new LinkedHashMap<>();
		jdbc.query(search.sql(), rs -> {
			buckets.computeIfAbsent(rs.getTimestamp("bucket").toInstant(), start -> new LinkedHashMap<>())
				.put(rs.getString("level"), rs.getLong("n"));
		}, search.params().toArray());

		return new Timeline(gridFrom, upper, bucket.toSeconds(),
				buckets.entrySet().stream().map(entry -> new TimelineBucket(entry.getKey(), entry.getValue())).toList());
	}

	static SearchQuery buildTimelineQuery(LogRecordFilter filter) {

		StringBuilder sql = new StringBuilder("""
				SELECT date_bin(?::interval, "timestamp", ?) AS bucket, level, count(*) AS n
				FROM log_record WHERE 1=1
				""");
		List<Object> params = new ArrayList<>();
		params.add(TimeBuckets.width(filter.window().from(), filter.window().to()).toSeconds() + " seconds");
		params.add(TimeBuckets.originParam());

		filter.appendTo(sql, params);

		sql.append(" GROUP BY bucket, level");
		return new SearchQuery(sql.toString(), params);
	}

	@GetMapping(value = "/logs", params = "live=true")
	public SseEmitter tail(@RequestParam(required = false) List<Long> project,
			@RequestParam(required = false) List<String> environment,
			@RequestParam(required = false) List<String> level,
			@RequestParam(name = "trace_id", required = false) String traceId,
			@RequestParam(required = false) String release,
			@RequestParam(required = false) String query,
			@RequestParam(required = false) List<String> attr,
			@RequestParam(name = "attr_not", required = false) List<String> attrNot) {

		LogRecordFilter filter = LogRecordFilter.of(project, environment, level, traceId, release, query, attr, attrNot,
				TimeWindow.ALL_TIME);
		return tail.subscribe(filter::matches);
	}
}
