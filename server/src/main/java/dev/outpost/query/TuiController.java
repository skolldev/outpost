package dev.outpost.query;

import dev.outpost.auth.ApiTokenService;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.jspecify.annotations.Nullable;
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
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/tui")
public class TuiController {

	public record TuiProject(long id, String slug, String name) {
	}

	public record TuiIssue(long id, long projectId, String title, String level, long eventCount, Instant lastSeen) {
	}

	public record TuiIssues(List<TuiIssue> issues, boolean hasMore, boolean canChangeStatus) {
	}

	public record TuiStatusChange(String status, String previousStatus) {
	}

	public record TuiFrame(@Nullable String file, @Nullable Integer line) {
	}

	public record TuiIssuePeek(long id, String message, @Nullable String culprit, long eventCount, long usersAffected,
			Instant firstSeen, Instant lastSeen, List<String> environments, @Nullable String release,
			@Nullable String traceId, List<TuiFrame> inAppFrames) {
	}

	private static final int PEEK_FRAMES = 3;

	private final JdbcClient jdbc;

	private final ObjectMapper mapper;

	public TuiController(JdbcClient jdbc, ObjectMapper mapper) {
		this.jdbc = jdbc;
		this.mapper = mapper;
	}

	@GetMapping("/projects")
	public List<TuiProject> projects() {
		SearchQuery search = ProjectController.buildProjectsByNameQuery();
		return jdbc.sql(search.sql())
			.params(search.params())
			.query((rs, row) -> new TuiProject(rs.getLong("id"), rs.getString("slug"), rs.getString("name")))
			.list();
	}

	@GetMapping("/issues")
	public TuiIssues issues(@RequestParam(required = false) @Nullable String status,
			Authentication authentication) {
		SearchQuery search = IssueController.buildIssueQuery(null, null, status, null, null, null, null, "last_seen",
				null);
		List<TuiIssue> rows = jdbc.sql(search.sql())
			.params(search.params())
			.query((rs, row) -> new TuiIssue(rs.getLong("id"), rs.getLong("project_id"), rs.getString("title"),
					rs.getString("level"), rs.getLong("event_count"), rs.getTimestamp("last_seen").toInstant()))
			.list();
		boolean hasMore = rows.size() > IssueController.PAGE_SIZE;
		return new TuiIssues(hasMore ? rows.subList(0, IssueController.PAGE_SIZE) : rows, hasMore,
				mayChangeStatus(authentication));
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
		return ResponseEntity.of(jdbc.sql(change.sql())
			.params(change.params())
			.query((rs, row) -> new TuiStatusChange(status, rs.getString("previous_status")))
			.optional());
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
		JsonNode exceptions = (data == null ? mapper.createObjectNode() : QuerySupport.parseJson(mapper, data))
			.path("exception")
			.path("values");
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
		return lastFirst(exceptions).stream()
			.map(exception -> lastFirst(exception.path("stacktrace").path("frames")).stream()
				.filter(frame -> frame.path("in_app").asBoolean(false))
				.limit(PEEK_FRAMES)
				.map(TuiController::frame)
				.toList())
			.filter(frames -> !frames.isEmpty())
			.findFirst()
			.orElse(List.of());
	}

	private static List<JsonNode> lastFirst(JsonNode array) {
		return IntStream.range(0, array.size()).mapToObj(array::get).toList().reversed();
	}

	private static TuiFrame frame(JsonNode frame) {
		String file = List.of("filename", "abs_path", "module")
			.stream()
			.map(field -> frame.path(field).asString(""))
			.filter(name -> !name.isBlank())
			.findFirst()
			.orElse(null);
		JsonNode line = frame.path("lineno");
		return new TuiFrame(file, line.isNumber() ? line.asInt() : null);
	}

	private static @Nullable String presentOrNull(@Nullable String text) {
		return text == null || text.isBlank() ? null : text;
	}
}
