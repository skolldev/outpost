package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import dev.outpost.ingest.IngestItem;
import dev.outpost.ingest.IngestMetrics;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class TransactionsTest {

	private static final Instant NOW = Instant.parse("2026-10-30T12:00:00Z");

	private static final String TRACE = "5b8efff798038103d269b633813fc60c";

	private final SimpleMeterRegistry registry = new SimpleMeterRegistry();

	private final TransactionStore store = mock(TransactionStore.class);

	private final Transactions transactions = new Transactions(new TransactionPipeline(), new StreamedSpanPipeline(),
			store, new IngestMetrics(registry));

	private final List<Integer> flushes = new ArrayList<>();

	private final List<List<ProcessedTransaction>> storedTransactions = new ArrayList<>();

	private final List<List<ProcessedSpan>> storedSpans = new ArrayList<>();

	private Transactions.Pending pending;

	TransactionsTest() {
		doAnswer(invocation -> storedTransactions.add(List.copyOf(invocation.getArgument(0)))).when(store).store(any());
		doAnswer(invocation -> storedSpans.add(List.copyOf(invocation.getArgument(0)))).when(store).storeSpans(any());
	}

	@Test
	void aTransactionCostsItsOwnRowPlusOnePerChildSpan() {
		BatchBudget budget = budget(10);

		pending.add(transaction(4));

		assertThat(budget.rows()).isEqualTo(5);
		assertThat(flushes).isEmpty();
	}

	@Test
	void aTransactionThatDoesNotFitWhatIsLeftFlushesFirstRatherThanSplitting() {
		BatchBudget budget = budget(10);
		pending.add(transaction(4));

		pending.add(transaction(6));

		assertThat(flushes).containsExactly(5);
		assertThat(storedTransactions).singleElement().satisfies(batch -> assertThat(batch).hasSize(1));
		assertThat(budget.rows()).isEqualTo(7);
	}

	@Test
	void aTransactionThatExactlyFillsWhatIsLeftIsHeldAndFlushedWithTheRest() {
		BatchBudget budget = budget(10);
		pending.add(transaction(4));

		pending.add(transaction(4));

		assertThat(flushes).containsExactly(10);
		assertThat(storedTransactions).singleElement().satisfies(batch -> assertThat(batch).hasSize(2));
		assertThat(budget.rows()).isZero();
	}

	@Test
	void aTransactionLargerThanTheBudgetIsStoredWithItsFirstSpansAndTheRestAsSpans() {
		BatchBudget budget = budget(4);

		pending.add(transaction(10));
		budget.flush();

		assertThat(flushes).allSatisfy(rows -> assertThat(rows).isLessThanOrEqualTo(4));
		List<ProcessedTransaction> stored = storedTransactions.stream().flatMap(List::stream).toList();
		assertThat(stored).singleElement().satisfies(head -> assertThat(head.spans()).hasSize(3));
		List<String> spanIds = new ArrayList<>(stored.getFirst().spans().stream().map(ProcessedSpan::spanId).toList());
		storedSpans.forEach(batch -> batch.forEach(span -> spanIds.add(span.spanId())));
		assertThat(spanIds).containsExactlyElementsOf(IntStream.range(0, 10).mapToObj(TransactionsTest::spanId).toList());
		assertThat(stored.getFirst().spans()).allSatisfy(span -> assertThat(span.txnId()).isEqualTo(stored.getFirst().id()));
	}

	@Test
	void aBudgetOfOneStillStoresATransactionAndEverySpan() {
		BatchBudget budget = budget(1);

		pending.add(transaction(2));
		budget.flush();

		assertThat(flushes).containsExactly(1, 1, 1);
		assertThat(storedTransactions.getFirst().getFirst().spans()).isEmpty();
		assertThat(storedSpans).extracting(List::size).containsExactly(1, 1);
	}

	@Test
	void streamedSegmentsAreStoredAsTransactionsAndTheirSpansAsSpansInOneFlush() {
		BatchBudget budget = budget(100);

		pending.add(spanBatch(5));
		budget.flush();

		assertThat(flushes).containsExactly(5);
		assertThat(storedTransactions).singleElement().satisfies(batch -> assertThat(batch).hasSize(1));
		assertThat(storedSpans).singleElement().satisfies(batch -> assertThat(batch).hasSize(4));
		assertThat(timerCount("outpost.ingest.process", "span")).isEqualTo(1);
		assertThat(timerCount("outpost.ingest.store", "transaction")).isEqualTo(1);
		assertThat(timerCount("outpost.ingest.store", "span")).isEqualTo(1);
	}

	@Test
	void aSpanBatchLargerThanWhatIsLeftIsProcessedInSlicesSizedToFit() {
		BatchBudget budget = budget(4);
		pending.add(transaction(0));

		pending.add(spanBatch(10));
		budget.flush();

		assertThat(flushes).containsExactly(4, 4, 3);
		assertThat(timerCount("outpost.ingest.process", "span")).isEqualTo(1);
	}

	@Test
	void anUnprocessableTransactionIsCountedAsAPipelineDropAndNothingIsHeld() {
		BatchBudget budget = budget(10);
		ObjectNode payload = JsonNodeFactory.instance.objectNode();
		payload.put("transaction", "no trace context");

		pending.add(new IngestItem.TransactionEvent(1, NOW, payload));
		budget.flush();

		assertThat(dropped("pipeline")).isEqualTo(1);
		assertThat(timerCount("outpost.ingest.process", "transaction")).isZero();
		verifyNoInteractions(store);
	}

	@Test
	void aProcessedTransactionRecordsItsProcessingTime() {
		budget(10);

		pending.add(transaction(1));

		assertThat(timerCount("outpost.ingest.process", "transaction")).isEqualTo(1);
		assertThat(dropped("pipeline")).isZero();
	}

	@Test
	void aStoreFailureDropsTheWholeBatchWithoutThrowing() {
		BatchBudget budget = budget(10);
		doThrow(new IllegalStateException("database unavailable")).when(store).store(any());

		pending.add(transaction(0));
		pending.add(transaction(0));
		budget.flush();

		assertThat(dropped("store")).isEqualTo(2);
		assertThat(timerCount("outpost.ingest.store", "transaction")).isZero();
	}

	@Test
	void transactionsAreStoredEarlyOnceTheyAndTheirSpansHoldTooMuchHeap() {
		ProcessedTransaction processed = new TransactionPipeline().process(transaction(20));
		budget(new BatchLimits(1_000, 2 * processed.heapBytes()));

		pending.add(transaction(20));
		assertThat(flushes).isEmpty();
		pending.add(transaction(20));

		assertThat(flushes).containsExactly(42);
	}

	@Test
	void streamedSpansAreStoredEarlyOnceTheyHoldTooMuchHeap() {
		BatchBudget budget = budget(new BatchLimits(1_000, 1));

		pending.add(spanBatch(4));
		budget.flush();

		assertThat(flushes).containsExactly(1, 1, 1, 1);
		assertThat(storedTransactions).hasSize(1);
		assertThat(storedSpans).hasSize(3);
	}

	private BatchBudget budget(int maxRows) {
		return budget(new BatchLimits(maxRows, Long.MAX_VALUE));
	}

	private BatchBudget budget(BatchLimits limits) {
		BatchBudget budget = new BatchBudget(limits, rows -> {
			flushes.add(rows);
			pending.store();
		});
		pending = transactions.pending(budget);
		return budget;
	}

	private long timerCount(String name, String signal) {
		return registry.get(name).tag("signal", signal).timer().count();
	}

	private double dropped(String stage) {
		return registry.get("outpost.ingest.dropped").tag("stage", stage).counter().count();
	}

	private static IngestItem.TransactionEvent transaction(int spans) {
		ObjectNode payload = JsonNodeFactory.instance.objectNode();
		payload.put("transaction", "GET /");
		payload.put("start_timestamp", NOW.getEpochSecond());
		payload.put("timestamp", NOW.getEpochSecond());
		ObjectNode trace = payload.putObject("contexts").putObject("trace");
		trace.put("trace_id", TRACE);
		trace.put("span_id", "ffff000000000000");
		ArrayNode children = payload.putArray("spans");
		for (int i = 0; i < spans; i++) {
			ObjectNode span = children.addObject();
			span.put("trace_id", TRACE);
			span.put("span_id", spanId(i));
			span.put("start_timestamp", NOW.getEpochSecond());
			span.put("timestamp", NOW.getEpochSecond());
		}
		return new IngestItem.TransactionEvent(1, NOW, payload);
	}

	private static IngestItem.SpanBatch spanBatch(int spans) {
		ObjectNode payload = JsonNodeFactory.instance.objectNode();
		ArrayNode items = payload.putArray("items");
		for (int i = 0; i < spans; i++) {
			ObjectNode span = items.addObject();
			span.put("trace_id", TRACE);
			span.put("span_id", spanId(i));
			span.put("name", "span " + i);
			span.put("is_segment", i == 0);
			span.put("start_timestamp", NOW.getEpochSecond());
			span.put("end_timestamp", NOW.getEpochSecond());
		}
		return new IngestItem.SpanBatch(1, NOW, (JsonNode) payload);
	}

	private static String spanId(int i) {
		return "%016x".formatted(i);
	}

}
