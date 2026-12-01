package dev.outpost.ingest;

import java.time.Instant;

public record QueuedEnvelope(long projectId, Instant receivedAt, SpoolFile spoolFile) {
}
