package dev.outpost.support;

import dev.outpost.db.PartitionManager;
import java.util.IdentityHashMap;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;

public final class GuardDataset {

	private record Reusable(TelemetrySeeder.Seeded seeded, String nextTransactionId) {
	}

	private static final Map<JdbcClient, Reusable> REUSABLE_BY_DATABASE = new IdentityHashMap<>();

	private GuardDataset() {
	}

	public static synchronized TelemetrySeeder.Seeded seedUnlessUnwrittenSinceLastSeed(JdbcClient jdbc,
			PartitionManager partitions) {
		Reusable reusable = REUSABLE_BY_DATABASE.get(jdbc);
		if (reusable != null && reusable.nextTransactionId().equals(nextTransactionId(jdbc))) {
			return reusable.seeded();
		}
		TelemetrySeeder.Seeded seeded = new TelemetrySeeder(jdbc, partitions).seed(TelemetrySeeder.Scale.GUARD);
		REUSABLE_BY_DATABASE.put(jdbc, new Reusable(seeded, nextTransactionId(jdbc)));
		return seeded;
	}

	private static String nextTransactionId(JdbcClient jdbc) {
		return jdbc.sql("SELECT pg_snapshot_xmax(pg_current_snapshot())::text").query(String.class).single();
	}

}
