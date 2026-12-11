package dev.outpost.ingest;

import java.time.Instant;

public record QueuedEnvelope(long projectId, Instant receivedAt, SpoolFile spoolFile, Format format) {

	public enum Format {

		SENTRY_ENVELOPE(null, null),
		OTLP_LOGS_PROTOBUF(IngestMetrics.Signal.LOG, OtlpEncoding.PROTOBUF),
		OTLP_LOGS_JSON(IngestMetrics.Signal.LOG, OtlpEncoding.JSON),
		OTLP_TRACES_PROTOBUF(IngestMetrics.Signal.SPAN, OtlpEncoding.PROTOBUF),
		OTLP_TRACES_JSON(IngestMetrics.Signal.SPAN, OtlpEncoding.JSON);

		private final IngestMetrics.Signal signal;

		private final OtlpEncoding encoding;

		Format(IngestMetrics.Signal signal, OtlpEncoding encoding) {
			this.signal = signal;
			this.encoding = encoding;
		}

		public IngestMetrics.Signal signal() {
			return signal;
		}

		public OtlpEncoding encoding() {
			return encoding;
		}

		static Format otlp(IngestMetrics.Signal signal, OtlpEncoding encoding) {
			for (Format format : values()) {
				if (format.signal == signal && format.encoding == encoding) {
					return format;
				}
			}
			throw new IllegalArgumentException("no OTLP format for " + signal + " " + encoding);
		}

	}

	public QueuedEnvelope(long projectId, Instant receivedAt, SpoolFile spoolFile) {
		this(projectId, receivedAt, spoolFile, Format.SENTRY_ENVELOPE);
	}
}
