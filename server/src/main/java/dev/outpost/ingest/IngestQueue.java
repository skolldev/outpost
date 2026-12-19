package dev.outpost.ingest;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class IngestQueue {

	private static final Logger log = LoggerFactory.getLogger(IngestQueue.class);

	private final BlockingQueue<QueuedEnvelope> queue;

	private final int capacity;

	private final EnvelopeSpool spool;

	private final AtomicInteger outstanding = new AtomicInteger();

	private final AtomicInteger rejectedWhileFull = new AtomicInteger();

	private volatile boolean full;

	private long fullSince;

	public IngestQueue(@Value("${outpost.ingest.queue-capacity:50000}") int capacity, IngestMetrics metrics,
			EnvelopeSpool spool) {
		this.queue = new ArrayBlockingQueue<>(capacity);
		this.capacity = capacity;
		this.spool = spool;
		metrics.gauge("outpost.ingest.queue.depth", "Items currently buffered", this, IngestQueue::size);
		metrics.gauge("outpost.ingest.queue.capacity", "Maximum items the buffer holds", this,
				IngestQueue::capacity);
	}

	public boolean offer(QueuedEnvelope item) {
		outstanding.incrementAndGet();
		if (queue.offer(item)) {
			return true;
		}
		outstanding.decrementAndGet();
		noteRejection();
		return false;
	}

	private void noteRejection() {
		rejectedWhileFull.incrementAndGet();
		if (full) {
			return;
		}
		synchronized (rejectedWhileFull) {
			if (!full) {
				fullSince = System.nanoTime();
				full = true;
				log.warn("ingest queue full at {} envelopes, answering 429", capacity);
			}
		}
	}

	private void noteRecovery() {
		if (!full || queue.size() * 5L > capacity * 4L) {
			return;
		}
		synchronized (rejectedWhileFull) {
			if (full) {
				full = false;
				log.info("ingest queue accepting again after {}s, {} requests rejected",
						TimeUnit.NANOSECONDS.toSeconds(System.nanoTime() - fullSince), rejectedWhileFull.getAndSet(0));
			}
		}
	}

	public List<QueuedEnvelope> nextBatch(int maxBatch, long lingerMillis) throws InterruptedException {
		List<QueuedEnvelope> batch = new ArrayList<>();
		QueuedEnvelope first = queue.poll(lingerMillis, TimeUnit.MILLISECONDS);
		if (first == null) {
			return batch;
		}
		batch.add(first);
		queue.drainTo(batch, maxBatch - 1);
		noteRecovery();
		return batch;
	}

	public int size() {
		return queue.size();
	}

	public int capacity() {
		return capacity;
	}

	void release(List<QueuedEnvelope> entries) {
		for (QueuedEnvelope entry : entries) {
			spool.delete(entry.spoolFile());
		}
		outstanding.addAndGet(-entries.size());
	}

	void releaseRemaining() {
		List<QueuedEnvelope> remaining = new ArrayList<>();
		queue.drainTo(remaining);
		release(remaining);
	}

	public int outstanding() {
		return outstanding.get();
	}
}
