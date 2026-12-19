package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.nio.file.Path;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

@ExtendWith(OutputCaptureExtension.class)
class IngestQueueTest {

	private final IngestQueue queue = new IngestQueue(10, new IngestMetrics(new SimpleMeterRegistry()),
			mock(EnvelopeSpool.class));

	@Test
	void anOverloadIsOneLineWhenItStartsAndOneWhenAFifthOfTheQueueIsFree(CapturedOutput output)
			throws InterruptedException {
		for (int i = 0; i < 13; i++) {
			queue.offer(new QueuedEnvelope(1, Instant.now(), new SpoolFile(Path.of("a.spool"), false)));
		}
		queue.nextBatch(1, 0);

		assertThat(output).containsOnlyOnce("ingest queue full at 10 envelopes, answering 429")
			.doesNotContain("accepting again");

		queue.nextBatch(1, 0);
		queue.nextBatch(1, 0);

		assertThat(output).containsOnlyOnce("ingest queue accepting again after 0s, 3 requests rejected");
	}
}
