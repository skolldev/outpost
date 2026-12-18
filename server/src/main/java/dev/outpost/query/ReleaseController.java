package dev.outpost.query;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/internal/releases")
public class ReleaseController {

	public record Release(long id, String version, Instant createdAt, long bundleCount, long artifactCount,
			long issueCount, Map<String, Instant> firstSeenByEnvironment, boolean firstSeenNotRetained) {
	}

	public record Artifact(long id, String debugId, String artifactType, String filePath, long sizeBytes,
			String bundleChecksum, Instant uploadedAt) {
	}

	private static final int PAGE_SIZE = 200;

	private final JdbcClient jdbc;

	public ReleaseController(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	static int pageSize() {
		return PAGE_SIZE;
	}

	@GetMapping
	public List<Release> list(@RequestParam long project) {
		return releases(listPage(project), project);
	}

	@GetMapping("/release")
	public ResponseEntity<Release> release(@RequestParam long project, @RequestParam String version) {
		return releases(releasePage(project, version), project).stream()
			.findFirst()
			.map(ResponseEntity::ok)
			.orElseGet(() -> ResponseEntity.notFound().build());
	}

	private List<Release> releases(SearchQuery page, long project) {
		SearchQuery firstSeen = firstSeen(page, project);
		Map<String, Map<String, Instant>> firstSeenByRelease = new LinkedHashMap<>();
		jdbc.sql(firstSeen.sql()).params(firstSeen.params()).query(rs -> {
			firstSeenByRelease.computeIfAbsent(rs.getString("release"), version -> new LinkedHashMap<>())
				.put(rs.getString("environment"), rs.getTimestamp("first_seen").toInstant());
		});
		SearchQuery search = withCounts(page, project);
		return jdbc.sql(search.sql())
			.params(search.params())
			.query((rs, i) -> new Release(rs.getLong("id"), rs.getString("version"),
					rs.getTimestamp("created_at").toInstant(), rs.getLong("bundle_count"),
					rs.getLong("artifact_count"), rs.getLong("issue_count"),
					firstSeenByRelease.getOrDefault(rs.getString("version"), Map.of()),
					rs.getBoolean("first_seen_not_retained")))
			.list();
	}

	static SearchQuery buildReleaseListQuery(long project) {
		return withCounts(listPage(project), project);
	}

	private static SearchQuery listPage(long project) {
		return new SearchQuery("""
				SELECT r.id, r.project_id, r.version, r.created_at, r.first_seen_not_retained
				FROM release r
				WHERE r.project_id = ?
				ORDER BY r.created_at DESC, r.id DESC
				LIMIT %d
				""".formatted(PAGE_SIZE), List.of(project));
	}

	private static SearchQuery releasePage(long project, String version) {
		return new SearchQuery("""
				SELECT r.id, r.project_id, r.version, r.created_at, r.first_seen_not_retained
				FROM release r
				WHERE r.project_id = ? AND r.version = ?
				""", List.of(project, version));
	}

	private static SearchQuery firstSeen(SearchQuery page, long project) {
		List<Object> params = new ArrayList<>(page.params());
		params.add(project);
		return new SearchQuery("""
				WITH page AS (
				%s
				)
				SELECT f.release, f.environment, f.first_seen
				FROM release_first_seen f
				WHERE f.project_id = ? AND f.release IN (SELECT version FROM page)
				ORDER BY f.first_seen, f.environment
				""".formatted(page.sql()), params);
	}

	private static SearchQuery withCounts(SearchQuery page, long project) {
		List<Object> params = new ArrayList<>(page.params());
		params.addAll(List.of(project, project, project));
		return new SearchQuery("""
				WITH page AS (
				%s
				), bundles AS (
				    SELECT abr.release, count(*) AS bundle_count
				    FROM artifact_bundle_release abr
				    WHERE abr.project_id = ? AND abr.release IN (SELECT version FROM page)
				    GROUP BY abr.release
				), artifacts AS (
				    SELECT abr.release, count(*) AS artifact_count
				    FROM artifact a
				    JOIN artifact_bundle_release abr ON abr.bundle_id = a.bundle_id
				    WHERE abr.project_id = ? AND abr.release IN (SELECT version FROM page)
				    GROUP BY abr.release
				), issue_counts AS (
				    SELECT s.release, count(*) AS issue_count
				    FROM issue_release_stats s
				    WHERE s.project_id = ? AND s.release IN (SELECT version FROM page)
				    GROUP BY s.release
				)
				SELECT p.id, p.version, p.created_at, p.first_seen_not_retained,
				       coalesce(b.bundle_count, 0) AS bundle_count,
				       coalesce(a.artifact_count, 0) AS artifact_count,
				       coalesce(c.issue_count, 0) AS issue_count
				FROM page p
				LEFT JOIN bundles b ON b.release = p.version
				LEFT JOIN artifacts a ON a.release = p.version
				LEFT JOIN issue_counts c ON c.release = p.version
				ORDER BY p.created_at DESC, p.id DESC
				""".formatted(page.sql()), params);
	}

	static SearchQuery buildRecentReleasesQuery(int perProject) {
		return new SearchQuery("""
				SELECT r.project_id, r.version, r.first_seen_not_retained, f.environment, f.first_seen FROM (
				    SELECT project_id, version, first_seen_not_retained,
				           row_number() OVER (PARTITION BY project_id ORDER BY created_at DESC, id DESC) AS rn
				    FROM release
				) r
				LEFT JOIN release_first_seen f ON f.project_id = r.project_id AND f.release = r.version
				WHERE r.rn <= ?
				ORDER BY r.project_id, r.rn, f.first_seen, f.environment
				""", List.of(perProject));
	}

	static SearchQuery buildKnownReleaseQuery(String version) {
		return new SearchQuery("SELECT count(*) FROM release WHERE version = ?", List.of(version));
	}

	static SearchQuery buildNewestVersionsStartingWithQuery(String start, int limit) {
		return new SearchQuery("""
				SELECT version FROM release WHERE starts_with(version, ?)
				GROUP BY version
				ORDER BY max(created_at) DESC, max(id) DESC
				LIMIT ?
				""", List.of(start, limit));
	}

	@GetMapping("/release/artifacts")
	public List<Artifact> artifacts(@RequestParam long project, @RequestParam String version) {
		return jdbc.sql("""
				SELECT a.id, a.debug_id, a.artifact_type, a.file_path, octet_length(a.content) AS size_bytes,
				       b.checksum, b.created_at
				FROM artifact a
				JOIN artifact_bundle b ON b.id = a.bundle_id
				JOIN artifact_bundle_release abr ON abr.bundle_id = a.bundle_id
				WHERE abr.project_id = ? AND abr.release = ?
				ORDER BY a.file_path, a.artifact_type
				""")
			.param(project)
			.param(version)
			.query((rs, i) -> new Artifact(rs.getLong("id"), rs.getString("debug_id"), rs.getString("artifact_type"),
					rs.getString("file_path"), rs.getLong("size_bytes"), rs.getString("checksum"),
					rs.getTimestamp("created_at").toInstant()))
			.list();
	}
}
