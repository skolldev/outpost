package dev.outpost.ingest;

import dev.outpost.logging.LogThrottle;
import tools.jackson.databind.JsonNode;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.LongAdder;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class ClientReportCounters {

	private static final Logger log = LoggerFactory.getLogger(ClientReportCounters.class);

	private final LogThrottle reports = new LogThrottle(Duration.ofMinutes(10));

	private final Map<Long, LongAdder> unreported = new ConcurrentHashMap<>();

	private final Map<String, LongAdder> discarded = new ConcurrentHashMap<>();

	public void record(long projectId, JsonNode clientReport) {
		JsonNode events = clientReport.get("discarded_events");
		if (events == null || !events.isArray()) {
			return;
		}
		LongAdder pending = unreported.computeIfAbsent(projectId, id -> new LongAdder());
		for (JsonNode entry : events) {
			String key = projectId + ":" + entry.path("reason").asString("unknown") + ":"
					+ entry.path("category").asString("unknown");
			long quantity = entry.path("quantity").asLong(1);
			discarded.computeIfAbsent(key, k -> new LongAdder()).add(quantity);
			pending.add(quantity);
		}
		reports.suppressedSinceLastLine(projectId)
			.ifPresent(suppressed -> log.debug("SDKs of project {} reported discarding {} items before sending them",
					projectId, pending.sumThenReset()));
	}

	public Map<String, Long> snapshot() {
		Map<String, Long> out = new ConcurrentHashMap<>();
		discarded.forEach((k, v) -> out.put(k, v.sum()));
		return out;
	}
}
