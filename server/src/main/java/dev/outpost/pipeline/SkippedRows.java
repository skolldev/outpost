package dev.outpost.pipeline;

import dev.outpost.ingest.IngestMetrics;
import dev.outpost.logging.LogThrottle;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

final class SkippedRows {

	private static final Logger log = LoggerFactory.getLogger(SkippedRows.class);

	private static final LogThrottle THROTTLE = new LogThrottle(Duration.ofMinutes(1));

	private record Source(long projectId, IngestMetrics.Signal signal) {
	}

	private final Source source;

	private int skipped;

	private RuntimeException firstFailure;

	SkippedRows(long projectId, IngestMetrics.Signal signal) {
		this.source = new Source(projectId, signal);
	}

	void notAnObject() {
		skipped++;
	}

	void failed(RuntimeException failure) {
		skipped++;
		if (firstFailure == null) {
			firstFailure = failure;
		}
	}

	void report(int kept) {
		if (skipped == 0) {
			return;
		}
		THROTTLE.suppressedSinceLastLine(source)
			.ifPresent(suppressed -> log.warn(
					"skipped {} of {} {} rows in one item for project {}, first reason: {} ({} similar lines suppressed)",
					skipped, skipped + kept, source.signal().tag(), source.projectId(),
					firstFailure == null ? "not an object" : PayloadSafeFailure.describe(firstFailure), suppressed));
	}
}
