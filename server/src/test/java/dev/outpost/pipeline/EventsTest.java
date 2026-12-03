package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import dev.outpost.ingest.IngestItem;
import dev.outpost.ingest.IngestMetrics;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import tools.jackson.databind.node.JsonNodeFactory;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class EventsTest {

	private static final Instant NOW = Instant.parse("2026-10-30T12:00:00Z");

	private final SimpleMeterRegistry registry = new SimpleMeterRegistry();

	private final ErrorPipeline pipeline = mock(ErrorPipeline.class);

	private final EventStore store = mock(EventStore.class);

	private final Events events = new Events(pipeline, store, new IngestMetrics(registry));

	private final List<List<ProcessedEvent>> stored = new ArrayList<>();

	private Events.Pending pending;

	EventsTest() {
		doAnswer(invocation -> stored.add(List.copyOf(invocation.getArgument(0)))).when(store).store(any());
	}

	@Test
	void eachEventCostsOneRowAndIsStoredWhenTheBudgetFlushes() {
		RowBudget budget = budget(2);
		ProcessedEvent first = processed();
		ProcessedEvent second = processed();
		when(pipeline.process(any())).thenReturn(first, second);

		pending.add(item());
		assertThat(budget.rows()).isEqualTo(1);
		pending.add(item());

		assertThat(stored).containsExactly(List.of(first, second));
		assertThat(registry.get("outpost.ingest.process").tag("signal", "error").timer().count()).isEqualTo(2);
		assertThat(registry.get("outpost.ingest.store").tag("signal", "error").timer().count()).isEqualTo(1);
	}

	@Test
	void anUnprocessableEventIsCountedAsAPipelineDropAndNothingIsHeld() {
		RowBudget budget = budget(5);
		when(pipeline.process(any())).thenThrow(new IllegalArgumentException("bad event"));

		pending.add(item());
		budget.flush();

		assertThat(registry.get("outpost.ingest.dropped").tag("stage", "pipeline").counter().count()).isEqualTo(1);
		assertThat(registry.get("outpost.ingest.process").tag("signal", "error").timer().count()).isZero();
		verifyNoInteractions(store);
	}

	private RowBudget budget(int maxRows) {
		RowBudget budget = new RowBudget(maxRows, rows -> pending.store());
		pending = events.pending(budget);
		return budget;
	}

	private static IngestItem.ErrorEvent item() {
		return new IngestItem.ErrorEvent(1, NOW, JsonNodeFactory.instance.objectNode(), List.of());
	}

	private static ProcessedEvent processed() {
		return new ProcessedEvent(UUID.randomUUID(), 1, "production", null, NOW, null, "error", "m", null, "t", null,
				"fp", null, null, null, null);
	}

}
