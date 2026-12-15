package dev.outpost.query;

import org.jspecify.annotations.Nullable;

public record BoundedCount(@Nullable Long matched, @Nullable Long matchedAtLeast) {

	static final long CEILING = 10_000;

	public static String of(String rows) {
		return "SELECT count(*) FROM (" + rows + " LIMIT " + (CEILING + 1) + ") matching";
	}

	static BoundedCount of(long counted) {
		return counted > CEILING ? new BoundedCount(null, CEILING) : new BoundedCount(counted, null);
	}

}
