package dev.outpost.query;

import java.time.Instant;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/tui")
public class TuiController {

	public record TuiProject(long id, String slug, String name) {
	}

	public record TuiIssue(long id, long projectId, String title, String level, long eventCount, Instant lastSeen) {
	}

	public record TuiIssues(List<TuiIssue> issues, boolean hasMore) {
	}

	private final JdbcClient jdbc;

	public TuiController(JdbcClient jdbc) {
		this.jdbc = jdbc;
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
	public TuiIssues issues(@RequestParam(required = false) @Nullable String status) {
		SearchQuery search = IssueController.buildIssueQuery(null, null, status, null, null, null, null, "last_seen",
				null);
		List<TuiIssue> rows = jdbc.sql(search.sql())
			.params(search.params())
			.query((rs, row) -> new TuiIssue(rs.getLong("id"), rs.getLong("project_id"), rs.getString("title"),
					rs.getString("level"), rs.getLong("event_count"), rs.getTimestamp("last_seen").toInstant()))
			.list();
		boolean hasMore = rows.size() > IssueController.PAGE_SIZE;
		return new TuiIssues(hasMore ? rows.subList(0, IssueController.PAGE_SIZE) : rows, hasMore);
	}
}
