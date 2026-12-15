package dev.outpost.query;

import org.springframework.dao.QueryTimeoutException;

class StatementTimeoutException extends QueryTimeoutException {

	StatementTimeoutException(String message) {
		super(message);
	}

}
