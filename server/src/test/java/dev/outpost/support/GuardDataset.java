package dev.outpost.support;

import dev.outpost.db.PartitionManager;
import org.springframework.jdbc.core.simple.JdbcClient;

public final class GuardDataset {

	private record Reusable(JdbcClient database, TelemetrySeeder.Seeded seeded, String nextTransactionId) {
	}

	private static Reusable reusable;

	private GuardDataset() {
	}

	public static synchronized TelemetrySeeder.Seeded seedUnlessUnwrittenSinceLastSeed(JdbcClient jdbc,
			PartitionManager partitions) {
		if (reusable != null && reusable.database() == jdbc
				&& reusable.nextTransactionId().equals(nextTransactionId(jdbc))) {
			return reusable.seeded();
		}
		TelemetrySeeder.Seeded seeded = new TelemetrySeeder(jdbc, partitions).seed(TelemetrySeeder.Scale.GUARD);
		reusable = new Reusable(jdbc, seeded, nextTransactionId(jdbc));
		return seeded;
	}

	private static String nextTransactionId(JdbcClient jdbc) {
		return jdbc.sql("SELECT pg_snapshot_xmax(pg_current_snapshot())::text").query(String.class).single();
	}

}
