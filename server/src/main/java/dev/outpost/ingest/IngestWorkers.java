package dev.outpost.ingest;

import dev.outpost.pipeline.Events;
import dev.outpost.pipeline.Logs;
import dev.outpost.pipeline.RowBudget;
import dev.outpost.pipeline.Transactions;
import tools.jackson.databind.JsonNode;
import java.io.IOException;
import java.io.InputStream;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

@Component
public class IngestWorkers implements SmartLifecycle {

	private static final Logger log = LoggerFactory.getLogger(IngestWorkers.class);
	private static final int LIFECYCLE_PHASE = 2_147_481_598;
	static final String DEFAULT_SHUTDOWN_TIMEOUT = "25s";

	private final IngestQueue queue;
	private final EnvelopeSpool spool;
	private final EnvelopeParser parser;
	private final ClientReportCounters clientReports;
	private final OtlpLogs otlpLogs;
	private final OtlpSpans otlpSpans;
	private final Events events;
	private final Logs logs;
	private final Transactions transactions;
	private final IngestMetrics metrics;
	private final int workerCount;
	private final int maxBatch;
	private final int maxBatchRows;
	private final long lingerMillis;
	private final Duration shutdownTimeout;
	private final List<Thread> workers = new ArrayList<>();
	private volatile boolean running;

	public IngestWorkers(IngestQueue queue, EnvelopeSpool spool, EnvelopeParser parser,
			ClientReportCounters clientReports, OtlpLogs otlpLogs, OtlpSpans otlpSpans, Events events, Logs logs,
			Transactions transactions, IngestMetrics metrics,
			@Value("${outpost.ingest.workers:2}") int workerCount,
			@Value("${outpost.ingest.max-batch:500}") int maxBatch,
			@Value("${outpost.ingest.max-batch-rows:5000}") int maxBatchRows,
			@Value("${outpost.ingest.linger-millis:1000}") long lingerMillis,
			@Value("${outpost.ingest.shutdown-timeout:" + DEFAULT_SHUTDOWN_TIMEOUT + "}") Duration shutdownTimeout) {
		this.queue = queue;
		this.spool = spool;
		this.parser = parser;
		this.clientReports = clientReports;
		this.otlpLogs = otlpLogs;
		this.otlpSpans = otlpSpans;
		this.events = events;
		this.logs = logs;
		this.transactions = transactions;
		this.metrics = metrics;
		this.workerCount = workerCount;
		this.maxBatch = maxBatch;
		this.maxBatchRows = RowBudget.requireValid(maxBatchRows);
		this.lingerMillis = lingerMillis;
		if (shutdownTimeout.isNegative()) {
			throw new IllegalArgumentException("outpost.ingest.shutdown-timeout must not be negative");
		}
		this.shutdownTimeout = shutdownTimeout;
	}

	@Override
	public synchronized void start() {
		if (running) {
			return;
		}
		running = true;
		for (int i = 0; i < workerCount; i++) {
			Thread worker = new Thread(this::drainLoop, "ingest-worker-" + i);
			worker.setDaemon(true);
			worker.start();
			workers.add(worker);
		}
	}

	private void drainLoop() {
		while (running || queue.size() > 0) {
			try {
				List<QueuedEnvelope> batch = queue.nextBatch(maxBatch, lingerMillis);
				if (batch.isEmpty()) {
					continue;
				}
				digest(batch);
			}
			catch (InterruptedException e) {
				Thread.currentThread().interrupt();
				return;
			}
			catch (RuntimeException e) {
				log.error("ingest worker iteration failed", e);
			}
		}
	}

	void digest(List<QueuedEnvelope> batch) {
		Progress progress = new Progress(batch);
		try {
			metrics.batchDrained(batch.size());
			Drain drain = new Drain(progress);
			Instant dequeuedAt = Instant.now();
			for (QueuedEnvelope envelope : batch) {
				try {
					switch (envelope.format()) {
						case SENTRY_ENVELOPE -> processEnvelope(envelope, dequeuedAt, drain);
						case OTLP_LOGS_PROTOBUF, OTLP_LOGS_JSON, OTLP_TRACES_PROTOBUF, OTLP_TRACES_JSON ->
							processOtlp(envelope, dequeuedAt, drain);
					}
				}
				catch (MalformedOtlpException e) {
					metrics.otlpRequest(envelope.format().signal(), IngestMetrics.Outcome.MALFORMED);
					log.warn("dropping undecodable OTLP {} request for project {} from {}: {}", envelope.format().signal().tag(),
							envelope.projectId(), envelope.spoolFile().path(), e.getMessage());
				}
				catch (IOException | RuntimeException e) {
					metrics.dropped(IngestMetrics.DropStage.PIPELINE);
					log.warn("dropping unprocessable envelope for project {} from {}: {}", envelope.projectId(),
							envelope.spoolFile().path(), e.toString());
				}
				progress.digested++;
			}
			drain.finish();
		}
		finally {
			progress.releaseRest();
		}
	}

	private final class Progress {

		private final List<QueuedEnvelope> batch;

		private int released;

		private int digested;

		Progress(List<QueuedEnvelope> batch) {
			this.batch = batch;
		}

		void releaseDigested() {
			queue.release(batch.subList(released, digested));
			released = digested;
		}

		void releaseRest() {
			queue.release(batch.subList(released, batch.size()));
			released = batch.size();
		}
	}

	private final class Drain {

		private final Progress progress;

		private final RowBudget budget = new RowBudget(maxBatchRows, this::store);

		private final Events.Pending events = IngestWorkers.this.events.pending(budget);

		private final Logs.Pending logs = IngestWorkers.this.logs.pending(budget);

		private final Transactions.Pending transactions = IngestWorkers.this.transactions.pending(budget);

		Drain(Progress progress) {
			this.progress = progress;
		}

		void finish() {
			budget.flush();
		}

		private void store(int rows) {
			metrics.flushed(rows);
			events.store();
			logs.store();
			transactions.store();
			progress.releaseDigested();
		}
	}

	private void processEnvelope(QueuedEnvelope queued, Instant dequeuedAt, Drain drain) throws IOException {
		List<IngestItem.Attachment> attachments = new ArrayList<>();
		try (InputStream in = spool.open(queued.spoolFile())) {
			parser.parse(in, item -> {
				switch (item.kind()) {
					case ATTACHMENT -> attachments.add(new IngestItem.Attachment(
							item.header().path("filename").asString("attachment"),
							item.header().path("content_type").asString("application/octet-stream"), item.payload()));
					case CLIENT_REPORT -> {
						JsonNode report = parser.parseObjectPayload(item);
						if (report != null) {
							clientReports.record(queued.projectId(), report);
						}
					}
					case EVENT, LOG, TRANSACTION, SPAN, OTHER -> {
					}
				}
			});
		}

		try (InputStream in = spool.open(queued.spoolFile())) {
			parser.parse(in, item -> {
				Envelope.SignalItem signalItem = parser.signalItem(item);
				if (signalItem == null) {
					return;
				}
				JsonNode payload = signalItem.payload();
				IngestItem ingestItem = switch (signalItem.signal()) {
					case ERROR -> new IngestItem.ErrorEvent(queued.projectId(), queued.receivedAt(), payload,
							attachments);
					case LOG -> new IngestItem.LogBatch(queued.projectId(), queued.receivedAt(), payload);
					case TRANSACTION ->
						new IngestItem.TransactionEvent(queued.projectId(), queued.receivedAt(), payload);
					case SPAN -> new IngestItem.SpanBatch(queued.projectId(), queued.receivedAt(), payload);
				};
				process(signalItem.signal(), ingestItem, dequeuedAt, drain);
			});
		}
	}

	private void processOtlp(QueuedEnvelope queued, Instant dequeuedAt, Drain drain) throws IOException {
		IngestMetrics.Signal signal = queued.format().signal();
		OtlpEncoding encoding = queued.format().encoding();
		IngestItem item;
		try (InputStream in = spool.open(queued.spoolFile())) {
			item = signal == IngestMetrics.Signal.SPAN
					? otlpSpans.decode(queued.projectId(), queued.receivedAt(), encoding, in)
					: otlpLogs.decode(queued.projectId(), queued.receivedAt(), encoding, in);
		}
		process(signal, item, dequeuedAt, drain);
	}

	private void process(IngestMetrics.Signal signal, IngestItem item, Instant dequeuedAt, Drain drain) {
		metrics.queueWait(signal, item.receivedAt(), dequeuedAt);
		switch (item) {
			case IngestItem.ErrorEvent event -> drain.events.add(event);
			case IngestItem.LogBatch logBatch -> drain.logs.add(logBatch);
			case IngestItem.TransactionEvent txn -> drain.transactions.add(txn);
			case IngestItem.SpanBatch spanBatch -> drain.transactions.add(spanBatch);
		}
	}

	@Override
	public synchronized void stop() {
		running = false;
		long deadline = System.nanoTime() + shutdownTimeout.toNanos();
		boolean interrupted = false;
		for (Thread worker : workers) {
			long remaining = deadline - System.nanoTime();
			if (remaining <= 0) {
				break;
			}
			try {
				worker.join(Duration.ofNanos(remaining));
			}
			catch (InterruptedException e) {
				interrupted = true;
				break;
			}
		}
		int residual = queue.outstanding();
		if (residual > 0) {
			log.warn("ingest shutdown timed out with {} item{} still queued or in flight", residual,
					residual == 1 ? "" : "s");
		}
		for (Thread worker : workers) {
			if (worker.isAlive()) {
				worker.interrupt();
			}
		}
		queue.releaseRemaining();
		workers.clear();
		if (interrupted) {
			Thread.currentThread().interrupt();
		}
	}

	@Override
	public boolean isRunning() {
		return running;
	}

	@Override
	public int getPhase() {
		return LIFECYCLE_PHASE;
	}
}
