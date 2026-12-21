package dev.outpost.ingest;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.DistributionSummary;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import io.micrometer.core.instrument.distribution.ValueAtPercentile;
import java.time.Duration;
import java.time.Instant;
import java.util.EnumMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.LongAdder;
import java.util.function.ToDoubleFunction;
import org.springframework.stereotype.Component;

@Component
public class IngestMetrics {

	public enum Signal {

		ERROR("error"), LOG("log"), TRANSACTION("transaction"), SPAN("span");

		private final String tag;

		Signal(String tag) {
			this.tag = tag;
		}

		public String tag() {
			return tag;
		}

	}

	public enum Outcome {

		ACCEPTED("accepted"),
		REJECTED("rejected"),
		FORBIDDEN("forbidden"),
		MALFORMED("malformed"),
		OVERSIZE("oversize");

		private final String tag;

		Outcome(String tag) {
			this.tag = tag;
		}

		public String tag() {
			return tag;
		}

	}

	public enum DropStage {

		PIPELINE("pipeline"), STORE("store");

		private final String tag;

		DropStage(String tag) {
			this.tag = tag;
		}

		public String tag() {
			return tag;
		}

	}

	public record Totals(Map<Outcome, Long> requests, Map<DropStage, Long> dropped, long spoolWriteFailures,
			long spoolReapedFiles, long spoolReapedBytes) {

		public Totals minus(Totals earlier) {
			return new Totals(difference(requests, earlier.requests, Outcome.class),
					difference(dropped, earlier.dropped, DropStage.class),
					spoolWriteFailures - earlier.spoolWriteFailures, spoolReapedFiles - earlier.spoolReapedFiles,
					spoolReapedBytes - earlier.spoolReapedBytes);
		}

		private static <K extends Enum<K>> Map<K, Long> difference(Map<K, Long> later, Map<K, Long> earlier,
				Class<K> type) {
			Map<K, Long> difference = new EnumMap<>(type);
			later.forEach((key, count) -> difference.put(key, count - earlier.getOrDefault(key, 0L)));
			return difference;
		}
	}

	private final MeterRegistry registry;

	private final Map<Outcome, Counter> envelopes = new EnumMap<>(Outcome.class);

	private final Map<Signal, Map<Outcome, Counter>> otlpRequests = new EnumMap<>(Signal.class);

	private final Map<Signal, Counter> itemsQueued = new EnumMap<>(Signal.class);

	private final Map<Signal, Counter> itemsRejected = new EnumMap<>(Signal.class);

	private final Map<Signal, Timer> queueWait = new EnumMap<>(Signal.class);

	private final Map<Signal, Timer> process = new EnumMap<>(Signal.class);

	private final Map<Signal, Timer> store = new EnumMap<>(Signal.class);

	private final Map<DropStage, Counter> dropped = new EnumMap<>(DropStage.class);

	private final Counter duplicates;

	private final Counter reapedFiles;

	private final Counter reapedBytes;

	private final Counter spoolWriteFailures;

	private final LongAdder undecodableAfterAccepting = new LongAdder();

	private final DistributionSummary batchSize;

	private final DistributionSummary flushRows;

	public IngestMetrics(MeterRegistry registry) {
		this.registry = registry;
		for (Outcome outcome : Outcome.values()) {
			envelopes.put(outcome, Counter.builder("outpost.ingest.envelopes")
				.description("Envelopes by ingest outcome")
				.tag("outcome", outcome.tag)
				.register(registry));
		}
		for (Signal signal : new Signal[] { Signal.LOG, Signal.SPAN }) {
			Map<Outcome, Counter> outcomes = new EnumMap<>(Outcome.class);
			for (Outcome outcome : Outcome.values()) {
				outcomes.put(outcome, Counter.builder("outpost.ingest.otlp.requests")
					.description("OTLP/HTTP export requests by signal and ingest outcome")
					.tag("signal", signal.tag)
					.tag("outcome", outcome.tag)
					.register(registry));
			}
			otlpRequests.put(signal, outcomes);
		}
		for (Signal signal : Signal.values()) {
			itemsQueued.put(signal, items(signal, Outcome.ACCEPTED));
			itemsRejected.put(signal, items(signal, Outcome.REJECTED));
			queueWait.put(signal, timer("outpost.ingest.queue.wait", "Time an item waited in the ingest buffer", signal));
			process.put(signal, timer("outpost.ingest.process", "Pipeline processing time per item", signal));
			store.put(signal, timer("outpost.ingest.store", "Batch persistence time", signal));
		}
		for (DropStage stage : DropStage.values()) {
			dropped.put(stage, Counter.builder("outpost.ingest.dropped")
				.description("Items lost rather than stored")
				.tag("stage", stage.tag)
				.register(registry));
		}
		this.duplicates = Counter.builder("outpost.ingest.duplicates")
			.description("Events already stored under their event id, so not stored again")
			.register(registry);
		this.reapedFiles = Counter.builder("outpost.ingest.spool.reaped.files")
			.description("Orphaned spool files removed by the sweep")
			.register(registry);
		this.reapedBytes = Counter.builder("outpost.ingest.spool.reaped.bytes")
			.description("Disk reclaimed by the spool sweep")
			.baseUnit("bytes")
			.register(registry);
		this.spoolWriteFailures = Counter.builder("outpost.ingest.spool.write.failures")
			.description("Requests answered 500 because their body could not be written to the spool")
			.register(registry);
		this.batchSize = DistributionSummary.builder("outpost.ingest.batch.size")
			.description("Envelope references drained per worker batch")
			.publishPercentiles(0.5, 0.95)
			.register(registry);
		this.flushRows = DistributionSummary.builder("outpost.ingest.flush.rows")
			.description("Rows handed to the stores per flush, bounded by outpost.ingest.max-batch-rows")
			.publishPercentiles(0.5, 0.95)
			.register(registry);
	}

	private Counter items(Signal signal, Outcome outcome) {
		return Counter.builder("outpost.ingest.items")
			.description("Queued items by signal and outcome")
			.tag("signal", signal.tag)
			.tag("outcome", outcome.tag)
			.register(registry);
	}

	private Timer timer(String name, String description, Signal signal) {
		return Timer.builder(name)
			.description(description)
			.tag("signal", signal.tag)
			.publishPercentiles(0.5, 0.95, 0.99)
			.register(registry);
	}

	public void envelope(Outcome outcome) {
		envelopes.get(outcome).increment();
	}

	public void otlpRequest(Signal signal, Outcome outcome) {
		otlpRequests.get(signal).get(outcome).increment();
	}

	public void undecodableAfterAccepting(Signal signal) {
		otlpRequest(signal, Outcome.MALFORMED);
		undecodableAfterAccepting.increment();
	}

	public void itemQueued(Signal signal) {
		itemsQueued.get(signal).increment();
	}

	public void itemRejected(Signal signal) {
		itemsRejected.get(signal).increment();
	}

	public <T> void gauge(String name, String description, T source, ToDoubleFunction<T> value) {
		Gauge.builder(name, source, value).description(description).register(registry);
	}

	public void batchDrained(int size) {
		batchSize.record(size);
	}

	public void flushed(int rows) {
		flushRows.record(rows);
	}

	public void queueWait(Signal signal, Instant receivedAt, Instant dequeuedAt) {
		queueWait.get(signal).record(Duration.between(receivedAt, dequeuedAt));
	}

	public void processed(Signal signal, long nanos) {
		process.get(signal).record(nanos, TimeUnit.NANOSECONDS);
	}

	public void stored(Signal signal, long nanos) {
		store.get(signal).record(nanos, TimeUnit.NANOSECONDS);
	}

	public void dropped(DropStage stage) {
		dropped.get(stage).increment();
	}

	public void dropped(DropStage stage, int count) {
		dropped.get(stage).increment(count);
	}

	public void duplicates(int count) {
		duplicates.increment(count);
	}

	public void spoolReaped(int files, long bytes) {
		reapedFiles.increment(files);
		reapedBytes.increment(bytes);
	}

	public void spoolWriteFailed() {
		spoolWriteFailures.increment();
	}

	public Totals totals() {
		long acceptedThenLost = undecodableAfterAccepting.sum();
		Map<Outcome, Long> requests = new EnumMap<>(Outcome.class);
		for (Outcome outcome : Outcome.values()) {
			double count = envelopes.get(outcome).count();
			for (Map<Outcome, Counter> outcomes : otlpRequests.values()) {
				count += outcomes.get(outcome).count();
			}
			requests.put(outcome, (long) count);
		}
		Map<DropStage, Long> drops = new EnumMap<>(DropStage.class);
		dropped.forEach((stage, counter) -> drops.put(stage, (long) counter.count()));
		requests.merge(Outcome.MALFORMED, -acceptedThenLost, Long::sum);
		drops.merge(DropStage.PIPELINE, acceptedThenLost, Long::sum);
		return new Totals(requests, drops, (long) spoolWriteFailures.count(), (long) reapedFiles.count(),
				(long) reapedBytes.count());
	}

	public Map<Signal, Duration> recentQueueWaitP95() {
		Map<Signal, Duration> p95 = new EnumMap<>(Signal.class);
		queueWait.forEach((signal, timer) -> {
			if (timer.max(TimeUnit.NANOSECONDS) <= 0) {
				return;
			}
			for (ValueAtPercentile value : timer.takeSnapshot().percentileValues()) {
				if (value.percentile() == 0.95) {
					p95.put(signal, Duration.ofNanos((long) value.value(TimeUnit.NANOSECONDS)));
				}
			}
		});
		return p95;
	}

}
