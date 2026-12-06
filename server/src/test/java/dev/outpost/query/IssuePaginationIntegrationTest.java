package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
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
class IssuePaginationIntegrationTest {

	private static final int PAGE_SIZE = 50;
	private static final int ISSUE_COUNT = 51;

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	final HttpTestClient rest = new HttpTestClient();

	long project;
	String sessionCookie;
	List<Long> idsByLastSeenDesc = new ArrayList<>();
	List<Long> idsByCountDesc = new ArrayList<>();
	List<Long> idsByFirstSeenDesc = new ArrayList<>();

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		project = jdbc.sql("INSERT INTO project (slug, name) VALUES ('pg', 'Pag') RETURNING id").query(Long.class)
			.single();

		Instant base = Instant.parse("2026-07-01T00:00:00Z");
		List<long[]> seeded = new ArrayList<>();
		for (int i = 0; i < ISSUE_COUNT; i++) {
			long lastSeenOffset = i;
			long eventCount = ISSUE_COUNT - i;
			long firstSeenOffset = (i * 7L) % ISSUE_COUNT / 3;
			Instant lastSeen = base.plusSeconds(lastSeenOffset);
			long id = jdbc.sql("""
					INSERT INTO issue (project_id, fingerprint, title, first_seen, last_seen, event_count)
					VALUES (?, ?, ?, ?, ?, ?) RETURNING id
					""")
				.param(project)
				.param("fp-" + i)
				.param("boom " + i)
				.param(java.sql.Timestamp.from(base.minusSeconds(ISSUE_COUNT).plusSeconds(firstSeenOffset)))
				.param(java.sql.Timestamp.from(lastSeen))
				.param(eventCount)
				.query(Long.class)
				.single();
			seeded.add(new long[] { id, lastSeenOffset, eventCount, firstSeenOffset });
		}
		idsByLastSeenDesc = seeded.stream()
			.sorted((a, b) -> a[1] != b[1] ? Long.compare(b[1], a[1]) : Long.compare(b[0], a[0]))
			.map(r -> r[0])
			.toList();
		idsByCountDesc = seeded.stream()
			.sorted((a, b) -> a[2] != b[2] ? Long.compare(b[2], a[2]) : Long.compare(b[0], a[0]))
			.map(r -> r[0])
			.toList();
		idsByFirstSeenDesc = seeded.stream()
			.sorted((a, b) -> a[3] != b[3] ? Long.compare(b[3], a[3]) : Long.compare(b[0], a[0]))
			.map(r -> r[0])
			.toList();

		sessionCookie = login();
	}

	@Test
	void defaultSortWalksBothPagesInLastSeenOrder() {
		Walk walk = walkAll("/api/internal/issues?project=" + project, "issues");
		assertThat(walk.firstPageSize).isEqualTo(PAGE_SIZE);
		assertThat(walk.pages).isEqualTo(2);
		assertThat(walk.ids).containsExactlyElementsOf(idsByLastSeenDesc);
	}

	@Test
	void countSortWalksBothPagesInEventCountOrder() {
		Walk walk = walkAll("/api/internal/issues?project=" + project + "&sort=count", "issues");
		assertThat(walk.firstPageSize).isEqualTo(PAGE_SIZE);
		assertThat(walk.pages).isEqualTo(2);
		assertThat(walk.ids).containsExactlyElementsOf(idsByCountDesc);
		assertThat(walk.ids).isNotEqualTo(idsByLastSeenDesc);
	}

	@Test
	void firstSeenSortWalksBothPagesInFirstSeenOrder() {
		Walk walk = walkAll("/api/internal/issues?project=" + project + "&sort=first_seen", "issues");
		assertThat(walk.firstPageSize).isEqualTo(PAGE_SIZE);
		assertThat(walk.pages).isEqualTo(2);
		assertThat(walk.ids).containsExactlyElementsOf(idsByFirstSeenDesc);
		assertThat(walk.ids).isNotEqualTo(idsByLastSeenDesc).isNotEqualTo(idsByCountDesc);
	}

	@Test
	void pagesDoNotOverlapAndAggregatesRideAlong() {
		Map<String, Object> page1 = getJson("/api/internal/issues?project=" + project);
		List<Map<String, Object>> rows = cast(page1.get("issues"));
		assertThat(rows).allSatisfy(row -> {
			assertThat(row).containsKeys("sparkline", "users_affected", "environments");
		});
		String cursor = (String) page1.get("next_cursor");
		assertThat(cursor).isNotNull();

		Map<String, Object> page2 = getJson("/api/internal/issues?project=" + project + "&cursor=" + cursor);
		List<Map<String, Object>> rows2 = cast(page2.get("issues"));
		assertThat(rows2).hasSize(ISSUE_COUNT - PAGE_SIZE);
		assertThat(page2.get("next_cursor")).isNull();
	}

	private record Walk(List<Long> ids, int pages, int firstPageSize) {
	}

	private Walk walkAll(String path, String key) {
		List<Long> ids = new ArrayList<>();
		String cursor = null;
		int pages = 0;
		int firstPageSize = -1;
		while (pages < 10) {
			String url = cursor == null ? path : path + "&cursor=" + cursor;
			Map<String, Object> body = getJson(url);
			List<Map<String, Object>> rows = cast(body.get(key));
			if (firstPageSize < 0) {
				firstPageSize = rows.size();
			}
			for (Map<String, Object> row : rows) {
				ids.add(((Number) row.get("id")).longValue());
			}
			pages++;
			cursor = (String) body.get("next_cursor");
			if (cursor == null) {
				break;
			}
		}
		return new Walk(ids, pages, firstPageSize);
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
