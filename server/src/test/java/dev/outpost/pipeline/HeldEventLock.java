package dev.outpost.pipeline;

import org.springframework.jdbc.core.simple.JdbcClient;

public final class HeldEventLock {

	private HeldEventLock() {
	}

	public static void untilTheTransactionEnds(JdbcClient jdbc, long projectId) {
		new EventIssueLock(jdbc).acquire(projectId);
	}
}
