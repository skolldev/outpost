package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import dev.outpost.ingest.IngestAuthenticator;
import dev.outpost.support.HttpTestClient;
import dev.outpost.support.TestSessions;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
		"outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@ExtendWith(OutputCaptureExtension.class)
class ProjectRemovalIntegrationTest {

	private static final Instant NOW = Instant.now().truncatedTo(ChronoUnit.SECONDS);

	private static final Instant LAST_WEEK = NOW.minus(7, ChronoUnit.DAYS);

	private static final String LEFTOVER_LOG = """
			INSERT INTO log_record (id, project_id, environment, "timestamp", level, body)
			VALUES (gen_random_uuid(), OLD.id, 'prod', now(), 'info', 'late');
			""";

	private static final String LEFTOVER_TRANSACTION = """
			INSERT INTO txn (id, project_id, environment, trace_id, span_id, name, start_ts, end_ts, duration_ms)
			VALUES (gen_random_uuid(), OLD.id, 'prod', 't', 's', 'late', now(), now(), 0);
			""";

	private static final String LEFTOVER_SPAN = """
			INSERT INTO span (id, txn_id, project_id, trace_id, span_id, start_ts, end_ts, duration_ms)
			VALUES (gen_random_uuid(), gen_random_uuid(), OLD.id, 't', 's', now(), now(), 0);
			""";

	@LocalServerPort
	int port;

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	@Autowired
	MeterRegistry meters;

	@Autowired
	IngestAuthenticator authenticator;

	@Autowired
	EventStore events;

	@Autowired
	LogStore logs;

	@Autowired
	TransactionStore transactions;

	@Autowired
	PlatformTransactionManager transactionManager;

	private final HttpTestClient rest = new HttpTestClient();

	private String adminCookie;

	@BeforeEach
	void signIn() {
		adminCookie = TestSessions.login(rest, port, "admin@test.local", "test-password");
	}

	@AfterEach
	void dropTriggers() {
		for (String table : List.of("project", "log_record")) {
			allowDeleting(table);
		}
	}

	@Test
	void deletingAProjectDeletesAllItsTelemetryAndNobodyElses(CapturedOutput output) {
		long removed = projectWithTelemetry();
		long kept = projectWithTelemetry();

		assertThat(delete(removed)).isEqualTo(HttpStatus.NO_CONTENT);

		assertThat(projectExists(removed)).isFalse();
		assertThat(telemetryRows(removed)).containsOnly(0L);
		assertThat(output).contains("project " + removed
				+ " deleted with 2 events, 2 log records, 2 transactions and 3 spans in ");
		assertThat(projectExists(kept)).isTrue();
		assertThat(telemetryRows(kept)).containsExactly(2L, 2L, 2L, 3L);
	}

	@Test
	void deletingAnUnknownProjectIsNotFound() {
		assertThat(delete(Long.MAX_VALUE)).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void telemetryStoredWhileTheProjectIsBeingDeletedIsDeletedToo(CapturedOutput output) {
		long project = projectWithTelemetry();
		beforeDeleting("project", "id", project, LEFTOVER_LOG + LEFTOVER_TRANSACTION + LEFTOVER_SPAN);

		assertThat(delete(project)).isEqualTo(HttpStatus.NO_CONTENT);

		assertThat(telemetryRows(project)).containsOnly(0L);
		assertThat(output).contains("project " + project
				+ " deleted with 2 events, 3 log records, 3 transactions and 4 spans in ");
	}

	@Test
	void anInterruptedDeleteKeepsTheProjectSoItCanBeRepeated() {
		long project = projectWithTelemetry();
		beforeDeleting("project", "id", project, "RAISE EXCEPTION 'interrupted';");

		assertThat(delete(project)).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
		assertThat(projectExists(project)).isTrue();
		assertThat(authenticator.isValidKey(project, keyOf(project))).as("telemetry is accepted again").isTrue();

		allowDeleting("project");
		assertThat(delete(project)).isEqualTo(HttpStatus.NO_CONTENT);
		assertThat(projectExists(project)).isFalse();
		assertThat(telemetryRows(project)).containsOnly(0L);
	}

	@Test
	void aDeleteThatFailedAfterTheProjectWentCanStillBeFinished() {
		long project = project();
		beforeDeleting("project", "id", project, LEFTOVER_LOG);
		beforeDeleting("log_record", "project_id", project, "RAISE EXCEPTION 'interrupted';");

		assertThat(delete(project)).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
		assertThat(projectExists(project)).isFalse();
		assertThat(telemetryRows(project)).containsExactly(0L, 1L, 0L, 0L);

		allowDeleting("log_record");
		assertThat(delete(project)).isEqualTo(HttpStatus.NO_CONTENT);
		assertThat(telemetryRows(project)).containsOnly(0L);
		assertThat(delete(project)).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void leftoversOfSeveralKindsAreFoundWithoutTheirProject() {
		long project = project();
		assertThat(delete(project)).isEqualTo(HttpStatus.NO_CONTENT);

		leaveBehind(project, LEFTOVER_LOG, LEFTOVER_TRANSACTION);
		assertThat(delete(project)).isEqualTo(HttpStatus.NO_CONTENT);
		leaveBehind(project, LEFTOVER_LOG, LEFTOVER_SPAN);
		assertThat(delete(project)).isEqualTo(HttpStatus.NO_CONTENT);

		assertThat(telemetryRows(project)).containsOnly(0L);
	}

	@Test
	void spansOfADeletedProjectAreDroppedWithoutLosingTheRestOfTheBatch() {
		long gone = project();
		long kept = project();
		assertThat(delete(gone)).isEqualTo(HttpStatus.NO_CONTENT);
		double dropped = storeDrops();

		transactions.storeSpans(List.of(span(gone, NOW), span(kept, NOW)));

		assertThat(telemetryRows(gone)).containsOnly(0L);
		assertThat(telemetryRows(kept)).containsExactly(0L, 0L, 0L, 1L);
		assertThat(storeDrops() - dropped).isEqualTo(1);
	}

	@Test
	void aProjectOutlastsTheTelemetryBeingStoredForItSoNoneIsMissed() throws Exception {
		long project = projectWithTelemetry();
		CountDownLatch stored = new CountDownLatch(1);
		CountDownLatch commit = new CountDownLatch(1);
		assertThat(authenticator.isValidKey(project, keyOf(project))).isTrue();
		try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
			CompletableFuture<Void> ingest = CompletableFuture
				.runAsync(() -> new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
					logs.store(List.of(log(project, NOW), log(project, NOW)));
					transactions.storeSpans(List.of(span(project, NOW)));
					stored.countDown();
					await(commit);
				}), executor);
			assertThat(stored.await(5, TimeUnit.SECONDS)).isTrue();
			CompletableFuture<HttpStatusCode> deletion = CompletableFuture.supplyAsync(() -> delete(project), executor);
			try {
				awaitProjectDeleteWaiting();
				assertThat(deletion).isNotDone();
				assertThat(authenticator.isValidKey(project, keyOf(project))).as("telemetry is refused during a delete").isFalse();
			}
			finally {
				commit.countDown();
			}
			ingest.get(5, TimeUnit.SECONDS);
			assertThat(deletion.get(10, TimeUnit.SECONDS)).isEqualTo(HttpStatus.NO_CONTENT);
		}
		assertThat(authenticator.isValidKey(project, keyOf(project))).as("telemetry is refused after a delete").isFalse();
		assertThat(telemetryRows(project)).containsOnly(0L);
	}

	private void awaitProjectDeleteWaiting() {
		Instant deadline = Instant.now().plusSeconds(10);
		while (Instant.now().isBefore(deadline)) {
			if (jdbc.sql("""
					SELECT count(*) FROM pg_stat_activity
					WHERE wait_event_type = 'Lock' AND query LIKE 'DELETE FROM project %'
					""").query(Long.class).single() > 0) {
				return;
			}
			pause();
		}
		throw new AssertionError("the project was deleted while telemetry was being stored for it");
	}

	private static void pause() {
		try {
			Thread.sleep(10);
		}
		catch (InterruptedException e) {
			throw new AssertionError(e);
		}
	}

	private static void await(CountDownLatch latch) {
		try {
			assertThat(latch.await(15, TimeUnit.SECONDS)).isTrue();
		}
		catch (InterruptedException e) {
			throw new AssertionError(e);
		}
	}

	private void beforeDeleting(String table, String column, long value, String statements) {
		jdbc.sql("""
				CREATE FUNCTION before_deleting_%s() RETURNS trigger LANGUAGE plpgsql AS $function$
				BEGIN
				    IF OLD.%s = %d THEN
				        %s
				    END IF;
				    RETURN OLD;
				END
				$function$
				""".formatted(table, column, value, statements)).update();
		jdbc.sql("CREATE TRIGGER removal_test BEFORE DELETE ON %1$s FOR EACH ROW EXECUTE FUNCTION before_deleting_%1$s()"
			.formatted(table)).update();
	}

	private void leaveBehind(long project, String... inserts) {
		for (String insert : inserts) {
			jdbc.sql(insert.replace("OLD.id", Long.toString(project))).update();
		}
	}

	private void allowDeleting(String table) {
		jdbc.sql("DROP FUNCTION IF EXISTS before_deleting_" + table + "() CASCADE").update();
	}

	private long projectWithTelemetry() {
		long project = project();
		events.store(List.of(event(project, LAST_WEEK), event(project, NOW)));
		logs.store(List.of(log(project, LAST_WEEK), log(project, NOW)));
		transactions.store(List.of(transaction(project, LAST_WEEK), transaction(project, NOW)));
		transactions.storeSpans(List.of(span(project, NOW)));
		assertThat(telemetryRows(project)).containsExactly(2L, 2L, 2L, 3L);
		return project;
	}

	private long project() {
		String name = "removal-" + UUID.randomUUID();
		long project = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id").param(name).param(name)
			.query(Long.class).single();
		jdbc.sql("INSERT INTO project_key (project_id, public_key) VALUES (?, ?)").param(project).param(keyOf(project)).update();
		return project;
	}

	private static String keyOf(long project) {
		return "%032x".formatted(project);
	}

	private boolean projectExists(long project) {
		return jdbc.sql("SELECT EXISTS (SELECT 1 FROM project WHERE id = ?)").param(project).query(Boolean.class)
			.single();
	}

	private List<Long> telemetryRows(long project) {
		return PartitionManager.TABLES.stream()
			.map(table -> jdbc.sql("SELECT count(*) FROM " + table + " WHERE project_id = ?").param(project)
				.query(Long.class).single())
			.toList();
	}

	private double storeDrops() {
		return meters.get("outpost.ingest.dropped").tag("stage", "store").counter().count();
	}

	private HttpStatusCode delete(long project) {
		HttpHeaders headers = new HttpHeaders();
		headers.set(HttpHeaders.COOKIE, adminCookie);
		return rest.exchange("http://localhost:" + port + "/api/internal/projects/" + project, HttpMethod.DELETE,
				new HttpEntity<>(headers), String.class).getStatusCode();
	}

	private ProcessedEvent event(long project, Instant at) {
		return new ProcessedEvent(UUID.randomUUID(), project, "prod", "shop@1", at, null, "error", "boom",
				"RuntimeException", "boom", null, "fingerprint", null, "{}", new byte[0], "none");
	}

	private ProcessedLog log(long project, Instant at) {
		return new ProcessedLog(UUID.randomUUID(), project, "prod", "shop@1", at, null, null, "info", null, "body",
				mapper.createObjectNode());
	}

	private ProcessedTransaction transaction(long project, Instant at) {
		UUID id = UUID.randomUUID();
		ProcessedSpan child = new ProcessedSpan(UUID.randomUUID(), id, project, "trace", "child", "root", "db", null, at,
				at, 0, "ok", mapper.createObjectNode());
		return new ProcessedTransaction(id, project, "prod", "shop@1", "trace", "root", null, "GET /", "http", at, at, 0,
				"ok", mapper.createObjectNode(), List.of(child));
	}

	private ProcessedSpan span(long project, Instant at) {
		return new ProcessedSpan(UUID.randomUUID(), UUID.randomUUID(), project, "trace", "streamed", null, "db", null, at,
				at, 0, "ok", mapper.createObjectNode());
	}
}
