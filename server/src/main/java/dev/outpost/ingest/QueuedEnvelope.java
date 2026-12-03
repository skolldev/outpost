package dev.outpost.ingest;

import java.time.Instant;

public record QueuedEnvelope(long projectId, Instant receivedAt, SpoolFile spoolFile, Format format) {

	public enum Format {

		SENTRY_ENVELOPE, OTLP_LOGS_PROTOBUF, OTLP_LOGS_JSON

	}

	public QueuedEnvelope(long projectId, Instant receivedAt, SpoolFile spoolFile) {
		this(projectId, receivedAt, spoolFile, Format.SENTRY_ENVELOPE);
	}
}
