package dev.outpost.ingest;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class IngestQueue {

	private final BlockingQueue<QueuedEnvelope> queue;

	private final int capacity;

	private final EnvelopeSpool spool;

	private final AtomicInteger outstanding = new AtomicInteger();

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
		return false;
	}

	public List<QueuedEnvelope> nextBatch(int maxBatch, long lingerMillis) throws InterruptedException {
		List<QueuedEnvelope> batch = new ArrayList<>();
		QueuedEnvelope first = queue.poll(lingerMillis, TimeUnit.MILLISECONDS);
		if (first == null) {
			return batch;
		}
		batch.add(first);
		queue.drainTo(batch, maxBatch - 1);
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
