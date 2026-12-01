package dev.outpost.uptime;

import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Why an Uptime Check failed, as the glossary's Failure Kind. Connect and
 * response timeouts are one value on purpose: the client's fixed connect
 * timeout is longer than most monitors' request timeout, so the request
 * timeout fires first on a hanging connect and the split would mislabel it.
 */
public enum FailureKind {

	DNS("dns"), CONNECTION_REFUSED("connection_refused"), TLS("tls"), TIMEOUT("timeout"),
	HTTP_STATUS("http_status"), OTHER("other");

	private final String wire;

	FailureKind(String wire) {
		this.wire = wire;
	}

	/** The value stored in {@code uptime_check.failure_kind} and sent over the API. */
	@JsonValue
	public String wire() {
		return wire;
	}

	/** {@code null} for a {@code null} column (a success, or a Check from before capture). */
	public static FailureKind fromWire(String wire) {
		if (wire == null) {
			return null;
		}
		for (FailureKind kind : values()) {
			if (kind.wire.equals(wire)) {
				return kind;
			}
		}
		throw new IllegalArgumentException("unknown failure kind: " + wire);
	}
}
