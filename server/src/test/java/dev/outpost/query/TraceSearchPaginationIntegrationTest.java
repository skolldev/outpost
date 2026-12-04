package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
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
class TraceSearchPaginationIntegrationTest {

	private static final int PAGE_SIZE = 50;

	private static final int TRACES = 60;

	private static final int TRACES_SPANNING_3000_TRANSACTIONS = 1_000;

	private static final int OLDEST_TRACES_WITH_ERRORS = 3;

	private static final int NEWEST_TRACE = TRACES;

	private static final int SECONDS_AFTER_EVERY_SEEDED_TRACE = 3_600;

	private static final String LOWER_ID = "00000000-0000-0000-0000-00000000000a";

	private static final String HIGHER_ID = "00000000-0000-0000-0000-00000000000b";

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	final HttpTestClient rest = new HttpTestClient();

	long project;

	long downstream;

	long issue;

	Timestamp base;

	String sessionCookie;

	@BeforeEach
	void setUp() {
		jdbc.sql("DELETE FROM span").update();
		jdbc.sql("DELETE FROM txn").update();
		jdbc.sql("DELETE FROM event").update();
		jdbc.sql("DELETE FROM issue").update();
		jdbc.sql("DELETE FROM project").update();
		project = jdbc.sql("INSERT INTO project (slug, name) VALUES ('traces', 'Traces') RETURNING id")
			.query(Long.class)
			.single();
		downstream = jdbc.sql("INSERT INTO project (slug, name) VALUES ('downstream', 'Downstream') RETURNING id")
			.query(Long.class)
			.single();
		issue = jdbc.sql("""
				INSERT INTO issue (project_id, fingerprint, title, first_seen, last_seen)
				VALUES (?, 'fp', 'boom', now(), now()) RETURNING id
				""").param(project).query(Long.class).single();
		Instant start = Instant.now().minus(3, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS);
		partitions.ensurePartition(PartitionManager.TXN, start);
		partitions.ensurePartition(PartitionManager.EVENT, start);
		base = Timestamp.from(start);
		sessionCookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	@Test
	void everyTraceIsListedOnceByItsRootNewestFirstAcrossPages() {
		seedTracesWhoseRootStartsBetweenTwoContinuations(TRACES);

		List<List<Map<String, Object>>> pages = walk("");

		assertListsEveryTraceOnceNewestFirstBy("root", pages);
	}

	@Test
	void candidatesThatTieAreRepresentedByTheLowerIdWithAndWithoutTheErrorFilter() {
		insertTransaction(HIGHER_ID, traceId(1), "aaaa000000000002", "ffff000000000001", 0);
		insertTransaction(LOWER_ID, traceId(1), "aaaa000000000001", "ffff000000000001", 0);
		insertError(traceId(1));

		assertThat(search("")).extracting(row -> row.get("id")).containsExactly(LOWER_ID);
		assertThat(search("has_errors=true")).extracting(row -> row.get("id")).containsExactly(LOWER_ID);
	}

	@Test
	void errorTracesAreListedOnceByTheirRootNewestFirstAcrossPages() {
		seedTracesWhoseRootStartsBetweenTwoContinuations(TRACES);
		seedAnErrorForEachOfTheFirst(TRACES);

		List<List<Map<String, Object>>> pages = walk("has_errors=true");

		assertListsEveryTraceOnceNewestFirstBy("root", pages);
	}

	@Test
	void aProjectFilterListsEachTraceByItsEarliestContinuationInThatProject() {
		seedTracesWhoseRootStartsBetweenTwoContinuations(TRACES);
		seedAnErrorForEachOfTheFirst(TRACES);

		assertListsEveryTraceOnceNewestFirstBy("continuation-0", walk("project=" + downstream));
		assertListsEveryTraceOnceNewestFirstBy("continuation-0", walk("has_errors=true&project=" + downstream));
	}

	@Test
	void candidatesThatTieAreRepresentedByTheLowerIdOnAnErrorPageTheNewestTransactionsFill() {
		seedTracesWhoseRootStartsBetweenTwoContinuations(TRACES);
		insertTransaction(HIGHER_ID, traceId(NEWEST_TRACE), "aaaa000000000002", "ffff000000000001",
				SECONDS_AFTER_EVERY_SEEDED_TRACE);
		insertTransaction(LOWER_ID, traceId(NEWEST_TRACE), "aaaa000000000001", "ffff000000000001",
				SECONDS_AFTER_EVERY_SEEDED_TRACE);
		seedAnErrorForEachOfTheFirst(NEWEST_TRACE + 1);

		List<Map<String, Object>> page = search("has_errors=true");

		assertThat(page).hasSize(PAGE_SIZE);
		assertThat(page.get(0).get("id")).isEqualTo(LOWER_ID);
	}

	@Test
	void errorTracesOlderThanThousandsOfErrorFreeTransactionsAreStillFound() {
		seedTracesWhoseRootStartsBetweenTwoContinuations(TRACES_SPANNING_3000_TRANSACTIONS);
		seedAnErrorForEachOfTheFirst(OLDEST_TRACES_WITH_ERRORS);

		List<Map<String, Object>> found = search("has_errors=true");

		assertThat(found).extracting(row -> row.get("trace_id")).containsExactly(traceId(2), traceId(1), traceId(0));
		assertThat(found).extracting(row -> row.get("error_count")).containsOnly(1);
	}

	@Test
	void aPageTheNewestTransactionsFillExactlyStillLeadsToOlderErrorTraces() {
		seedTracesWhoseRootStartsBetweenTwoContinuations(TRACES_SPANNING_3000_TRANSACTIONS);
		seedAnErrorForEachOfTheFirst(OLDEST_TRACES_WITH_ERRORS);
		seedAnErrorForEachTraceFrom(TRACES_SPANNING_3000_TRANSACTIONS - PAGE_SIZE);

		List<List<Map<String, Object>>> pages = walk("has_errors=true");

		assertThat(pages).extracting(List::size).containsExactly(PAGE_SIZE, OLDEST_TRACES_WITH_ERRORS);
		assertThat(pages.get(1)).extracting(row -> row.get("trace_id"))
			.containsExactly(traceId(2), traceId(1), traceId(0));
	}

	private void assertListsEveryTraceOnceNewestFirstBy(String name, List<List<Map<String, Object>>> pages) {
		assertThat(pages).extracting(List::size).containsExactly(PAGE_SIZE, TRACES - PAGE_SIZE);
		List<Map<String, Object>> listed = pages.stream().flatMap(List::stream).toList();
		assertThat(listed).extracting(row -> row.get("name")).containsOnly(name);
		assertThat(listed).extracting(row -> row.get("trace_id"))
			.containsExactlyElementsOf(IntStream.range(0, TRACES).map(i -> TRACES - 1 - i).mapToObj(this::traceId).toList());
	}

	private void seedTracesWhoseRootStartsBetweenTwoContinuations(int traces) {
		jdbc.sql("""
				INSERT INTO txn (id, project_id, environment, trace_id, span_id, parent_span_id, name, op,
				                 start_ts, end_ts, duration_ms, status)
				SELECT gen_random_uuid(), CASE WHEN part = 1 THEN :project ELSE :downstream END, 'prod',
				       lpad(to_hex(tr), 32, '0'), lpad(to_hex(tr * 10 + part), 16, '0'),
				       CASE WHEN part <> 1 THEN lpad(to_hex(tr * 10 + 1), 16, '0') END,
				       CASE WHEN part = 1 THEN 'root' ELSE 'continuation-' || part END, 'http.server',
				       started, started + interval '120 milliseconds', 120, 'ok'
				FROM generate_series(0, :traces - 1) tr
				CROSS JOIN generate_series(0, 2) part
				CROSS JOIN LATERAL (
				    SELECT CAST(:base AS timestamptz) + make_interval(secs => tr * 10 + part) AS started
				) clock
				""")
			.param("project", project)
			.param("downstream", downstream)
			.param("traces", traces)
			.param("base", base)
			.update();
	}

	private void seedAnErrorForEachOfTheFirst(int traces) {
		seedAnErrorForEachTraceBetween(0, traces);
	}

	private void seedAnErrorForEachTraceFrom(int firstTrace) {
		seedAnErrorForEachTraceBetween(firstTrace, Integer.MAX_VALUE);
	}

	private void seedAnErrorForEachTraceBetween(int firstTrace, int endTrace) {
		jdbc.sql("""
				INSERT INTO event (id, project_id, issue_id, environment, "timestamp", trace_id, level,
				                   message, exception_type, data)
				SELECT gen_random_uuid(), :project, :issue, 'prod', CAST(:base AS timestamptz), trace_id,
				       'error', 'boom', 'Boom', CAST('{}' AS jsonb)
				FROM (SELECT DISTINCT trace_id FROM txn) traces
				WHERE trace_id >= lpad(to_hex(CAST(:first AS int)), 32, '0')
				  AND trace_id < lpad(to_hex(CAST(:end AS int)), 32, '0')
				""")
			.param("project", project)
			.param("issue", issue)
			.param("base", base)
			.param("first", firstTrace)
			.param("end", endTrace)
			.update();
	}

	private void insertTransaction(String id, String traceId, String spanId, String parentSpanId,
			int secondsAfterBase) {
		jdbc.sql("""
				INSERT INTO txn (id, project_id, environment, trace_id, span_id, parent_span_id, name, op,
				                 start_ts, end_ts, duration_ms, status)
				VALUES (CAST(:id AS uuid), :project, 'prod', :trace, :span, :parent, 'continuation', 'http.server',
				        CAST(:base AS timestamptz) + make_interval(secs => :seconds),
				        CAST(:base AS timestamptz) + make_interval(secs => :seconds + 1), 1000, 'ok')
				""")
			.param("id", id)
			.param("project", project)
			.param("trace", traceId)
			.param("span", spanId)
			.param("parent", parentSpanId)
			.param("base", base)
			.param("seconds", secondsAfterBase)
			.update();
	}

	private void insertError(String traceId) {
		jdbc.sql("""
				INSERT INTO event (id, project_id, issue_id, environment, "timestamp", trace_id, level,
				                   message, exception_type, data)
				VALUES (gen_random_uuid(), :project, :issue, 'prod', :base, :trace, 'error', 'boom', 'Boom',
				        CAST('{}' AS jsonb))
				""").param("project", project).param("issue", issue).param("base", base).param("trace", traceId).update();
	}

	private String traceId(int trace) {
		return "%032x".formatted(trace);
	}

	private List<List<Map<String, Object>>> walk(String filter) {
		List<List<Map<String, Object>>> pages = new ArrayList<>();
		String cursor = null;
		do {
			Map<String, Object> body = getJson(filter + (cursor == null ? "" : "&cursor=" + cursor));
			pages.add(cast(body.get("traces")));
			cursor = (String) body.get("next_cursor");
		}
		while (cursor != null && pages.size() < 10);
		return pages;
	}

	private List<Map<String, Object>> search(String filter) {
		return cast(getJson(filter).get("traces"));
	}

	private Map<String, Object> getJson(String filter) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, sessionCookie);
		ResponseEntity<Map> response = rest.exchange("http://localhost:" + port + "/api/internal/traces?" + filter,
				HttpMethod.GET, new HttpEntity<>(headers), Map.class);
		assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
		return cast(response.getBody());
	}

	@SuppressWarnings("unchecked")
	private <T> T cast(Object value) {
		return (T) value;
	}

}
