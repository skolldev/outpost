package dev.outpost.query;

import org.springframework.dao.QueryTimeoutException;

class StatementTimeoutException extends QueryTimeoutException {

	private final int limitSeconds;

	StatementTimeoutException(int limitSeconds, Throwable cause) {
		super("A Tool's statement was cancelled after " + limitSeconds + " seconds", cause);
		this.limitSeconds = limitSeconds;
	}

	int limitSeconds() {
		return limitSeconds;
	}

}
