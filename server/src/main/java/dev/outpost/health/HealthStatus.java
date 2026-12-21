package dev.outpost.health;

import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

public enum HealthStatus {

	OK, ATTENTION, PROBLEM, UNAVAILABLE;

	@JsonValue
	public String wire() {
		return name().toLowerCase(Locale.ROOT);
	}

}
