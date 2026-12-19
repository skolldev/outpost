package dev.outpost.query;

import dev.outpost.auth.UserActions;
import dev.outpost.config.OutpostProperties;
import dev.outpost.ingest.IngestAuthenticator;
import dev.outpost.pipeline.EventIssueLock;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/internal/projects")
public class ProjectController {

	public record Project(long id, String slug, String name, String platform, Instant createdAt) {
	}

	public record Key(long id, long projectId, String publicKey, boolean isActive, Instant createdAt, String dsn,
			String otlpEndpoint) {
	}

	public record ProjectRequest(String slug, String name, String platform) {
	}

	private static final SecureRandom RANDOM = new SecureRandom();

	private static final int MAX_NAME_LENGTH = 64;

	private static final String SLUG_CONSTRAINT = "project_slug_key";

	private static final String NAME_CONSTRAINT = "project_name_key";

	private final JdbcClient jdbc;
	private final OutpostProperties properties;
	private final TransactionTemplate transaction;
	private final EventIssueLock eventIssueLock;
	private final IngestAuthenticator ingestAuthenticator;
	private final UserActions actions;

	public ProjectController(JdbcClient jdbc, OutpostProperties properties,
			PlatformTransactionManager transactionManager, EventIssueLock eventIssueLock,
			IngestAuthenticator ingestAuthenticator, UserActions actions) {
		this.jdbc = jdbc;
		this.properties = properties;
		this.transaction = new TransactionTemplate(transactionManager);
		this.eventIssueLock = eventIssueLock;
		this.ingestAuthenticator = ingestAuthenticator;
		this.actions = actions;
	}

	@GetMapping
	public List<Project> list() {
		SearchQuery search = buildProjectsByNameQuery();
		return jdbc.sql(search.sql()).params(search.params()).query(this::mapProject).list();
	}

	static SearchQuery buildProjectsByNameQuery() {
		return new SearchQuery("SELECT id, slug, name, platform, created_at FROM project ORDER BY lower(name), id",
				List.of());
	}

	static SearchQuery buildProjectListQuery() {
		return new SearchQuery("SELECT id, slug, name, platform, created_at FROM project ORDER BY slug", List.of());
	}

	@PostMapping
	@PreAuthorize("hasRole('ADMIN')")
	public ResponseEntity<?> create(@RequestBody ProjectRequest request, Authentication authentication) {
		if (request.slug() == null || !request.slug().matches("[a-z0-9][a-z0-9-]{0,63}")) {
			return ResponseEntity.badRequest()
				.body(Map.of("detail", "slug must be lowercase alphanumeric with dashes"));
		}
		String name = request.name() == null || request.name().isBlank() ? request.slug() : request.name().strip();
		if (name.length() > MAX_NAME_LENGTH) {
			return nameTooLong();
		}
		Project project;
		try {
			project = jdbc.sql("""
					INSERT INTO project (slug, name, platform) VALUES (?, ?, ?)
					RETURNING id, slug, name, platform, created_at
					""")
				.param(request.slug())
				.param(name)
				.param(request.platform())
				.query(this::mapProject)
				.single();
		}
		catch (DuplicateKeyException e) {
			return conflict(e);
		}
		Key key = createKey(project.id());
		actions.completed(authentication, "project {} created with project key {}", project.id(), key.id());
		return ResponseEntity.status(HttpStatus.CREATED).body(project);
	}

	@PatchMapping("/{id}")
	@PreAuthorize("hasRole('ADMIN')")
	public ResponseEntity<?> update(@PathVariable long id, @RequestBody ProjectRequest request,
			Authentication authentication) {
		String name = request.name() == null ? null : request.name().strip();
		if (name != null && name.isEmpty()) {
			return ResponseEntity.badRequest().body(Map.of("detail", "Name must not be blank.", "field", "name"));
		}
		if (name != null && name.length() > MAX_NAME_LENGTH) {
			return nameTooLong();
		}
		try {
			Optional<Project> updated = jdbc.sql("""
					UPDATE project SET name = COALESCE(?, name), platform = COALESCE(?, platform)
					WHERE id = ? RETURNING id, slug, name, platform, created_at
					""")
				.param(name)
				.param(request.platform())
				.param(id)
				.query(this::mapProject)
				.optional();
			updated.ifPresent(project -> actions.completed(authentication,
					"project {} updated (name sent: {}, platform sent: {})", id, name != null, request.platform() != null));
			return updated.<ResponseEntity<?>>map(ResponseEntity::ok).orElse(ResponseEntity.notFound().build());
		}
		catch (DuplicateKeyException e) {
			return conflict(e);
		}
	}

	private static ResponseEntity<Map<String, String>> conflict(DuplicateKeyException e) {
		if (violates(e, SLUG_CONSTRAINT)) {
			return ResponseEntity.status(HttpStatus.CONFLICT)
				.body(Map.of("detail", "A project with this slug already exists.", "field", "slug"));
		}
		if (violates(e, NAME_CONSTRAINT)) {
			return ResponseEntity.status(HttpStatus.CONFLICT)
				.body(Map.of("detail", "A project with this name already exists.", "field", "name"));
		}
		throw e;
	}

	private static boolean violates(DuplicateKeyException e, String constraint) {
		String message = e.getMostSpecificCause().getMessage();
		return message != null && message.contains("\"" + constraint + "\"");
	}

	private static ResponseEntity<Map<String, String>> nameTooLong() {
		return ResponseEntity.badRequest()
			.body(Map.of("detail", "Name must be at most " + MAX_NAME_LENGTH + " characters.", "field", "name"));
	}

	@DeleteMapping("/{id}")
	@PreAuthorize("hasRole('ADMIN')")
	public ResponseEntity<Void> delete(@PathVariable long id, Authentication authentication) {
		long started = System.nanoTime();
		DeletedRows deleted = Objects.requireNonNull(transaction.execute(status -> deleteProject(id)));
		if (deleted.projects() > 0) {
			ingestAuthenticator.invalidateProjectKeys(id);
			actions.completed(authentication, "project {} deleted with {} events in {} ms", id, deleted.events(),
					Duration.ofNanos(System.nanoTime() - started).toMillis());
		}
		return deleted.projects() > 0 ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
	}

	private record DeletedRows(int events, int projects) {
	}

	private DeletedRows deleteProject(long id) {
		eventIssueLock.acquire(id);
		int events = jdbc.sql("DELETE FROM event WHERE project_id = ?").param(id).update();
		return new DeletedRows(events, jdbc.sql("DELETE FROM project WHERE id = ?").param(id).update());
	}

	@GetMapping("/{id}/environments")
	public List<String> environments(@PathVariable long id) {
		SearchQuery search = buildEnvironmentsQuery(List.of(id));
		return jdbc.sql(search.sql()).params(search.params()).query((rs, row) -> rs.getString("name")).list();
	}

	static SearchQuery buildEnvironmentsQuery(List<Long> project) {
		StringBuilder sql = new StringBuilder("SELECT project_id, name FROM environment WHERE 1=1");
		List<Object> params = new ArrayList<>();
		QuerySupport.appendInClause(sql, "project_id", project, params);
		sql.append(" ORDER BY project_id, name");
		return new SearchQuery(sql.toString(), params);
	}

	@GetMapping("/environments")
	public List<String> environmentIntersection(@RequestParam(required = false) List<Long> project) {
		SearchQuery search = buildSharedEnvironmentNamesQuery(project);
		return jdbc.sql(search.sql()).params(search.params()).query(String.class).list();
	}

	static SearchQuery buildSharedEnvironmentNamesQuery(List<Long> project) {
		if (project == null || project.isEmpty()) {
			return new SearchQuery("""
					SELECT name FROM environment GROUP BY name
					HAVING count(DISTINCT project_id) = (SELECT count(DISTINCT project_id) FROM environment)
					ORDER BY name
					""", List.of());
		}
		String ids = QuerySupport.placeholders(project.size());
		List<Object> params = new ArrayList<>(project);
		params.addAll(project);
		return new SearchQuery("""
				SELECT name FROM environment WHERE project_id IN (%s) GROUP BY name
				HAVING count(DISTINCT project_id) =
				       (SELECT count(DISTINCT project_id) FROM environment WHERE project_id IN (%s))
				ORDER BY name
				""".formatted(ids, ids), params);
	}

	@GetMapping("/{id}/keys")
	public List<Key> keys(@PathVariable long id) {
		return jdbc.sql("""
				SELECT id, project_id, public_key, is_active, created_at FROM project_key
				WHERE project_id = ? ORDER BY id
				""").param(id).query(this::mapKey).list();
	}

	@PostMapping("/{id}/keys")
	@PreAuthorize("hasRole('ADMIN')")
	public ResponseEntity<Key> addKey(@PathVariable long id, Authentication authentication) {
		Key key = createKey(id);
		actions.completed(authentication, "project key {} created for project {}", key.id(), id);
		return ResponseEntity.status(HttpStatus.CREATED).body(key);
	}

	@PatchMapping("/{id}/keys/{keyId}")
	@PreAuthorize("hasRole('ADMIN')")
	public ResponseEntity<Key> setKeyActive(@PathVariable long id, @PathVariable long keyId,
			@RequestBody Map<String, Boolean> body, Authentication authentication) {
		Boolean active = body.get("is_active");
		if (active == null) {
			return ResponseEntity.badRequest().build();
		}
		var updated = jdbc.sql("""
				UPDATE project_key SET is_active = ? WHERE id = ? AND project_id = ?
				RETURNING id, project_id, public_key, is_active, created_at
				""")
			.param(active)
			.param(keyId)
			.param(id)
			.query(this::mapKey)
			.optional();
		if (updated.isPresent()) {
			ingestAuthenticator.invalidateProjectKeys(id);
			actions.completed(authentication, "project key {} of project {} set to active={}", keyId, id, active);
		}
		return updated
			.map(ResponseEntity::ok)
			.orElse(ResponseEntity.notFound().build());
	}

	private Key createKey(long projectId) {
		byte[] bytes = new byte[16];
		RANDOM.nextBytes(bytes);
		Key key = jdbc.sql("""
				INSERT INTO project_key (project_id, public_key) VALUES (?, ?)
				RETURNING id, project_id, public_key, is_active, created_at
				""").param(projectId).param(HexFormat.of().formatHex(bytes)).query(this::mapKey).single();
		ingestAuthenticator.invalidateProjectKeys(projectId);
		return key;
	}

	private Project mapProject(java.sql.ResultSet rs, int rowNum) throws java.sql.SQLException {
		return new Project(rs.getLong("id"), rs.getString("slug"), rs.getString("name"), rs.getString("platform"),
				rs.getTimestamp("created_at").toInstant());
	}

	private Key mapKey(java.sql.ResultSet rs, int rowNum) throws java.sql.SQLException {
		long projectId = rs.getLong("project_id");
		String publicKey = rs.getString("public_key");
		return new Key(rs.getLong("id"), projectId, publicKey, rs.getBoolean("is_active"),
				rs.getTimestamp("created_at").toInstant(), properties.dsn(publicKey, projectId),
				properties.otlpEndpoint(projectId));
	}
}
