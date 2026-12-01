package dev.outpost.query;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import dev.outpost.support.PlanFacts;
import dev.outpost.support.TelemetrySeeder;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE, properties = {
		"outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class TraceSearchPerformanceTest {

	private static final long MAX_SHARED_BUFFER_HITS = 50_000;

	private static final int TRANSACTIONS = 5_000;

	private static final int TXNS_PER_TRACE = 4;

	private static final String ONE_ROW_PER_TRANSACTION_IN_START_ORDER = """
			FROM generate_series(0, :traces - 1) tr
			CROSS JOIN generate_series(0, :perTrace - 1) j
			CROSS JOIN LATERAL (
			    SELECT CAST(:base AS timestamptz) + make_interval(secs => tr * :perTrace + j) AS started
			) clock
			ORDER BY tr, j
			""";

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	@BeforeAll
	void seed() {
		new TelemetrySeeder(jdbc, partitions).clear();

		long project = jdbc.sql("INSERT INTO project (slug, name) VALUES ('perf', 'Perf') RETURNING id")
			.query(Long.class)
			.single();
		long issue = jdbc.sql("""
				INSERT INTO issue (project_id, fingerprint, title, first_seen, last_seen)
				VALUES (?, 'fp', 'boom', now(), now()) RETURNING id
				""").param(project).query(Long.class).single();

		Timestamp base = Timestamp.from(Instant.now().minus(2, ChronoUnit.DAYS));
		int traces = TRANSACTIONS / TXNS_PER_TRACE;
		jdbc.sql("""
				INSERT INTO txn (id, project_id, environment, release, trace_id, span_id, parent_span_id,
				                 name, op, start_ts, end_ts, duration_ms, status)
				SELECT gen_random_uuid(), :project, 'prod', 'r@1', lpad(to_hex(tr), 32, '0'),
				       lpad(to_hex(tr * 10 + j), 16, '0'),
				       CASE WHEN j > 0 THEN lpad(to_hex(tr * 10), 16, '0') END,
				       'GET /trace/' || tr, 'http.server', started, started + interval '120 milliseconds', 120, 'ok'
				""" + ONE_ROW_PER_TRANSACTION_IN_START_ORDER)
			.param("project", project)
			.param("base", base)
			.param("traces", traces)
			.param("perTrace", TXNS_PER_TRACE)
			.update();
		jdbc.sql("""
				INSERT INTO span (id, txn_id, project_id, trace_id, span_id, parent_span_id, op, description,
				                  start_ts, end_ts, duration_ms, status)
				SELECT gen_random_uuid(), gen_random_uuid(), :project, lpad(to_hex(tr), 32, '0'),
				       lpad(to_hex(tr * 100 + j), 16, '0'), lpad(to_hex(tr * 10 + j), 16, '0'),
				       'db.sql.query', 'SELECT 1', started + interval '10 milliseconds',
				       started + interval '50 milliseconds', 40, 'ok'
				""" + ONE_ROW_PER_TRANSACTION_IN_START_ORDER)
			.param("project", project)
			.param("base", base)
			.param("traces", traces)
			.param("perTrace", TXNS_PER_TRACE)
			.update();
		jdbc.sql("""
				INSERT INTO event (id, project_id, issue_id, environment, "timestamp", trace_id, level,
				                   message, exception_type, data)
				SELECT gen_random_uuid(), :project, :issue, 'prod',
				       CAST(:base AS timestamptz) + make_interval(secs => tr), lpad(to_hex(tr), 32, '0'),
				       'error', 'boom', 'Boom', CAST('{}' AS jsonb)
				FROM generate_series(0, :traces - 1, 4) tr
				ORDER BY tr
				""").param("project", project).param("issue", issue).param("base", base).param("traces", traces).update();
		jdbc.sql("ANALYZE txn, span, event").update();
	}

	@Test
	void defaultSearchStaysUnderBufferCeiling() {
		assertBufferHitsUnderCeiling(searchSql(null));
	}

	@Test
	void hasErrorsSearchStaysUnderBufferCeiling() {
		assertBufferHitsUnderCeiling(searchSql(true));
	}

	private void assertBufferHitsUnderCeiling(QueryPlans.Built search) {
		PlanFacts facts = search.explain(jdbc);

		assertThat(facts.logicalIo())
			.as("shared blocks touched by trace search (regression was ~634k, healthy ~1.8k)%n%s", facts.plan())
			.isLessThan(MAX_SHARED_BUFFER_HITS);
	}

	private QueryPlans.Built searchSql(Boolean hasErrors) {
		return QueryPlans.traceSearch(null, null, null, null, null, null, hasErrors, null, null, null);
	}

}
