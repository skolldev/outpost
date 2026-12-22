package dev.outpost.pipeline;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class EventIssueLock {

	private static final int LOCK_NAMESPACE = 727_572_058;

	private final JdbcClient jdbc;

	EventIssueLock(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	void acquire(long projectId) {
		jdbc.sql("SELECT pg_advisory_xact_lock(?, ?)")
			.param(LOCK_NAMESPACE)
			.param(Long.hashCode(projectId))
			.query(rs -> {
		});
	}

	boolean tryAcquire(long projectId) {
		return jdbc.sql("SELECT pg_try_advisory_xact_lock(?, ?)")
			.param(LOCK_NAMESPACE)
			.param(Long.hashCode(projectId))
			.query(Boolean.class)
			.single();
	}
}
