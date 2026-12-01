package dev.outpost.db;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import java.time.Instant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class PartitionBoundsTimeZoneIntegrationTest {

	private static final String PREVIOUS_WEEK = "event_p20300107";
	private static final String NEXT_WEEK = "event_p20300114";
	private static final Instant PREVIOUS_MONDAY = Instant.parse("2030-01-07T00:00:00Z");
	private static final Instant NEXT_MONDAY = Instant.parse("2030-01-14T00:00:00Z");
	private static final Instant MONDAY_AFTER = Instant.parse("2030-01-21T00:00:00Z");

	private record Bounds(Instant from, Instant to) {
	}

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PostgreSQLContainer postgres;

	private SingleConnectionDataSource berlinSession;

	@BeforeEach
	void openBerlinSession() {
		dropPartitions();
		berlinSession = new SingleConnectionDataSource(postgres.getJdbcUrl(), postgres.getUsername(),
				postgres.getPassword(), true);
		JdbcClient.create(berlinSession).sql("SET TIME ZONE 'Europe/Berlin'").update();
	}

	@AfterEach
	void closeBerlinSession() {
		berlinSession.close();
		dropPartitions();
	}

	@Test
	void partitionCreatedFromANonUtcSessionAdjoinsTheUtcBoundedWeekBeforeIt() {
		jdbc.sql("CREATE TABLE %s PARTITION OF event FOR VALUES FROM ('2030-01-07 00:00:00+00') TO ('2030-01-14 00:00:00+00')"
			.formatted(PREVIOUS_WEEK)).update();
		PartitionManager partitions = new PartitionManager(JdbcClient.create(berlinSession),
				new DataSourceTransactionManager(berlinSession));

		partitions.ensurePartition(PartitionManager.EVENT, NEXT_MONDAY);

		assertThat(boundsOf(PREVIOUS_WEEK)).isEqualTo(new Bounds(PREVIOUS_MONDAY, NEXT_MONDAY));
		assertThat(boundsOf(NEXT_WEEK)).isEqualTo(new Bounds(NEXT_MONDAY, MONDAY_AFTER));
	}

	@Test
	void partitionCreatedFromANonUtcSessionStartsOnUtcMondayMidnight() {
		PartitionManager partitions = new PartitionManager(JdbcClient.create(berlinSession),
				new DataSourceTransactionManager(berlinSession));

		partitions.ensurePartition(PartitionManager.EVENT, NEXT_MONDAY.plusSeconds(3 * 86_400));

		assertThat(boundsOf(NEXT_WEEK)).isEqualTo(new Bounds(NEXT_MONDAY, MONDAY_AFTER));
	}

	private Bounds boundsOf(String partition) {
		return jdbc.sql("""
				SELECT bound[1]::timestamptz, bound[2]::timestamptz
				FROM (
					SELECT regexp_match(pg_get_expr(c.relpartbound, c.oid), $$FROM \\('(.+)'\\) TO \\('(.+)'\\)$$) AS bound
					FROM pg_class c
					WHERE c.relname = ?
				) b
				""").param(partition)
			.query((rs, i) -> new Bounds(rs.getTimestamp(1).toInstant(), rs.getTimestamp(2).toInstant()))
			.single();
	}

	private void dropPartitions() {
		jdbc.sql("DROP TABLE IF EXISTS " + PREVIOUS_WEEK).update();
		jdbc.sql("DROP TABLE IF EXISTS " + NEXT_WEEK).update();
	}
}
