package dev.outpost.uptime;

import com.fasterxml.jackson.annotation.JsonValue;

public enum FailureKind {

	DNS("dns"), CONNECTION_REFUSED("connection_refused"), TLS("tls"), TIMEOUT("timeout"),
	HTTP_STATUS("http_status"), OTHER("other");

	private final String wire;

	FailureKind(String wire) {
		this.wire = wire;
	}

	@JsonValue
	public String wire() {
		return wire;
	}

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
