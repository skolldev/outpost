package dev.outpost.pipeline;

import dev.outpost.logging.LogThrottle;
import java.io.IOException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.SmartLifecycle;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@Component
public class LogTail implements SmartLifecycle {

	private static final Logger log = LoggerFactory.getLogger(LogTail.class);
	private static final long HEARTBEAT_SECONDS = 25;

	private static final long SLOW_PUBLISH_MILLIS = 1_000;

	private record Subscriber(Predicate<ProcessedLog> filter, long openedAt) {
	}

	private final LogThrottle slowPublishes = new LogThrottle(Duration.ofMinutes(1));
	private final Map<SseEmitter, Subscriber> subscribers = new ConcurrentHashMap<>();
	private final ScheduledExecutorService heartbeat = Executors.newSingleThreadScheduledExecutor(runnable -> {
		Thread thread = new Thread(runnable, "log-tail-heartbeat");
		thread.setDaemon(true);
		return thread;
	});
	private volatile boolean running;

	public LogTail() {
		heartbeat.scheduleAtFixedRate(this::sendHeartbeats, HEARTBEAT_SECONDS, HEARTBEAT_SECONDS, TimeUnit.SECONDS);
	}

	@Override
	public void start() {
		running = true;
	}

	@Override
	public void stop() {
		running = false;
		heartbeat.shutdownNow();
		subscribers.keySet().forEach(this::drop);
	}

	@Override
	public boolean isRunning() {
		return running;
	}

	public SseEmitter subscribe(Predicate<ProcessedLog> filter) {
		SseEmitter emitter = new SseEmitter(0L);
		emitter.onCompletion(() -> remove(emitter));
		emitter.onError(e -> remove(emitter));
		subscribers.put(emitter, new Subscriber(filter, System.nanoTime()));
		log.debug("live tail opened, {} open", subscribers.size());
		if (!send(emitter, event -> event.send(SseEmitter.event().comment("connected")))) {
			drop(emitter);
		}
		return emitter;
	}

	public void publish(List<ProcessedLog> records) {
		if (subscribers.isEmpty() || records.isEmpty()) {
			return;
		}
		long startedAt = System.nanoTime();
		subscribers.forEach((emitter, subscriber) -> {
			for (ProcessedLog record : records) {
				if (subscriber.filter().test(record) && !send(emitter, e -> e.send(record, MediaType.APPLICATION_JSON))) {
					drop(emitter);
					return;
				}
			}
		});
		reportIfSlow(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt), records.size());
	}

	private void reportIfSlow(long millis, int records) {
		if (millis < SLOW_PUBLISH_MILLIS) {
			return;
		}
		slowPublishes.suppressedSinceLastLine("publish")
			.ifPresent(suppressed -> log.warn(
					"live tail held up ingest for {} ms while sending {} log records to {} subscribers ({} similar lines suppressed)",
					millis, records, subscribers.size(), suppressed));
	}

	private void remove(SseEmitter emitter) {
		Subscriber removed = subscribers.remove(emitter);
		if (removed != null) {
			log.debug("live tail closed after {}s, {} still open",
					TimeUnit.NANOSECONDS.toSeconds(System.nanoTime() - removed.openedAt()), subscribers.size());
		}
	}

	private void sendHeartbeats() {
		subscribers.keySet().forEach(emitter -> {
			if (!send(emitter, event -> event.send(SseEmitter.event().comment("keepalive")))) {
				drop(emitter);
			}
		});
	}

	private boolean send(SseEmitter emitter, EmitterAction action) {
		try {
			synchronized (emitter) {
				action.run(emitter);
			}
			return true;
		}
		catch (IOException | RuntimeException e) {
			log.debug("dropping live-tail subscriber: {}", PayloadSafeFailure.describe(e));
			return false;
		}
	}

	private void drop(SseEmitter emitter) {
		remove(emitter);
		try {
			emitter.complete();
		}
		catch (RuntimeException ignored) {
		}
	}

	private interface EmitterAction {
		void run(SseEmitter emitter) throws IOException;
	}
}
