package dev.outpost.health;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;

class StorageProbeTest {

	private static final Instant START = Instant.parse("2026-12-21T12:00:00Z");
	private static final String SIZE = "SELECT pg_database_size(current_database())";

	private final JdbcClient jdbc = mock(JdbcClient.class);
	private final JdbcClient.MappedQuerySpec<Long> databaseBytes = mock();
	private final StorageProbe probe = new StorageProbe(jdbc, mock(PlatformTransactionManager.class));

	@BeforeEach
	void measurable() {
		JdbcClient.StatementSpec size = mock(JdbcClient.StatementSpec.class);
		JdbcClient.StatementSpec partitions = mock(JdbcClient.StatementSpec.class);
		JdbcClient.MappedQuerySpec<Object> none = mock();
		when(jdbc.sql(anyString())).thenReturn(partitions);
		when(jdbc.sql(startsWith("SELECT pg_database_size"))).thenReturn(size);
		when(size.query(Long.class)).thenReturn(databaseBytes);
		when(partitions.query(any(RowMapper.class))).thenReturn(none);
		when(none.list()).thenReturn(List.of());
	}

	@Test
	void waitsFiveMinutesAfterAFailedMeasurementBeforeTryingAgain() {
		when(databaseBytes.single()).thenThrow(new QueryTimeoutException("too slow")).thenReturn(42L);

		assertThat(probe.storage(START)).isNull();
		assertThat(probe.storage(START.plus(Duration.ofMinutes(5)).minusSeconds(1))).isNull();
		verify(jdbc, times(1)).sql(SIZE);

		assertThat(probe.storage(START.plus(Duration.ofMinutes(5))).databaseBytes()).isEqualTo(42);
	}

	@Test
	void keepsTheLastMeasurementForAnHourWhenLaterOnesFail() {
		when(databaseBytes.single()).thenReturn(42L).thenThrow(new QueryTimeoutException("too slow"));
		probe.storage(START);

		assertThat(probe.storage(START.plus(Duration.ofMinutes(59))).measuredAt()).isEqualTo(START);
		assertThat(probe.storage(START.plus(Duration.ofMinutes(60)))).isNull();
		verify(jdbc, times(2)).sql(SIZE);
	}
}
