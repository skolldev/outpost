package dev.outpost.health;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import org.springframework.jdbc.core.simple.JdbcClient;

class DatabaseProbeTest {

	private final JdbcClient jdbc = mock(JdbcClient.class);
	private final JdbcClient.MappedQuerySpec<Integer> one = mock();

	@Test
	void aDatabaseThatAnswersIsReachable() {
		when(select().single()).thenReturn(1);

		assertThat(new DatabaseProbe(jdbc, Duration.ofSeconds(10)).reachable()).isTrue();
	}

	@Test
	void aRefusedConnectionIsUnreachable() {
		when(select().single()).thenThrow(new CannotGetJdbcConnectionException("connection refused"));

		assertThat(new DatabaseProbe(jdbc, Duration.ofSeconds(10)).reachable()).isFalse();
	}

	@Test
	@Timeout(10)
	void givesUpWaitingForAConnectionAndInterruptsTheWait() throws InterruptedException {
		CountDownLatch interrupted = new CountDownLatch(1);
		when(select().single()).thenAnswer(invocation -> {
			try {
				Thread.sleep(Duration.ofSeconds(30));
			}
			catch (InterruptedException e) {
				interrupted.countDown();
			}
			return 1;
		});

		assertThat(new DatabaseProbe(jdbc, Duration.ofMillis(50)).reachable()).isFalse();
		assertThat(interrupted.await(5, TimeUnit.SECONDS)).isTrue();
	}

	private JdbcClient.MappedQuerySpec<Integer> select() {
		JdbcClient.StatementSpec select = mock(JdbcClient.StatementSpec.class);
		when(jdbc.sql("SELECT 1")).thenReturn(select);
		when(select.query(Integer.class)).thenReturn(one);
		return one;
	}
}
