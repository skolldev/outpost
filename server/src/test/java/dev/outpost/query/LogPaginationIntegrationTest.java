package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
		"outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class LogPaginationIntegrationTest {

	private static final int PAGE_SIZE = 100;
	private static final int LOG_COUNT = 101;

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	final HttpTestClient rest = new HttpTestClient();

	long project;
	String sessionCookie;
	List<UUID> idsByTimestampDesc = new ArrayList<>();

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM log_record").update();
		jdbc.sql("DELETE FROM project").update();
		project = jdbc.sql("INSERT INTO project (slug, name) VALUES ('pg', 'Pag') RETURNING id").query(Long.class)
			.single();

		Instant base = Instant.parse("2026-07-01T00:00:00Z");
		partitions.ensurePartition(PartitionManager.LOG_RECORD, base);
		List<Object[]> seeded = new ArrayList<>();
		for (int i = 0; i < LOG_COUNT; i++) {
			UUID id = UUID.randomUUID();
			Instant ts = base.plusSeconds(i);
			jdbc.sql("""
					INSERT INTO log_record (id, project_id, environment, "timestamp", level, body)
					VALUES (?, ?, 'prod', ?, 'info', ?)
					""")
				.param(id)
				.param(project)
				.param(java.sql.Timestamp.from(ts))
				.param("line " + i)
				.update();
			seeded.add(new Object[] { id, (long) i });
		}
		idsByTimestampDesc = seeded.stream()
			.sorted((a, b) -> {
				long ta = (long) a[1];
				long tb = (long) b[1];
				return ta != tb ? Long.compare(tb, ta) : ((UUID) b[0]).compareTo((UUID) a[0]);
			})
			.map(r -> (UUID) r[0])
			.toList();

		sessionCookie = login();
	}

	@Test
	void walksBothPagesInTimestampOrderWithoutOverlap() {
		List<UUID> ids = new ArrayList<>();
		String cursor = null;
		int pages = 0;
		int firstPageSize = -1;
		while (pages < 10) {
			String url = "/api/internal/logs?project=" + project + (cursor == null ? "" : "&cursor=" + cursor);
			Map<String, Object> body = getJson(url);
			List<Map<String, Object>> rows = cast(body.get("logs"));
			if (firstPageSize < 0) {
				firstPageSize = rows.size();
			}
			for (Map<String, Object> row : rows) {
				ids.add(UUID.fromString((String) row.get("id")));
			}
			pages++;
			cursor = (String) body.get("next_cursor");
			if (cursor == null) {
				break;
			}
		}
		assertThat(firstPageSize).isEqualTo(PAGE_SIZE);
		assertThat(pages).isEqualTo(2);
		assertThat(ids).doesNotHaveDuplicates();
		assertThat(ids).containsExactlyElementsOf(idsByTimestampDesc);
	}

	@Test
	void secondPageHoldsRemainderAndTerminates() {
		Map<String, Object> page1 = getJson("/api/internal/logs?project=" + project);
		assertThat((List<?>) page1.get("logs")).hasSize(PAGE_SIZE);
		String cursor = (String) page1.get("next_cursor");
		assertThat(cursor).isNotNull();

		Map<String, Object> page2 = getJson("/api/internal/logs?project=" + project + "&cursor=" + cursor);
		assertThat((List<?>) page2.get("logs")).hasSize(LOG_COUNT - PAGE_SIZE);
		assertThat(page2.get("next_cursor")).isNull();
	}

	@Test
	void ascendingOrderWalksOldestFirstAndItsCursorKeepsGoingForward() {
		List<UUID> ids = new ArrayList<>();
		String cursor = null;
		int pages = 0;
		while (pages < 10) {
			String url = "/api/internal/logs?order=asc&project=" + project + (cursor == null ? "" : "&cursor=" + cursor);
			Map<String, Object> body = getJson(url);
			for (Map<String, Object> row : this.<List<Map<String, Object>>>cast(body.get("logs"))) {
				ids.add(UUID.fromString((String) row.get("id")));
			}
			pages++;
			cursor = (String) body.get("next_cursor");
			if (cursor == null) {
				break;
			}
		}
		assertThat(pages).isEqualTo(2);
		assertThat(ids).containsExactlyElementsOf(idsByTimestampDesc.reversed());
	}

	@Test
	void ascendingOrderStartsAtTheWindowsLowerBound() {
		Map<String, Object> body = getJson("/api/internal/logs?order=asc&project=" + project
				+ "&from=2026-07-01T00:00:40Z&to=2026-07-01T00:00:43Z");
		List<Map<String, Object>> rows = cast(body.get("logs"));
		assertThat(rows).extracting(row -> row.get("body")).containsExactly("line 40", "line 41", "line 42");
	}

	@Test
	void descendingIsTheDefaultAndCanBeNamed() {
		Map<String, Object> body = getJson("/api/internal/logs?order=desc&project=" + project);
		List<Map<String, Object>> rows = cast(body.get("logs"));
		assertThat(rows.getFirst().get("id")).isEqualTo(idsByTimestampDesc.getFirst().toString());
	}

	@Test
	void anUnknownOrderIsABadRequestThatNamesTheField() {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<Map> response = rest.exchange(url("/api/internal/logs?order=sideways&project=" + project),
				HttpMethod.GET, new HttpEntity<>(headers), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(response.getBody()).containsEntry("detail", "Order must be asc or desc.").containsEntry("field", "order");
	}

	private String login() {
		return TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	private Map<String, Object> getJson(String path) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<Map> response = rest.exchange(url(path), HttpMethod.GET, new HttpEntity<>(headers), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return cast(response.getBody());
	}

	@SuppressWarnings("unchecked")
	private <T> T cast(Object value) {
		return (T) value;
	}

	private String url(String path) {
		return "http://localhost:" + port + path;
	}
}
