package dev.outpost.bench;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadInfo;
import java.util.HashMap;
import java.util.Map;

final class AllocationProbe {

	private static final String REQUEST_THREAD_PREFIX = "http-nio-";

	private static final String WORKER_THREAD_PREFIX = "ingest-worker-";

	private final com.sun.management.ThreadMXBean threads = threadBean();

	private Map<Long, Long> requestBaseline;

	private Map<Long, Long> workerBaseline;

	private long requestAllocated;

	private boolean active;

	private boolean requestPhaseFinished;

	private boolean matched;

	private static com.sun.management.ThreadMXBean threadBean() {
		if (ManagementFactory.getThreadMXBean() instanceof com.sun.management.ThreadMXBean bean
				&& bean.isThreadAllocatedMemorySupported()) {
			bean.setThreadAllocatedMemoryEnabled(true);
			return bean;
		}
		return null;
	}

	void start() {
		if (this.threads == null) {
			active = false;
			return;
		}
		Sample baseline = sample();
		requestBaseline = baseline.requests();
		workerBaseline = baseline.workers();
		requestAllocated = 0;
		active = true;
		requestPhaseFinished = false;
		matched = !requestBaseline.isEmpty() || !workerBaseline.isEmpty();
	}

	void finishAcceptPhase() {
		if (!active || requestPhaseFinished) {
			return;
		}
		Sample end = sample();
		matched |= !end.requests().isEmpty();
		requestAllocated = allocatedBetween(requestBaseline, end.requests(), "request");
		requestPhaseFinished = true;
	}

	long stop() {
		if (!active) {
			return -1;
		}
		finishAcceptPhase();
		Sample end = sample();
		matched |= !end.workers().isEmpty();
		long total = requestAllocated + allocatedBetween(workerBaseline, end.workers(), "worker");
		active = false;
		if (!matched) {
			System.out.println("warning: allocation probe matched no server threads; "
					+ "the request/worker thread prefixes in AllocationProbe are stale");
			return -1;
		}
		return total;
	}

	private long allocatedBetween(Map<Long, Long> baseline, Map<Long, Long> end, String group) {
		long total = 0;
		for (Map.Entry<Long, Long> thread : end.entrySet()) {
			Long before = baseline.get(thread.getKey());
			total += (before == null) ? thread.getValue() : thread.getValue() - before;
		}
		long vanished = baseline.keySet().stream().filter(id -> !end.containsKey(id)).count();
		if (vanished > 0) {
			System.out.printf("warning: %d sampled %s thread(s) exited mid-window; allocation is understated%n",
					vanished, group);
		}
		return total;
	}

	private Sample sample() {
		long[] ids = this.threads.getAllThreadIds();
		ThreadInfo[] infos = this.threads.getThreadInfo(ids, 0);
		long[] allocated = this.threads.getThreadAllocatedBytes(ids);
		Map<Long, Long> requests = new HashMap<>();
		Map<Long, Long> workers = new HashMap<>();
		for (int i = 0; i < ids.length; i++) {
			if (infos[i] == null || allocated[i] < 0) {
				continue;
			}
			String name = infos[i].getThreadName();
			if (name.startsWith(REQUEST_THREAD_PREFIX)) {
				requests.put(ids[i], allocated[i]);
			}
			else if (name.startsWith(WORKER_THREAD_PREFIX)) {
				workers.put(ids[i], allocated[i]);
			}
		}
		return new Sample(requests, workers);
	}

	private record Sample(Map<Long, Long> requests, Map<Long, Long> workers) {
	}

}
