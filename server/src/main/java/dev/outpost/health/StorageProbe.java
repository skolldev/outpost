package dev.outpost.health;

import dev.outpost.db.PartitionManager;
import dev.outpost.logging.LogThrottle;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class StorageProbe {

	public record Storage(Instant measuredAt, long databaseBytes, long errorBytes, long logBytes,
			long transactionBytes, long spanBytes, List<Week> weeks, LocalDate oldestWeek) {
	}

	public record Week(LocalDate weekStart, long bytes) {
	}

	private record Partition(String table, String name, long bytes) {
	}

	private static final Logger log = LoggerFactory.getLogger(StorageProbe.class);
	static final Duration CACHED_FOR = Duration.ofMinutes(5);
	static final Duration SHOWN_FOR = Duration.ofHours(1);
	static final int WEEKS_SHOWN = 8;
	private static final int TIMEOUT_SECONDS = 10;

	private final JdbcClient jdbc;
	private final TransactionTemplate transaction;
	private final LogThrottle failures = new LogThrottle(Duration.ofMinutes(10));
	private Storage cached;
	private Instant attemptedAt;

	public StorageProbe(JdbcClient jdbc, PlatformTransactionManager transactionManager) {
		this.jdbc = jdbc;
		this.transaction = new TransactionTemplate(transactionManager);
		this.transaction.setReadOnly(true);
		this.transaction.setTimeout(TIMEOUT_SECONDS);
	}

	public synchronized Storage storage(Instant now) {
		if (attemptedAt == null || !attemptedAt.plus(CACHED_FOR).isAfter(now)) {
			attemptedAt = now;
			try {
				cached = transaction.execute(status -> measure(now));
			}
			catch (RuntimeException e) {
				failures.suppressedSinceLastLine("storage")
					.ifPresent(suppressed -> log.warn(
							"could not measure the database size for the system health page ({} similar lines suppressed)",
							suppressed, e));
			}
		}
		return cached != null && cached.measuredAt().plus(SHOWN_FOR).isAfter(now) ? cached : null;
	}

	private Storage measure(Instant now) {
		long databaseBytes = jdbc.sql("SELECT pg_database_size(current_database())").query(Long.class).single();
		List<Partition> partitions = jdbc.sql("""
				SELECT parent.relname AS parent, child.relname AS child, pg_total_relation_size(child.oid) AS bytes
				FROM pg_inherits i
				JOIN pg_class parent ON parent.oid = i.inhparent
				JOIN pg_class child ON child.oid = i.inhrelid
				WHERE parent.oid IN ('event'::regclass, 'log_record'::regclass, 'txn'::regclass, 'span'::regclass)
				""")
			.query((rs, row) -> new Partition(rs.getString("parent"), rs.getString("child"), rs.getLong("bytes")))
			.list();
		Map<String, Long> byTable = new TreeMap<>();
		Map<LocalDate, Long> byWeek = new TreeMap<>();
		for (Partition partition : partitions) {
			byTable.merge(partition.table(), partition.bytes(), Long::sum);
			LocalDate week = weekOf(partition);
			if (week != null) {
				byWeek.merge(week, partition.bytes(), Long::sum);
			}
		}
		LocalDate thisWeek = PartitionManager.weekStart(now);
		List<Week> weeks = new ArrayList<>();
		byWeek.forEach((week, bytes) -> {
			if (!week.isAfter(thisWeek)) {
				weeks.add(new Week(week, bytes));
			}
		});
		LocalDate oldest = weeks.isEmpty() ? null : weeks.getFirst().weekStart();
		List<Week> recent = weeks.subList(Math.max(0, weeks.size() - WEEKS_SHOWN), weeks.size());
		return new Storage(now, databaseBytes, byTable.getOrDefault(PartitionManager.EVENT, 0L),
				byTable.getOrDefault(PartitionManager.LOG_RECORD, 0L), byTable.getOrDefault(PartitionManager.TXN, 0L),
				byTable.getOrDefault(PartitionManager.SPAN, 0L), List.copyOf(recent), oldest);
	}

	private static LocalDate weekOf(Partition partition) {
		String prefix = partition.table() + "_p";
		if (!partition.name().startsWith(prefix)) {
			return null;
		}
		try {
			return LocalDate.parse(partition.name().substring(prefix.length()), DateTimeFormatter.BASIC_ISO_DATE);
		}
		catch (RuntimeException notAWeeklyPartition) {
			return null;
		}
	}
}
