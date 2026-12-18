package dev.outpost.pipeline;

import java.time.Instant;

public interface ProcessedTelemetry {

	long projectId();

	String environment();

	String release();

	Instant timestamp();
}
