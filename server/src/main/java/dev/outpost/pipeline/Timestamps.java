package dev.outpost.pipeline;

import tools.jackson.databind.JsonNode;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;

final class Timestamps {

	private static final Duration MAX_PAST_SKEW = Duration.ofDays(30);
	private static final Duration MAX_FUTURE_SKEW = Duration.ofHours(1);

	private Timestamps() {
	}

	static Instant parse(JsonNode timestamp) {
		if (timestamp == null) {
			return null;
		}
		if (timestamp.isNumber()) {
			double seconds = timestamp.asDouble();
			return Instant.ofEpochMilli(Math.round(seconds * 1000));
		}
		try {
			return Instant.parse(timestamp.asString());
		}
		catch (DateTimeParseException e) {
			try {
				return OffsetDateTime.parse(timestamp.asString()).toInstant();
			}
			catch (DateTimeParseException e2) {
				return null;
			}
		}
	}

	static Instant clamp(Instant timestamp, Instant receivedAt) {
		if (timestamp == null || timestamp.isBefore(receivedAt.minus(MAX_PAST_SKEW))
				|| timestamp.isAfter(receivedAt.plus(MAX_FUTURE_SKEW))) {
			return receivedAt.truncatedTo(ChronoUnit.MICROS);
		}
		return timestamp.truncatedTo(ChronoUnit.MICROS);
	}
}
