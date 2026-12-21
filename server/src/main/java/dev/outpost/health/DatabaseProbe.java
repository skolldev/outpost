package dev.outpost.health;

import dev.outpost.logging.LogThrottle;
import java.time.Duration;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
public class DatabaseProbe {

	private static final Logger log = LoggerFactory.getLogger(DatabaseProbe.class);
	private static final Duration ANSWERS_WITHIN = Duration.ofSeconds(5);

	private final LogThrottle failures = new LogThrottle(Duration.ofMinutes(10));
	private final JdbcClient jdbc;
	private final Duration answersWithin;

	@Autowired
	public DatabaseProbe(JdbcClient jdbc) {
		this(jdbc, ANSWERS_WITHIN);
	}

	DatabaseProbe(JdbcClient jdbc, Duration answersWithin) {
		this.jdbc = jdbc;
		this.answersWithin = answersWithin;
	}

	public boolean reachable() {
		FutureTask<Integer> answer = new FutureTask<>(() -> jdbc.sql("SELECT 1").query(Integer.class).single());
		Thread.ofVirtual().name("health-database-probe").start(answer);
		try {
			return Integer.valueOf(1).equals(answer.get(answersWithin.toMillis(), TimeUnit.MILLISECONDS));
		}
		catch (TimeoutException waitingForAConnectionOrAnAnswer) {
			answer.cancel(true);
			warn(waitingForAConnectionOrAnAnswer);
		}
		catch (ExecutionException e) {
			warn(e.getCause());
		}
		catch (InterruptedException e) {
			answer.cancel(true);
			Thread.currentThread().interrupt();
		}
		return false;
	}

	private void warn(Throwable cause) {
		failures.suppressedSinceLastLine("database")
			.ifPresent(suppressed -> log.warn(
					"the system health page could not reach the database within {} ms ({} similar lines suppressed)",
					answersWithin.toMillis(), suppressed, cause));
	}
}
