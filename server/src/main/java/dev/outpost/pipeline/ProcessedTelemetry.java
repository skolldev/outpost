package dev.outpost.pipeline;

public interface ProcessedTelemetry {

	long projectId();

	String environment();

	String release();
}
