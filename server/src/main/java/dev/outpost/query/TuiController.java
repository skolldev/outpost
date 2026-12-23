package dev.outpost.query;

import dev.outpost.auth.ApiTokenService;
import dev.outpost.pipeline.LogTail;
import dev.outpost.pipeline.ProcessedLog;
import dev.outpost.symbolication.ExceptionChain;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.IntStream;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/tui")
public class TuiController {

	private static final Logger log = LoggerFactory.getLogger(TuiController.class);

	public record TuiProject(long id, String slug, String name) {
	}

	public record TuiIssue(long id, long projectId, String title, String level, long eventCount, Instant lastSeen) {
	}

	public record TuiIssues(List<TuiIssue> issues, boolean hasMore, boolean canChangeStatus, long newestIssueId) {
	}

	public record TuiEnvironmentNames(List<String> shared, List<String> existing) {
	}

	public record TuiLogRecords(List<ProcessedLog> logs, boolean hasMore) {
	}

	public record TuiStatusChange(String status, String previousStatus) {
	}

	public record TuiFrame(@Nullable String file, @Nullable Long line) {
	}

	public record TuiIssuePeek(long id, String message, @Nullable String culprit, long eventCount, long usersAffected,
			Instant firstSeen, Instant lastSeen, List<String> environments, @Nullable String release,
			@Nullable String traceId, List<TuiFrame> inAppFrames) {
	}

	private static final int PEEK_FRAMES = 3;

	private static final Duration RECENT_LOG_RECORDS = Duration.ofDays(7);

	private final JdbcClient jdbc;

	private final ObjectMapper mapper;

	private final LogTail tail;

	public TuiController(JdbcClient jdbc, ObjectMapper mapper, LogTail tail) {
		this.jdbc = jdbc;
		this.mapper = mapper;
		this.tail = tail;
	}

	@GetMapping("/projects")
	public List<TuiProject> projects() {
		SearchQuery search = ProjectController.buildProjectsByNameQuery();
		return jdbc.sql(search.sql())
			.params(search.params())
			.query((rs, row) -> new TuiProject(rs.getLong("id"), rs.getString("slug"), rs.getString("name")))
			.list();
	}

	@GetMapping("/environments")
	public TuiEnvironmentNames environments(@RequestParam(required = false) @Nullable List<Long> project) {
		SearchQuery shared = ProjectController.buildSharedEnvironmentNamesQuery(project);
		SearchQuery existing = ProjectController.buildEnvironmentsQuery(project);
		return new TuiEnvironmentNames(jdbc.sql(shared.sql()).params(shared.params()).query(String.class).list(),
				jdbc.sql(existing.sql())
					.params(existing.params())
					.query((rs, row) -> rs.getString("name"))
					.list()
					.stream()
					.distinct()
					.sorted()
					.toList());
	}

	@GetMapping("/logs")
	public TuiLogRecords recentLogRecords(@RequestParam(required = false) @Nullable List<Long> project,
			@RequestParam(required = false) @Nullable List<String> environment,
			@RequestParam(required = false) @Nullable List<String> level,
			@RequestParam(required = false) @Nullable String query) {
		TimeWindow recent = TimeWindow.between(Instant.now().minus(RECENT_LOG_RECORDS), null);
		SearchQuery search = LogController.buildLogQuery(logFilter(project, environment, level, query, recent), null);
		List<ProcessedLog> rows = jdbc.sql(search.sql())
			.params(search.params())
			.query((rs, row) -> logRecord(rs))
			.list();
		boolean hasMore = rows.size() > LogController.PAGE_SIZE;
		return new TuiLogRecords(hasMore ? rows.subList(0, LogController.PAGE_SIZE) : rows, hasMore);
	}

	@GetMapping(value = "/logs", params = "live=true")
	public SseEmitter liveTail(@RequestParam(required = false) @Nullable List<Long> project,
			@RequestParam(required = false) @Nullable List<String> environment,
			@RequestParam(required = false) @Nullable List<String> level,
			@RequestParam(required = false) @Nullable String query) {
		return tail.subscribe(logFilter(project, environment, level, query, TimeWindow.ALL_TIME)::matches);
	}

	private static LogRecordFilter logFilter(@Nullable List<Long> project, @Nullable List<String> environment,
			@Nullable List<String> level, @Nullable String query, TimeWindow window) {
		return LogRecordFilter.of(project, environment, level, null, null, query, null, null, window);
	}

	private ProcessedLog logRecord(ResultSet rs) throws SQLException {
		return new ProcessedLog(rs.getObject("id", UUID.class), rs.getLong("project_id"), rs.getString("environment"),
				rs.getString("release"), rs.getTimestamp("timestamp").toInstant(), rs.getString("trace_id"),
				rs.getString("span_id"), rs.getString("level"), rs.getObject("severity_number", Integer.class),
				rs.getString("body"), QuerySupport.parseJson(mapper, rs.getString("attributes")));
	}

	@GetMapping("/issues")
	public TuiIssues issues(@RequestParam(required = false) @Nullable List<Long> project,
			@RequestParam(required = false) @Nullable List<String> environment,
			@RequestParam(required = false) @Nullable String status, Authentication authentication) {
		long newestIssueId = jdbc.sql("SELECT coalesce(max(id), 0) FROM issue").query(Long.class).single();
		SearchQuery search = IssueController.buildIssueQuery(project, environment, status, null, null, null, null, "last_seen",
				null);
		List<TuiIssue> rows = jdbc.sql(search.sql())
			.params(search.params())
			.query((rs, row) -> new TuiIssue(rs.getLong("id"), rs.getLong("project_id"), rs.getString("title"),
					rs.getString("level"), rs.getLong("event_count"), rs.getTimestamp("last_seen").toInstant()))
			.list();
		boolean hasMore = rows.size() > IssueController.PAGE_SIZE;
		return new TuiIssues(hasMore ? rows.subList(0, IssueController.PAGE_SIZE) : rows, hasMore,
				mayChangeStatus(authentication), newestIssueId);
	}

	private static boolean mayChangeStatus(Authentication authentication) {
		return authentication.getAuthorities()
			.stream()
			.anyMatch(authority -> ("SCOPE_" + ApiTokenService.SCOPE_ISSUES_WRITE).equals(authority.getAuthority()));
	}

	@PatchMapping("/issues/{id}")
	public ResponseEntity<?> changeStatus(@PathVariable long id, @RequestBody Map<String, Object> body) {
		if (body.containsKey("drops_new_events")) {
			return badRequest("drops_new_events cannot be changed here");
		}
		if (!(body.get("status") instanceof String status) || !IssueController.STATUSES.contains(status)) {
			return badRequest(IssueController.UNKNOWN_STATUS);
		}
		SearchQuery change = IssueController.buildStatusChange(id, status, null);
		Optional<TuiStatusChange> changed = jdbc.sql(change.sql())
			.params(change.params())
			.query((rs, row) -> new TuiStatusChange(status, rs.getString("previous_status")))
			.optional();
		changed.ifPresent(
				result -> log.debug("issue {} changed from {} to {} from the TUI", id, result.previousStatus(), status));
		return ResponseEntity.of(changed);
	}

	private static ResponseEntity<Map<String, String>> badRequest(String detail) {
		return ResponseEntity.badRequest().body(Map.of("detail", detail));
	}

	@GetMapping("/issues/{id}")
	public ResponseEntity<TuiIssuePeek> peek(@PathVariable long id) {
		SearchQuery rollup = IssueController.buildEnvironmentRollupQuery(List.of(id));
		List<String> environments = jdbc.sql(rollup.sql())
			.params(rollup.params())
			.query((rs, row) -> rs.getString("environment"))
			.list();
		SearchQuery search = IssueContextTool.buildIssueContextQuery(id, null);
		return ResponseEntity.of(jdbc.sql(search.sql())
			.params(search.params())
			.query((rs, row) -> peek(rs, environments))
			.optional());
	}

	private TuiIssuePeek peek(ResultSet rs, List<String> environments) throws SQLException {
		String data = rs.getString("data");
		JsonNode exceptions = ExceptionChain
			.of(data == null ? mapper.createObjectNode() : QuerySupport.parseJson(mapper, data));
		return new TuiIssuePeek(rs.getLong("id"),
				message(exceptions, rs.getString("message"), rs.getString("title")), rs.getString("culprit"),
				rs.getLong("event_count"), rs.getLong("users_affected"), rs.getTimestamp("first_seen").toInstant(),
				rs.getTimestamp("last_seen").toInstant(), environments, presentOrNull(rs.getString("release")),
				presentOrNull(rs.getString("trace_id")), inAppFrames(exceptions));
	}

	private static String message(JsonNode exceptions, @Nullable String eventMessage, String title) {
		JsonNode thrown = exceptions.path(exceptions.size() - 1);
		String type = thrown.path("type").asString("");
		String value = thrown.path("value").asString("");
		if (!value.isBlank()) {
			return type.isBlank() ? value : type + ": " + value;
		}
		if (!type.isBlank()) {
			return type;
		}
		return eventMessage == null || eventMessage.isBlank() ? title : eventMessage;
	}

	private static List<TuiFrame> inAppFrames(JsonNode exceptions) {
		EventFieldReader reader = new EventFieldReader();
		return lastFirst(exceptions).stream()
			.map(exception -> lastFirst(reader.list(exception.path("stacktrace"), "frames")).stream()
				.filter(frame -> frame.path("in_app").asBoolean(false))
				.limit(PEEK_FRAMES)
				.map(frame -> frame(frame, reader))
				.toList())
			.filter(frames -> !frames.isEmpty())
			.findFirst()
			.orElse(List.of());
	}

	private static List<JsonNode> lastFirst(JsonNode array) {
		return IntStream.range(0, array.size()).mapToObj(array::get).toList().reversed();
	}

	private static TuiFrame frame(JsonNode frame, EventFieldReader reader) {
		String file = List.of("filename", "abs_path", "module")
			.stream()
			.map(field -> frame.path(field).asString(""))
			.filter(name -> !name.isBlank())
			.findFirst()
			.orElse(null);
		return new TuiFrame(file, reader.number(frame, "lineno"));
	}

	private static @Nullable String presentOrNull(@Nullable String text) {
		return text == null || text.isBlank() ? null : text;
	}
}
