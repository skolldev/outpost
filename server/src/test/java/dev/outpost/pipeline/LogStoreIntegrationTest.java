package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import dev.outpost.ingest.IngestMetrics;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
		"outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class LogStoreIntegrationTest {

	@Autowired
	JdbcClient jdbc;

	@Autowired
	ObjectMapper mapper;

	private final LogTail tail = mock(LogTail.class);
	private final SimpleMeterRegistry meters = new SimpleMeterRegistry();
	private final Instant now = Instant.now().truncatedTo(ChronoUnit.SECONDS).plusNanos(123456000);
	private long project;
	private LogStore store;

	@BeforeEach
	void setUp(@Autowired JdbcTemplate template, @Autowired PlatformTransactionManager transactions,
			@Autowired PartitionManager partitions) {
		String name = "logs-" + UUID.randomUUID();
		project = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param(name).param(name).query(Long.class).single();
		store = new LogStore(template, transactions, partitions, tail, mapper, new IngestMetrics(meters),
				new TelemetryOrigins(template), new AttributeKeyCatalog(template));
	}

	@Test
	void copiesAllFieldsAcrossWeeksInOneBatch() {
		ProcessedLog first = new ProcessedLog(UUID.randomUUID(), project, "日本", "vβ", now.minus(8, ChronoUnit.DAYS),
				"trace", "span", "warn", 13, "🪵\t\n\\".repeat(20000),
				mapper.readTree("{\"msg\":\"café🪵\",\"nested\":[null,true,42]}"));
		ProcessedLog second = log("prod", "");
		List<ProcessedLog> batch = List.of(first, second);

		store.store(batch);

		verify(tail).publish(batch);
		assertThat(jdbc.sql("""
				SELECT id, project_id, environment, release, "timestamp", trace_id, span_id, level,
				       severity_number, body, attributes FROM log_record WHERE project_id = ? ORDER BY "timestamp"
				""").param(project).query((rs, i) -> new ProcessedLog(rs.getObject(1, UUID.class), rs.getLong(2),
						rs.getString(3), rs.getString(4), rs.getTimestamp(5).toInstant(), rs.getString(6),
						rs.getString(7), rs.getString(8), rs.getObject(9, Integer.class), rs.getString(10),
						mapper.readTree(rs.getString(11)))).list()).isEqualTo(batch);
		assertThat(catalogCount()).isEqualTo(2);
	}

	@Test
	void conflictsWithinTheBatchAndWithStoredRowsKeepTheFirstDelivery() {
		ProcessedLog first = log("prod", "first");
		ProcessedLog second = log("prod", "second");
		ProcessedLog third = log("prod", "third");

		store.store(List.of(first, second, first));
		store.store(List.of(second, third));

		assertThat(bodies()).containsExactlyInAnyOrder("first", "second", "third");
		assertThat(drops()).isZero();
	}

	@Test
	void rollsBackTheBatchAndIsolatesInvalidTextBeforePublishing() {
		ProcessedLog first = log("prod", "first");
		ProcessedLog last = log("prod", "last");

		store.store(List.of(first, log("bad", "invalid\0text"), last));

		assertThat(bodies()).containsExactlyInAnyOrder("first", "last");
		assertThat(jdbc.sql("SELECT name FROM environment WHERE project_id = ?").param(project)
			.query(String.class).list()).containsExactly("prod");
		assertThat(drops()).isEqualTo(1);
		verify(tail).publish(List.of(first));
		verify(tail).publish(List.of(last));
		verifyNoMoreInteractions(tail);
		assertThat(catalogCount()).isEqualTo(2);
	}

	private ProcessedLog log(String environment, String body) {
		return new ProcessedLog(UUID.randomUUID(), project, environment, null, now, null, null, "info", null,
				body, mapper.createObjectNode().put("msg", "hello"));
	}

	private List<String> bodies() {
		return jdbc.sql("SELECT body FROM log_record WHERE project_id = ?").param(project).query(String.class).list();
	}

	private long catalogCount() {
		return jdbc.sql("SELECT record_count FROM log_attribute_key WHERE project_id = ? AND key = 'msg'")
			.param(project).query(Long.class).single();
	}

	private double drops() {
		return meters.get("outpost.ingest.dropped").tag("stage", "store").counter().count();
	}
}
