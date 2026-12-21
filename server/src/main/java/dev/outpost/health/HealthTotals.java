package dev.outpost.health;

import dev.outpost.ingest.IngestMetrics;
import java.util.HashMap;
import java.util.Map;

record HealthTotals(IngestMetrics.Totals ingest, long uptimeFailedTicks, Map<String, Long> sdkDiscards) {

	HealthTotals minus(HealthTotals earlier) {
		Map<String, Long> discards = new HashMap<>();
		sdkDiscards.forEach((key, count) -> {
			long since = count - earlier.sdkDiscards.getOrDefault(key, 0L);
			if (since > 0) {
				discards.put(key, since);
			}
		});
		return new HealthTotals(ingest.minus(earlier.ingest), uptimeFailedTicks - earlier.uptimeFailedTicks, discards);
	}
}
