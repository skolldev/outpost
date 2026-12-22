package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;

import dev.outpost.ingest.IngestItem;
import dev.outpost.ingest.IngestMetrics;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class LogsTest {

	private static final Instant NOW = Instant.parse("2026-10-30T12:00:00Z");

	private final SimpleMeterRegistry registry = new SimpleMeterRegistry();

	private final LogStore store = mock(LogStore.class);

	private final Logs logs = new Logs(new LogPipeline(), store, new IngestMetrics(registry));

	private final List<List<ProcessedLog>> stored = new ArrayList<>();

	private Logs.Pending pending;

	LogsTest() {
		doAnswer(invocation -> stored.add(List.copyOf(invocation.getArgument(0)))).when(store).store(any());
	}

	@Test
	void aLogBatchLargerThanWhatIsLeftIsProcessedInSlicesAndStoredInOrder() {
		BatchBudget budget = budget(10);

		pending.add(logBatch(25));
		budget.flush();

		assertThat(stored).extracting(List::size).containsExactly(10, 10, 5);
		assertThat(stored.stream().flatMap(List::stream).map(ProcessedLog::body))
			.containsExactlyElementsOf(IntStream.range(0, 25).mapToObj(i -> "line " + i).toList());
		assertThat(registry.get("outpost.ingest.process").tag("signal", "log").timer().count()).isEqualTo(1);
		assertThat(registry.get("outpost.ingest.store").tag("signal", "log").timer().count()).isEqualTo(3);
	}

	@Test
	void eachFlushHandsOverAListThePendingNoLongerTouches() {
		budget(1);

		pending.add(logBatch(2));

		assertThat(stored).extracting(batch -> batch.getFirst().body()).containsExactly("line 0", "line 1");
	}

	@Test
	void aStoreFailureDropsTheBatchWithoutThrowing() {
		BatchBudget budget = budget(10);
		doThrow(new IllegalStateException("database unavailable")).when(store).store(any());

		pending.add(logBatch(3));
		budget.flush();

		assertThat(registry.get("outpost.ingest.dropped").tag("stage", "store").counter().count()).isEqualTo(3);
	}

	@Test
	void aBatchHoldingTooMuchHeapIsStoredInPartsAndEveryRecordOnce() {
		BatchBudget budget = budget(new BatchLimits(100, 3 * logBatchRecordBytes()));

		pending.add(logBatch(8));
		budget.flush();

		assertThat(stored).extracting(List::size).containsExactly(3, 3, 2);
		assertThat(stored.stream().flatMap(List::stream).map(ProcessedLog::body))
			.containsExactlyElementsOf(IntStream.range(0, 8).mapToObj(i -> "line " + i).toList());
	}

	private static long logBatchRecordBytes() {
		return new LogPipeline().process(logBatch(1)).getFirst().heapBytes();
	}

	private BatchBudget budget(int maxRows) {
		return budget(new BatchLimits(maxRows, Long.MAX_VALUE));
	}

	private BatchBudget budget(BatchLimits limits) {
		BatchBudget budget = new BatchBudget(limits, rows -> pending.store());
		pending = logs.pending(budget);
		return budget;
	}

	private static IngestItem.LogBatch logBatch(int records) {
		ObjectNode payload = JsonNodeFactory.instance.objectNode();
		ArrayNode items = payload.putArray("items");
		for (int i = 0; i < records; i++) {
			ObjectNode item = items.addObject();
			item.put("timestamp", NOW.getEpochSecond());
			item.put("level", "info");
			item.put("body", "line " + i);
		}
		return new IngestItem.LogBatch(1, NOW, payload);
	}

}
