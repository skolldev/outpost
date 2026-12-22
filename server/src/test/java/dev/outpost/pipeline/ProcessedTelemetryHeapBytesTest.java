package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class ProcessedTelemetryHeapBytesTest {

	private static final Instant NOW = Instant.parse("2026-12-22T12:00:00Z");

	private static final JsonNode TREE = new ObjectMapper().readTree("{\"key\":\"value\"}");

	private static final long TREE_BYTES = 160 + 48 + 61;

	@Test
	void anEventHoldsItsMessageItsJsonAndItsRawPayload() {
		assertThat(event("{\"a\":1}", new byte[500]).heapBytes()).isEqualTo(400 + (56 + 4) + (56 + 7) + 500);
		assertThat(event("{\"a\":1}", null).heapBytes()).isEqualTo(400 + (56 + 4) + (56 + 7));
	}

	@Test
	void aLogRecordHoldsItsBodyAndItsAttributes() {
		ProcessedLog record = new ProcessedLog(UUID.randomUUID(), 1, "production", null, NOW, null, null, "info", 9,
				"line 1", TREE);

		assertThat(record.heapBytes()).isEqualTo(400 + (56 + 6) + TREE_BYTES);
	}

	@Test
	void aSpanHoldsItsDescriptionAndItsData() {
		assertThat(span().heapBytes()).isEqualTo(400 + (56 + 8) + TREE_BYTES);
	}

	@Test
	void aTransactionHoldsItsNameItsDataAndItsSpans() {
		ProcessedTransaction transaction = new ProcessedTransaction(UUID.randomUUID(), 1, "production", null, "trace",
				"span", null, "GET /", null, NOW, NOW, 0, null, TREE, List.of(span(), span()));

		assertThat(transaction.heapBytes()).isEqualTo(400 + (56 + 5) + TREE_BYTES + 2 * span().heapBytes());
	}

	private static ProcessedEvent event(String data, byte[] rawGzip) {
		return new ProcessedEvent(UUID.randomUUID(), 1, "production", null, NOW, null, "error", "boom", null, "boom",
				null, "fp", null, data, rawGzip, "none");
	}

	private static ProcessedSpan span() {
		return new ProcessedSpan(UUID.randomUUID(), UUID.randomUUID(), 1, "trace", "span", null, null, "SELECT 1", NOW,
				NOW, 0, null, TREE);
	}

}
