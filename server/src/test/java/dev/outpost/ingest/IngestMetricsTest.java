package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.ingest.IngestMetrics.DropStage;
import dev.outpost.ingest.IngestMetrics.Outcome;
import dev.outpost.ingest.IngestMetrics.Signal;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import org.junit.jupiter.api.Test;

class IngestMetricsTest {

	private final IngestMetrics metrics = new IngestMetrics(new SimpleMeterRegistry());

	@Test
	void totalsAddEnvelopeAndOpenTelemetryRequestsByOutcome() {
		metrics.envelope(Outcome.FORBIDDEN);
		metrics.otlpRequest(Signal.LOG, Outcome.FORBIDDEN);
		metrics.otlpRequest(Signal.SPAN, Outcome.FORBIDDEN);
		metrics.otlpRequest(Signal.SPAN, Outcome.REJECTED);

		IngestMetrics.Totals totals = metrics.totals();

		assertThat(totals.requests()).containsEntry(Outcome.FORBIDDEN, 3L)
			.containsEntry(Outcome.REJECTED, 1L)
			.containsEntry(Outcome.ACCEPTED, 0L);
	}

	@Test
	void totalsCountDropsSpoolWriteFailuresAndReapedSpoolFiles() {
		metrics.dropped(DropStage.STORE, 4);
		metrics.spoolWriteFailed();
		metrics.spoolWriteFailed();
		metrics.spoolReaped(3, 4096);

		IngestMetrics.Totals totals = metrics.totals();

		assertThat(totals.dropped()).containsEntry(DropStage.STORE, 4L).containsEntry(DropStage.PIPELINE, 0L);
		assertThat(totals.spoolWriteFailures()).isEqualTo(2);
		assertThat(totals.spoolReapedFiles()).isEqualTo(3);
		assertThat(totals.spoolReapedBytes()).isEqualTo(4096);
	}

	@Test
	void totalsCountAnAcceptedRequestThatCannotBeDecodedAsDroppedNotRejected() {
		metrics.otlpRequest(Signal.LOG, Outcome.MALFORMED);
		metrics.undecodableAfterAccepting(Signal.LOG);
		metrics.undecodableAfterAccepting(Signal.SPAN);

		IngestMetrics.Totals totals = metrics.totals();

		assertThat(totals.requests()).containsEntry(Outcome.MALFORMED, 1L);
		assertThat(totals.dropped()).containsEntry(DropStage.PIPELINE, 2L);
	}

	@Test
	void totalsMinusAnEarlierReadingLeaveWhatHappenedSince() {
		IngestMetrics.Totals later = new IngestMetrics.Totals(Map.of(Outcome.REJECTED, 9L, Outcome.MALFORMED, 4L),
				Map.of(DropStage.PIPELINE, 7L, DropStage.STORE, 5L), 6, 8, 900);
		IngestMetrics.Totals earlier = new IngestMetrics.Totals(Map.of(Outcome.REJECTED, 2L),
				Map.of(DropStage.PIPELINE, 3L, DropStage.STORE, 5L), 1, 2, 300);

		IngestMetrics.Totals since = later.minus(earlier);

		assertThat(since.requests()).containsEntry(Outcome.REJECTED, 7L).containsEntry(Outcome.MALFORMED, 4L);
		assertThat(since.dropped()).containsEntry(DropStage.PIPELINE, 4L).containsEntry(DropStage.STORE, 0L);
		assertThat(since.spoolWriteFailures()).isEqualTo(5);
		assertThat(since.spoolReapedFiles()).isEqualTo(6);
		assertThat(since.spoolReapedBytes()).isEqualTo(600);
	}

	@Test
	void recentQueueWaitCoversOnlySignalsThatWaitedRecently() {
		Instant received = Instant.parse("2026-12-21T10:00:00Z");
		for (int i = 0; i < 20; i++) {
			metrics.queueWait(Signal.ERROR, received, received.plusMillis(40));
		}

		Map<Signal, Duration> p95 = metrics.recentQueueWaitP95();

		assertThat(p95).containsOnlyKeys(Signal.ERROR);
		assertThat(p95.get(Signal.ERROR)).isBetween(Duration.ofMillis(30), Duration.ofMillis(50));
	}
}
