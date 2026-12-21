package dev.outpost.ingest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

@ExtendWith(OutputCaptureExtension.class)
class IngestWatchdogTest {

	private final AtomicLong now = new AtomicLong(Duration.ofHours(5).toNanos());

	private final IngestWorkers workers = mock(IngestWorkers.class);

	private final IngestQueue queue = mock(IngestQueue.class);

	private final IngestWatchdog watchdog = new IngestWatchdog(workers, queue, now::get);

	@BeforeEach
	void oneOfTwoWorkersIsAlive() {
		when(workers.aliveWorkers()).thenReturn(1);
		when(workers.workerCount()).thenReturn(2);
	}

	@Test
	void reportsAStallOnceAndThenItsEnd(CapturedOutput output) {
		when(queue.outstanding()).thenReturn(7);
		checkAfterSeconds(59);
		assertThat(output).doesNotContain("ingest stalled");

		checkAfterSeconds(1);
		checkAfterSeconds(60);

		assertThat(output.getOut().lines().filter(line -> line.contains("ingest stalled"))).singleElement()
			.asString()
			.contains("ERROR", "1 of 2 workers alive, 7 envelopes outstanding, nothing stored for 60s");
		when(workers.progress()).thenReturn(1L);
		checkAfterSeconds(15);
		checkAfterSeconds(15);
		assertThat(output).containsOnlyOnce("ingest is making progress again after 135s");
	}

	@Test
	void anIdleIngestThatReceivesAnEnvelopeIsNotStalled(CapturedOutput output) {
		checkAfterSeconds(3600);
		when(queue.outstanding()).thenReturn(1);
		checkAfterSeconds(15);

		assertThat(output).doesNotContain("ingest stalled");
	}

	@Test
	void aBusyIngestIsNotStalled(CapturedOutput output) {
		when(queue.outstanding()).thenReturn(1);
		for (long batch = 1; batch <= 10; batch++) {
			when(workers.progress()).thenReturn(batch);
			checkAfterSeconds(45);
		}

		assertThat(output).doesNotContain("ingest stalled");
	}

	@Test
	void statusReportsHowLongIngestHasBeenStalledAndClearsOnceItMovesAgain() {
		when(queue.outstanding()).thenReturn(7);
		checkAfterSeconds(15);
		assertThat(watchdog.status()).isEqualTo(new IngestWatchdog.Status(false, null, 1, 2));

		checkAfterSeconds(45);
		now.addAndGet(Duration.ofSeconds(10).toNanos());
		assertThat(watchdog.status()).isEqualTo(new IngestWatchdog.Status(true, 70L, 1, 2));

		when(workers.progress()).thenReturn(1L);
		checkAfterSeconds(15);
		assertThat(watchdog.status().stalled()).isFalse();
	}

	private void checkAfterSeconds(long seconds) {
		now.addAndGet(Duration.ofSeconds(seconds).toNanos());
		watchdog.check();
	}
}
