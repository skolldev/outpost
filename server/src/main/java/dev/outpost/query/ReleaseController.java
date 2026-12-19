package dev.outpost.query;

import dev.outpost.retention.DataRetentionSettings;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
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

	public record Baseline(String version, Instant firstSeen) {
	}

	public record Evidence(long eventCount, Instant firstSeen, Instant lastSeen) {
	}

	public record ComparedIssue(long id, String title, @Nullable String culprit, String level, String status,
			String category, @Nullable Evidence onRelease, @Nullable Evidence onBaseline) {
	}

	public record Comparison(String version, @Nullable String baseline, @Nullable Evidence onRelease,
			@Nullable Evidence onBaseline, List<Baseline> baselines, Map<String, Long> counts,
			List<ComparedIssue> issues) {
	}

	static final String NEW = "new";

	static final String RETURNING = "returning";

	static final String ONGOING = "ongoing";

	static final String NO_EARLIER_EVENTS_RETAINED = "no_earlier_events_retained";

	static final String NOT_SEEN = "not_seen";

	static final List<String> CATEGORIES = List.of(NEW, RETURNING, ONGOING, NO_EARLIER_EVENTS_RETAINED, NOT_SEEN);

	static final int ISSUES_PER_CATEGORY = 100;

	private static final int PAGE_SIZE = 200;

	private final JdbcClient jdbc;

	private final DataRetentionSettings retention;

	public ReleaseController(JdbcClient jdbc, DataRetentionSettings retention) {
		this.jdbc = jdbc;
		this.retention = retention;
	}

	static int pageSize() {
		return PAGE_SIZE;
	}

	@GetMapping
	public List<Release> list(@RequestParam long project) {
		return releases(listPage(project), project, List.of());
	}

	@GetMapping("/release")
	public ResponseEntity<Release> release(@RequestParam long project, @RequestParam String version,
			@RequestParam(required = false) List<String> environment) {
		return releases(releasePage(project, version), project, environment == null ? List.of() : environment).stream()
			.findFirst()
			.map(ResponseEntity::ok)
			.orElseGet(() -> ResponseEntity.notFound().build());
	}

	@GetMapping("/release/comparison")
	public ResponseEntity<?> comparison(@RequestParam long project, @RequestParam String version,
			@RequestParam(required = false) String baseline,
			@RequestParam(required = false) List<String> environment) {
		SearchQuery known = releasePage(project, version);
		if (jdbc.sql(known.sql()).params(known.params()).query().listOfRows().isEmpty()) {
			return ResponseEntity.notFound().build();
		}
		List<String> environments = environment == null ? List.of() : environment;
		SearchQuery firstSeen = buildFirstSeenInEnvironmentsQuery(project, environments);
		List<Baseline> latestFirst = jdbc.sql(firstSeen.sql())
			.params(firstSeen.params())
			.query((rs, i) -> new Baseline(rs.getString("release"), rs.getTimestamp("first_seen").toInstant()))
			.list();
		List<Baseline> candidates = latestFirst.stream()
			.filter(candidate -> !candidate.version().equals(version))
			.toList();
		boolean picked = baseline != null && !baseline.isBlank();
		Baseline chosen = picked ? named(candidates, baseline)
				: firstSeenImmediatelyBefore(named(latestFirst, version), candidates);
		if (picked && chosen == null) {
			return ResponseEntity.badRequest()
				.body(Map.of("detail", "baseline must be another Release of this Project that has telemetry"
						+ (environments.isEmpty() ? "" : " in the chosen Environments")));
		}
		List<Baseline> offered = candidates.stream().limit(PAGE_SIZE).toList();
		Map<String, Long> counts = new LinkedHashMap<>();
		CATEGORIES.forEach(category -> counts.put(category, 0L));
		if (chosen == null) {
			return ResponseEntity.ok(new Comparison(version, null,
					evidenceByRelease(project, List.of(version), environments).get(version), null, offered, counts,
					List.of()));
		}
		Map<String, Evidence> totals = evidenceByRelease(project, List.of(version, chosen.version()), environments);
		SearchQuery compared = buildComparisonQuery(project, version, chosen.version(), environments,
				earlierEventsMayBeDeleted(chosen));
		List<ComparedIssue> issues = jdbc.sql(compared.sql()).params(compared.params()).query((rs, i) -> {
			counts.put(rs.getString("category"), rs.getLong("category_total"));
			return new ComparedIssue(rs.getLong("id"), rs.getString("title"), rs.getString("culprit"),
					rs.getString("level"), rs.getString("status"), rs.getString("category"), evidence(rs, "release"),
					evidence(rs, "baseline"));
		}).list();
		return ResponseEntity.ok(new Comparison(version, chosen.version(), totals.get(version),
				totals.get(chosen.version()), offered, counts, issues));
	}

	private static @Nullable Baseline named(List<Baseline> releases, String version) {
		return releases.stream().filter(release -> release.version().equals(version)).findFirst().orElse(null);
	}

	private static @Nullable Baseline firstSeenImmediatelyBefore(@Nullable Baseline release,
			List<Baseline> latestFirst) {
		return release == null ? null
				: latestFirst.stream()
					.filter(candidate -> candidate.firstSeen().isBefore(release.firstSeen()))
					.findFirst()
					.orElse(null);
	}

	private boolean earlierEventsMayBeDeleted(Baseline baseline) {
		DataRetentionSettings.Policy policy = retention.get();
		return policy.enabled()
				&& baseline.firstSeen().isBefore(Instant.now().minus(Duration.ofDays(policy.retentionDays())));
	}

	private Map<String, Evidence> evidenceByRelease(long project, List<String> versions, List<String> environments) {
		StringBuilder sql = new StringBuilder("""
				SELECT s.release, sum(s.event_count) AS release_events, min(s.first_seen) AS release_first_seen,
				       max(s.last_seen) AS release_last_seen
				FROM issue_release_env_stats s
				WHERE s.project_id = ?""");
		List<Object> params = new ArrayList<>(List.of(project));
		QuerySupport.appendInClause(sql, "s.release", versions, params);
		QuerySupport.appendInClause(sql, "s.environment", environments, params);
		sql.append(" GROUP BY s.release");
		Map<String, Evidence> evidence = new LinkedHashMap<>();
		jdbc.sql(sql.toString())
			.params(params)
			.query(rs -> {
				evidence.put(rs.getString("release"), evidence(rs, "release"));
			});
		return evidence;
	}

	private static @Nullable Evidence evidence(ResultSet rs, String prefix) throws SQLException {
		Timestamp firstSeen = rs.getTimestamp(prefix + "_first_seen");
		return firstSeen == null ? null
				: new Evidence(rs.getLong(prefix + "_events"), firstSeen.toInstant(),
						rs.getTimestamp(prefix + "_last_seen").toInstant());
	}

	static SearchQuery buildFirstSeenInEnvironmentsQuery(long project, List<String> environments) {
		StringBuilder sql = new StringBuilder("""
				SELECT f.release, min(f.first_seen) AS first_seen
				FROM release_first_seen f
				WHERE f.project_id = ?""");
		List<Object> params = new ArrayList<>(List.of(project));
		QuerySupport.appendInClause(sql, "f.environment", environments, params);
		sql.append(" GROUP BY f.release ORDER BY first_seen DESC, f.release DESC");
		return new SearchQuery(sql.toString(), params);
	}

	static SearchQuery buildComparisonQuery(long project, String version, String baseline, List<String> environments,
			boolean earlierEventsMayBeDeleted) {
		List<Object> params = new ArrayList<>();
		String onRelease = seenOn(project, version, environments, params);
		String onBaseline = seenOn(project, baseline, environments, params);
		String firstOnRelease = seenOn(project, version, List.of(), params);
		params.add(earlierEventsMayBeDeleted);
		params.add(ISSUES_PER_CATEGORY);
		return new SearchQuery("""
				WITH on_release AS (
				%s
				), on_baseline AS (
				%s
				), first_on_release AS (
				%s
				), compared AS (
				    SELECT i.id, i.title, i.culprit, i.level, i.status,
				           CASE WHEN r.issue_id IS NULL THEN '%s'
				                WHEN b.issue_id IS NOT NULL THEN '%s'
				                WHEN i.first_seen < f.first_seen THEN '%s'
				                WHEN ? THEN '%s'
				                ELSE '%s' END AS category,
				           r.event_count AS release_events, r.first_seen AS release_first_seen,
				           r.last_seen AS release_last_seen,
				           b.event_count AS baseline_events, b.first_seen AS baseline_first_seen,
				           b.last_seen AS baseline_last_seen
				    FROM on_release r
				    FULL JOIN on_baseline b ON b.issue_id = r.issue_id
				    JOIN issue i ON i.id = coalesce(r.issue_id, b.issue_id)
				    LEFT JOIN first_on_release f ON f.issue_id = i.id
				), ranked AS (
				    SELECT c.*, count(*) OVER (PARTITION BY c.category) AS category_total,
				           row_number() OVER (PARTITION BY c.category
				                              ORDER BY coalesce(c.release_events, c.baseline_events) DESC, c.id) AS position
				    FROM compared c
				)
				SELECT * FROM ranked WHERE position <= ? ORDER BY category, position
				""".formatted(onRelease, onBaseline, firstOnRelease, NOT_SEEN, ONGOING, RETURNING,
				NO_EARLIER_EVENTS_RETAINED, NEW), params);
	}

	private static String seenOn(long project, String version, List<String> environments, List<Object> params) {
		StringBuilder sql = new StringBuilder("""
				    SELECT s.issue_id, sum(s.event_count) AS event_count, min(s.first_seen) AS first_seen,
				           max(s.last_seen) AS last_seen
				    FROM issue_release_env_stats s
				    WHERE s.project_id = ? AND s.release = ?""");
		params.add(project);
		params.add(version);
		QuerySupport.appendInClause(sql, "s.environment", environments, params);
		return sql.append(" GROUP BY s.issue_id").toString();
	}

	private List<Release> releases(SearchQuery page, long project, List<String> issueEnvironments) {
		SearchQuery firstSeen = firstSeen(page, project);
		Map<String, Map<String, Instant>> firstSeenByRelease = new LinkedHashMap<>();
		jdbc.sql(firstSeen.sql()).params(firstSeen.params()).query(rs -> {
			firstSeenByRelease.computeIfAbsent(rs.getString("release"), version -> new LinkedHashMap<>())
				.put(rs.getString("environment"), rs.getTimestamp("first_seen").toInstant());
		});
		SearchQuery search = withCounts(page, project, issueEnvironments);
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
		return withCounts(listPage(project), project, List.of());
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

	private static SearchQuery withCounts(SearchQuery page, long project, List<String> issueEnvironments) {
		List<Object> params = new ArrayList<>(page.params());
		params.addAll(List.of(project, project, project));
		StringBuilder inEnvironments = new StringBuilder();
		QuerySupport.appendInClause(inEnvironments, "s.environment", issueEnvironments, params);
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
				    SELECT s.release, count(DISTINCT s.issue_id) AS issue_count
				    FROM issue_release_env_stats s
				    WHERE s.project_id = ? AND s.release IN (SELECT version FROM page)%s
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
				""".formatted(page.sql(), inEnvironments), params);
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
