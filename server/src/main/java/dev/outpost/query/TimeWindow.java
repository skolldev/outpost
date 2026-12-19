package dev.outpost.query;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.jspecify.annotations.Nullable;

record TimeWindow(@Nullable Instant from, @Nullable Instant to, boolean clamped) {

	static final TimeWindow ALL_TIME = new TimeWindow(null, null, false);

	static TimeWindow between(@Nullable Instant from, @Nullable Instant to) {
		boolean backwards = from != null && to != null && from.isAfter(to);
		return new TimeWindow(backwards ? to : from, to, false);
	}

	TimeWindow capped(Duration widest) {
		Instant upper = to != null ? to : Instant.now();
		Instant earliest = upper.minus(widest);
		if (from != null && !from.isBefore(earliest)) {
			return new TimeWindow(from.isAfter(upper) ? upper : from, upper, false);
		}
		return new TimeWindow(earliest, upper, true);
	}

	boolean isAllTime() {
		return from == null && to == null;
	}

	boolean contains(Instant at) {
		return (from == null || !at.isBefore(from)) && (to == null || at.isBefore(to));
	}

	void appendTo(StringBuilder sql, String column, List<Object> params) {
		if (from != null) {
			sql.append(" AND ").append(column).append(" >= ?");
			params.add(Timestamp.from(from));
		}
		if (to != null) {
			sql.append(" AND ").append(column).append(" < ?");
			params.add(Timestamp.from(to));
		}
	}
}
