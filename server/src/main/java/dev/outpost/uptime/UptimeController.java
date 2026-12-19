package dev.outpost.uptime;

import dev.outpost.uptime.UptimeProber.ProbeResult;
import dev.outpost.uptime.UptimeStatusService.IncidentHistory;
import dev.outpost.query.KeysetPage.InvalidCursorException;
import dev.outpost.uptime.UptimeStatusService.Monitor;
import dev.outpost.uptime.UptimeStatusService.MonitorOverview;
import dev.outpost.uptime.UptimeStatusService.Overview;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/internal/uptime")
public class UptimeController {

	private static final Logger log = LoggerFactory.getLogger(UptimeController.class);

	private static final Set<Integer> ALLOWED_INTERVALS = Set.of(30, 60, 300, 900, 3600);

	public record MonitorRequest(Long projectId, String environment, String url, Integer intervalSeconds,
			Integer timeoutSeconds) {
	}

	public record TestRequest(String url, Integer timeoutSeconds) {
	}

	public record TestResult(boolean success, Integer statusCode, int latencyMs, String error, FailureKind failureKind,
			String requestedUrl, String finalUrl, String responseExcerpt, Map<String, String> responseHeaders) {
	}

	private final JdbcClient jdbc;
	private final UptimeProber prober;
	private final UptimeStatusService status;

	public UptimeController(JdbcClient jdbc, UptimeProber prober, UptimeStatusService status) {
		this.jdbc = jdbc;
		this.prober = prober;
		this.status = status;
	}

	@GetMapping("/monitors")
	public List<Monitor> list() {
		return status.monitors();
	}

	@PostMapping("/monitors")
	@PreAuthorize("hasRole('ADMIN')")
	public ResponseEntity<?> create(@RequestBody MonitorRequest request) {
		String problem = validate(request);
		if (problem != null) {
			return ResponseEntity.badRequest().body(Map.of("detail", problem));
		}
		boolean projectExists = jdbc.sql("SELECT count(*) FROM project WHERE id = ?")
			.param(request.projectId())
			.query(Long.class)
			.single() > 0;
		if (!projectExists) {
			return ResponseEntity.badRequest().body(Map.of("detail", "project does not exist"));
		}
		long id = jdbc.sql("""
				INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, timeout_seconds)
				VALUES (?, ?, ?, ?, ?) RETURNING id
				""")
			.param(request.projectId())
			.param(request.environment().trim())
			.param(request.url().trim())
			.param(request.intervalSeconds())
			.param(timeoutOrDefault(request))
			.query(Long.class)
			.single();
		log.info("uptime monitor {} created for project {}: every {} s", id, request.projectId(),
				request.intervalSeconds());
		return ResponseEntity.status(HttpStatus.CREATED).body(get(id));
	}

	@PutMapping("/monitors/{id}")
	@PreAuthorize("hasRole('ADMIN')")
	public ResponseEntity<?> update(@PathVariable long id, @RequestBody MonitorRequest request) {
		String problem = validate(request);
		if (problem != null) {
			return ResponseEntity.badRequest().body(Map.of("detail", problem));
		}
		boolean projectExists = jdbc.sql("SELECT count(*) FROM project WHERE id = ?")
			.param(request.projectId())
			.query(Long.class)
			.single() > 0;
		if (!projectExists) {
			return ResponseEntity.badRequest().body(Map.of("detail", "project does not exist"));
		}
		int updated = jdbc.sql("""
				UPDATE uptime_monitor SET project_id = ?, environment = ?, url = ?, interval_seconds = ?, timeout_seconds = ?,
					consecutive_failures = 0, next_check_at = now()
				WHERE id = ?
				""")
			.param(request.projectId())
			.param(request.environment().trim())
			.param(request.url().trim())
			.param(request.intervalSeconds())
			.param(timeoutOrDefault(request))
			.param(id)
			.update();
		if (updated == 0) {
			return ResponseEntity.notFound().build();
		}
		log.info("uptime monitor {} changed: project {}, every {} s", id, request.projectId(),
				request.intervalSeconds());
		return ResponseEntity.ok(get(id));
	}

	@DeleteMapping("/monitors/{id}")
	@PreAuthorize("hasRole('ADMIN')")
	public ResponseEntity<Void> delete(@PathVariable long id) {
		int deleted = jdbc.sql("DELETE FROM uptime_monitor WHERE id = ?").param(id).update();
		if (deleted == 0) {
			return ResponseEntity.notFound().build();
		}
		log.info("uptime monitor {} deleted", id);
		return ResponseEntity.noContent().build();
	}

	@PostMapping("/monitors/test")
	@PreAuthorize("hasRole('ADMIN')")
	public ResponseEntity<?> test(@RequestBody TestRequest request) {
		String problem = UptimeProber.validateUrl(request.url());
		if (problem != null) {
			return ResponseEntity.badRequest().body(Map.of("detail", problem));
		}
		int timeout = request.timeoutSeconds() == null ? 10 : request.timeoutSeconds();
		if (timeout < 1 || timeout > 30) {
			return ResponseEntity.badRequest().body(Map.of("detail", "timeout_seconds must be between 1 and 30"));
		}
		ProbeResult result = prober.probe(request.url().trim(), timeout);
		return ResponseEntity.ok(new TestResult(result.success(), result.statusCode(), result.latencyMs(),
				result.error(), result.failureKind(), result.requestedUrl(), result.finalUrl(),
				result.responseExcerpt(), result.responseHeaders()));
	}

	@GetMapping("/overview")
	public Overview overview(@RequestParam(required = false) List<Long> project,
			@RequestParam(required = false) List<String> environment) {
		return status.overview(project, environment);
	}

	@GetMapping("/monitors/{id}/overview")
	public ResponseEntity<MonitorOverview> monitorOverview(@PathVariable long id) {
		return ResponseEntity.of(status.monitorOverview(id));
	}

	@GetMapping("/monitors/{id}/incidents")
	public ResponseEntity<IncidentHistory> incidents(@PathVariable long id,
			@RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate day) {
		if (status.monitor(id).isEmpty()) {
			return ResponseEntity.notFound().build();
		}
		return ResponseEntity.ok(status.incidents(id, day));
	}

	@GetMapping("/monitors/{id}/failed-checks")
	public ResponseEntity<?> failedChecks(@PathVariable long id,
			@RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate day,
			@RequestParam(name = "incident_id", required = false) Long incidentId,
			@RequestParam(required = false) String cursor) {
		if (status.monitor(id).isEmpty()) {
			return ResponseEntity.notFound().build();
		}
		try {
			return ResponseEntity.ok(status.failedChecks(id, day, incidentId, cursor));
		}
		catch (InvalidCursorException e) {
			return ResponseEntity.badRequest().body(Map.of("detail", "invalid cursor"));
		}
	}

	private Monitor get(long id) {
		return status.monitor(id).orElseThrow();
	}


	private String validate(MonitorRequest request) {
		if (request.projectId() == null) {
			return "project_id is required";
		}
		if (request.environment() == null || request.environment().isBlank()) {
			return "environment is required";
		}
		String urlProblem = UptimeProber.validateUrl(request.url());
		if (urlProblem != null) {
			return urlProblem;
		}
		if (request.intervalSeconds() == null || !ALLOWED_INTERVALS.contains(request.intervalSeconds())) {
			return "interval_seconds must be one of 30, 60, 300, 900, 3600";
		}
		int timeout = timeoutOrDefault(request);
		if (timeout < 1 || timeout > 30) {
			return "timeout_seconds must be between 1 and 30";
		}
		return null;
	}

	private int timeoutOrDefault(MonitorRequest request) {
		return request.timeoutSeconds() == null ? 10 : request.timeoutSeconds();
	}
}
