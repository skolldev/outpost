package dev.outpost.pipeline;

import java.sql.SQLException;

public final class PayloadSafeFailure extends RuntimeException {

	private static final int MAX_CAUSES = 10;

	private PayloadSafeFailure(Throwable original, int causesLeft) {
		super(describe(original), original.getCause() == null || causesLeft == 0 ? null
				: new PayloadSafeFailure(original.getCause(), causesLeft - 1));
		setStackTrace(original.getStackTrace());
	}

	public static PayloadSafeFailure of(Throwable original) {
		return new PayloadSafeFailure(original, MAX_CAUSES);
	}

	public static String describe(Throwable failure) {
		Throwable cause = failure;
		for (int i = 0; i <= MAX_CAUSES && cause != null; i++) {
			if (cause instanceof SQLException sql && sql.getSQLState() != null) {
				return failure.getClass().getSimpleName() + " (SQLState " + sql.getSQLState() + ")";
			}
			cause = cause.getCause();
		}
		return failure.getClass().getSimpleName();
	}
}
