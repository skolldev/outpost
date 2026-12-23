package dev.outpost.db;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.ContextRefreshedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class PartitionManager {

	private static final Logger log = LoggerFactory.getLogger(PartitionManager.class);

	public static final String EVENT = "event";
	public static final String LOG_RECORD = "log_record";
	public static final String TXN = "txn";
	public static final String SPAN = "span";

	public static final List<String> TABLES = List.of(EVENT, LOG_RECORD, TXN, SPAN);
	private static final DateTimeFormatter NAME_FORMAT = DateTimeFormatter.BASIC_ISO_DATE;
	private static final long ADVISORY_LOCK_KEY = 727_572_057L;

	private final JdbcClient jdbc;
	private final PlatformTransactionManager transactionManager;
	private final TransactionTemplate transaction;
	private final Set<String> knownPartitions = ConcurrentHashMap.newKeySet();

	public PartitionManager(JdbcClient jdbc, PlatformTransactionManager transactionManager) {
		this.jdbc = jdbc;
		this.transactionManager = transactionManager;
		this.transaction = new TransactionTemplate(transactionManager);
	}

	@EventListener(ContextRefreshedEvent.class)
	public void createUpcomingPartitions() {
		LocalDate thisWeek = weekStart(Instant.now());
		int created = 0;
		for (String table : TABLES) {
			for (int i = -1; i <= 2; i++) {
				if (ensureWeek(table, thisWeek.plusWeeks(i))) {
					created++;
				}
			}
		}
		if (created > 0) {
			log.info("created {} upcoming partitions, through the week of {}", created, thisWeek.plusWeeks(2));
		}
	}

	public void ensurePartition(String table, Instant timestamp) {
		ensureWeekAndReport(table, weekStart(timestamp));
	}

	public void ensurePartitions(String table, Collection<Instant> timestamps) {
		for (LocalDate week : weeksOf(timestamps)) {
			ensureWeekAndReport(table, week);
		}
	}

	public int dropExpiredPartitions(String table, Instant cutoff, int lockTimeoutSeconds) {
		return dropExpiredPartitions(table, cutoff, lockTimeoutSeconds, false);
	}

	public int dropExpiredPartitions(String table, Instant cutoff, int lockTimeoutSeconds, boolean onlyIfEmpty) {
		TransactionTemplate dropTransaction = new TransactionTemplate(transactionManager);
		if (lockTimeoutSeconds > 0) {
			dropTransaction.setTimeout(lockTimeoutSeconds);
		}
		String prefix = table + "_p";
		List<String> partitions = partitionsOf(table);
		int dropped = 0;
		for (String partition : partitions) {
			LocalDate weekStart = weekStartOf(partition, prefix);
			if (weekStart == null) {
				continue;
			}
			Instant upperBound = weekStart.plusWeeks(1).atStartOfDay(ZoneOffset.UTC).toInstant();
			if (upperBound.isAfter(cutoff)) {
				continue;
			}
			boolean droppedPartition = Boolean.TRUE.equals(dropTransaction.execute(status -> {
				jdbc.sql("SELECT pg_advisory_xact_lock(" + ADVISORY_LOCK_KEY + ")").query(rs -> {});
				if (onlyIfEmpty) {
					jdbc.sql("LOCK TABLE ONLY " + table + " IN ACCESS EXCLUSIVE MODE").update();
					jdbc.sql("LOCK TABLE " + partition + " IN ACCESS EXCLUSIVE MODE").update();
					if (jdbc.sql("SELECT EXISTS (SELECT 1 FROM " + partition + ")").query(Boolean.class).single()) {
						return false;
					}
				}
				jdbc.sql("DROP TABLE IF EXISTS " + partition).update();
				return true;
			}));
			if (droppedPartition) {
				knownPartitions.remove(partition);
				dropped++;
				log.info("dropped partition {}, which ended before {}", partition, cutoff);
			}
		}
		return dropped;
	}

	public Optional<Instant> earliestPartitionStart(String table) {
		String prefix = table + "_p";
		return partitionsOf(table).stream()
			.map(partition -> weekStartOf(partition, prefix))
			.filter(Objects::nonNull)
			.min(LocalDate::compareTo)
			.map(week -> week.atStartOfDay(ZoneOffset.UTC).toInstant());
	}

	public List<String> partitionsOf(String table) {
		return jdbc.sql("""
				SELECT c.relname
				FROM pg_inherits i
				JOIN pg_class c ON c.oid = i.inhrelid
				JOIN pg_class p ON p.oid = i.inhparent
				WHERE p.relname = ?
				""").param(table).query(String.class).list();
	}

	private static LocalDate weekStartOf(String partition, String prefix) {
		if (!partition.startsWith(prefix)) {
			return null;
		}
		try {
			return LocalDate.parse(partition.substring(prefix.length()), NAME_FORMAT);
		}
		catch (DateTimeParseException e) {
			return null;
		}
	}

	private void ensureWeekAndReport(String table, LocalDate weekStart) {
		long startedAt = System.nanoTime();
		if (ensureWeek(table, weekStart)) {
			log.info("created partition {} for the week of {} in {} ms", partitionName(table, weekStart), weekStart,
					TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt));
		}
	}

	private static String partitionName(String table, LocalDate weekStart) {
		return table + "_p" + NAME_FORMAT.format(weekStart);
	}

	private boolean ensureWeek(String table, LocalDate weekStart) {
		String partition = partitionName(table, weekStart);
		if (knownPartitions.contains(partition)) {
			return false;
		}
		boolean created = Boolean.TRUE.equals(transaction.execute(status -> {
			jdbc.sql("SELECT pg_advisory_xact_lock(" + ADVISORY_LOCK_KEY + ")").query(rs -> {});
			boolean missing = jdbc.sql("SELECT to_regclass(?) IS NULL").param(partition).query(Boolean.class).single();
			jdbc.sql("CREATE TABLE IF NOT EXISTS %s PARTITION OF %s FOR VALUES FROM ('%s') TO ('%s')"
					.formatted(partition, table, utcMidnight(weekStart), utcMidnight(weekStart.plusWeeks(1))))
				.update();
			return missing;
		}));
		knownPartitions.add(partition);
		return created;
	}

	private static Instant utcMidnight(LocalDate day) {
		return day.atStartOfDay(ZoneOffset.UTC).toInstant();
	}

	public static LocalDate weekStart(Instant timestamp) {
		return timestamp.atZone(ZoneOffset.UTC).toLocalDate().with(DayOfWeek.MONDAY);
	}

	static Set<LocalDate> weeksOf(Collection<Instant> timestamps) {
		Set<LocalDate> weeks = new LinkedHashSet<>();
		for (Instant timestamp : timestamps) {
			weeks.add(weekStart(timestamp));
		}
		return weeks;
	}
}
