package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import dev.outpost.ingest.IngestMetrics;
import dev.outpost.notifications.NotificationOccurrence;
import dev.outpost.support.PlanRecorder;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.jdbc.autoconfigure.JdbcConnectionDetails;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
		"outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class EventStoreBatchIntegrationTest {

	private static final Instant SEEN = Instant.now().minus(1, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS);

	@Autowired
	JdbcClient jdbc;

	private final List<NotificationOccurrence> published = Collections.synchronizedList(new ArrayList<>());

	private EventStore store;

	private final SimpleMeterRegistry meters = new SimpleMeterRegistry();

	@Autowired
	PartitionManager partitions;

	@BeforeEach
	void recordWhatTheStorePublishes(@Autowired DataSource dataSource) {
		store = storeOn(dataSource);
	}

	private EventStore storeOn(DataSource dataSource) {
		return storeOn(new JdbcTemplate(dataSource), dataSource);
	}

	private EventStore storeOn(JdbcTemplate template, DataSource dataSource) {
		return new EventStore(template, new DataSourceTransactionManager(dataSource), partitions, new EventIssueLock(JdbcClient.create(template)), published::add, new IngestMetrics(meters),
				new TelemetryOrigins(template));
	}

	@Test
	void groupsByFingerprintAndRollupKeyWhileKeepingArrivalOrderForIssueDetails() {
		long project = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, 'Batch') RETURNING id")
			.param("batch-" + UUID.randomUUID()).query(Long.class).single();
		Instant start = Instant.now().truncatedTo(ChronoUnit.SECONDS).minusSeconds(60);
		ProcessedEvent first = event(project, "a", "prod", "first", start.plusSeconds(5));
		store.store(List.of(first, event(project, "b", "prod", "other", start),
				event(project, "a", "test", "middle", start.plusSeconds(10)),
				event(project, "a", "prod", "last", start), first));
		store.store(List.of(first, event(project, "b", "prod", "again", start.plusSeconds(1))));
		assertThat(jdbc.sql("""
				SELECT fingerprint, title, event_count, first_seen, last_seen FROM issue
				WHERE project_id = ? ORDER BY fingerprint
				""").param(project).query((rs, i) -> List.of(rs.getString(1), rs.getString(2), rs.getLong(3),
						rs.getTimestamp(4).toInstant(), rs.getTimestamp(5).toInstant())).list())
			.containsExactly(List.of("a", "last", 3L, start, start.plusSeconds(10)),
					List.of("b", "again", 2L, start, start.plusSeconds(1)));
		for (String table : List.of("issue_env_stats", "issue_release_env_stats")) {
			assertThat(jdbc.sql("SELECT fingerprint || ':' || environment || ':' || s.event_count FROM " + table
					+ " s JOIN issue i ON i.id = s.issue_id WHERE i.project_id = ?")
				.param(project).query(String.class).list())
				.containsExactlyInAnyOrder("a:prod:2", "a:test:1", "b:prod:2");
		}
	}

	@ParameterizedTest
	@ValueSource(longs = { 1, 2, 3, 4, 5, 6, 7, 8 })
	void aBatchLeavesTheSameStateAsStoringItsEventsOneByOne(long seed) {
		long batched = project();
		long oneByOne = project();
		Random random = new Random(seed);
		for (int round = 0; round < 4; round++) {
			List<ProcessedEvent> batch = randomBatch(random, batched);
			store.store(batch);
			batch.forEach(event -> store.store(List.of(copyTo(oneByOne, event))));
			assertThat(aggregates(batched)).isNotEmpty().isEqualTo(aggregates(oneByOne));
			String fingerprint = "fp-" + random.nextInt(4);
			String status = random.nextBoolean() ? "resolved" : "muted";
			setStatus(batched, fingerprint, status);
			setStatus(oneByOne, fingerprint, status);
		}
	}

	@ParameterizedTest
	@ValueSource(longs = { 1, 2, 3, 4, 5, 6, 7, 8 })
	void expiringEventsLeavesTheSameNumbersAsNeverStoringThem(long seed) {
		long expired = project();
		long neverStored = project();
		Random random = new Random(seed);
		Instant cutoff = SEEN.plusSeconds(1800);
		for (int round = 0; round < 3; round++) {
			List<ProcessedEvent> batch = randomBatch(random, expired);
			store.store(batch);
			store.store(batch.stream().filter(event -> !event.timestamp().isBefore(cutoff))
				.map(event -> copyTo(neverStored, event)).toList());
		}

		int atMost = 7;
		int expiredInChunk;
		do {
			expiredInChunk = store.expireEvents(expired, cutoff, atMost).events();
		}
		while (expiredInChunk == atMost);

		assertThat(numbers(expired)).isNotEmpty().isEqualTo(numbers(neverStored));
	}

	@Test
	void aBatchReopensAResolvedIssueAndLeavesAMutedOneMutedWithoutAnnouncingEither() {
		long project = project();
		store.store(List.of(event(project, "resolved", "prod", "r", SEEN), event(project, "muted", "prod", "m", SEEN)));
		setStatus(project, "resolved", "resolved");
		setStatus(project, "muted", "muted");
		int announced = announcedTitles(project).size();

		store.store(List.of(event(project, "muted", "prod", "m", SEEN), event(project, "resolved", "prod", "r", SEEN),
				event(project, "new", "prod", "first", SEEN), event(project, "resolved", "prod", "r", SEEN),
				event(project, "new", "test", "second", SEEN)));

		assertThat(jdbc.sql("SELECT fingerprint || ':' || status || ':' || event_count FROM issue WHERE project_id = ?")
			.param(project).query(String.class).list())
			.containsExactlyInAnyOrder("resolved:unresolved:3", "muted:muted:2", "new:unresolved:2");
		assertThat(announced).isEqualTo(2);
		assertThat(announcedTitles(project).subList(announced, announcedTitles(project).size()))
			.containsExactly("first");
	}

	@Test
	void aPoisonEventCostsOnlyItselfAndEachNewIssueIsAnnouncedOnce() {
		long project = project();
		store.store(List.of(event(project, "a", "prod", "a1", SEEN), event(project, "b", "prod", "bad\0title", SEEN),
				event(project, "a", "prod", "a2", SEEN.plusSeconds(1)), event(project, "c", "prod", "c1", SEEN)));

		assertThat(jdbc.sql("SELECT fingerprint || ':' || title || ':' || event_count FROM issue WHERE project_id = ?")
			.param(project).query(String.class).list()).containsExactlyInAnyOrder("a:a2:2", "c:c1:1");
		assertThat(jdbc.sql("SELECT count(*) FROM event WHERE project_id = ?").param(project).query(Long.class).single())
			.isEqualTo(3);
		assertThat(announcedTitles(project)).containsExactly("a1", "c1");
		assertThat(meters.get("outpost.ingest.dropped").tag("stage", "store").counter().count()).isEqualTo(1);
	}

	@Test
	void concurrentBatchesAndStatusChangesLoseNoCounts() throws Exception {
		long project = project();
		int writers = 4;
		int batches = 25;
		AtomicBoolean storing = new AtomicBoolean(true);
		try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
			Future<?> triage = executor.submit(() -> {
				for (int i = 0; storing.get(); i++) {
					setStatus(project, "fp-" + i % 4, i % 3 == 0 ? "muted" : "resolved");
				}
			});
			List<Future<?>> stores = new ArrayList<>();
			for (int writer = 0; writer < writers; writer++) {
				stores.add(executor.submit(() -> {
					for (int i = 0; i < batches; i++) {
						store.store(IntStream.range(0, 20)
							.mapToObj(n -> event(project, "fp-" + n % 4, n % 2 == 0 ? "prod" : "test", "t", SEEN.plusSeconds(n)))
							.toList());
					}
				}));
			}
			try {
				for (Future<?> done : stores) {
					done.get();
				}
			}
			finally {
				storing.set(false);
			}
			triage.get();
		}
		long each = writers * batches * 20 / 4;
		assertThat(jdbc.sql("""
				SELECT fingerprint || ':' || event_count || ':' || (SELECT count(*) FROM event e WHERE e.issue_id = i.id)
				    || ':' || (SELECT sum(event_count) FROM issue_env_stats s WHERE s.issue_id = i.id)
				    || ':' || (SELECT sum(event_count) FROM issue_release_env_stats s WHERE s.issue_id = i.id)
				FROM issue i WHERE project_id = ?
				""").param(project).query(String.class).list())
			.containsExactlyInAnyOrderElementsOf(IntStream.range(0, 4)
				.mapToObj(n -> "fp-" + n + (":" + each).repeat(4)).toList());
		assertThat(announcedTitles(project)).hasSize(4);
	}

	@Test
	void theDuplicateProbeStaysOnTheKeyInAPartitionAnalyzedWhileEmpty(@Autowired JdbcConnectionDetails database)
			throws InterruptedException {
		var connectionWithoutCachedPlans = new SingleConnectionDataSource(database.getJdbcUrl(), database.getUsername(),
				database.getPassword(), true);
		store = storeOn(connectionWithoutCachedPlans);
		long project = project();
		Instant lastWeek = Instant.parse("2031-01-08T12:00:00Z");
		Instant newWeek = lastWeek.plus(7, ChronoUnit.DAYS);
		recreatePartition("event_p20310106", "2031-01-06", "2031-01-13");
		recreatePartition("event_p20310113", "2031-01-13", "2031-01-20");
		store.store(events(project, lastWeek, 100));
		jdbc.sql("ANALYZE event_p20310106").update();
		jdbc.sql("ANALYZE event_p20310113").update();

		for (int batch = 1; batch <= 12; batch++) {
			store.store(events(project, lastWeek.plusSeconds(batch), 100));
		}

		long keyScans = 0;
		for (int attempt = 0; attempt < 100 && keyScans < 100; attempt++) {
			Thread.sleep(50);
			store.store(events(project, newWeek.plusSeconds(attempt), 100));
			keyScans = jdbc.sql("SELECT idx_scan FROM pg_stat_user_indexes WHERE indexrelname = 'event_p20310113_pkey'")
				.query(Long.class).single();
		}
		assertThat(keyScans).as("probes answered by the key").isGreaterThanOrEqualTo(100);
		assertThat(jdbc.sql("SELECT seq_scan FROM pg_stat_user_tables WHERE relname = 'event_p20310113'")
			.query(Long.class).single()).as("a scan per probe would be hundreds").isLessThan(100);
		connectionWithoutCachedPlans.destroy();
	}

	@Test
	void expiringAChunkReadsOnlyThePartitionsItsEventsAreIn(@Autowired JdbcConnectionDetails database) {
		long project = project();
		Instant firstWeek = Instant.parse("2031-02-05T12:00:00Z");
		Instant secondWeek = firstWeek.plus(7, ChronoUnit.DAYS);
		Instant cutoff = firstWeek.plus(14, ChronoUnit.DAYS);
		store.store(Stream.of(firstWeek, secondWeek, cutoff).flatMap(week -> events(project, week, 3).stream()).toList());

		try (var recorder = new PlanRecorder(database)) {
			EventStore expiring = storeOn(recorder.jdbc(), recorder.dataSource());
			List<Integer> expired = Stream.generate(() -> expiring.expireEvents(project, cutoff, 2).events()).limit(4)
				.toList();

			assertThat(expired).containsExactly(2, 2, 2, 0);
			assertThat(recorder.deletesFrom(PartitionManager.EVENT))
				.extracting(delete -> delete.partitionsScanned(PartitionManager.EVENT))
				.containsExactly(Set.of("event_p20310203"), Set.of("event_p20310203", "event_p20310210"),
						Set.of("event_p20310210"), Set.of());
		}
	}

	private void recreatePartition(String name, String monday, String nextMonday) {
		jdbc.sql("DROP TABLE IF EXISTS " + name).update();
		jdbc.sql("CREATE TABLE " + name + " PARTITION OF event FOR VALUES FROM ('" + monday + " 00:00:00+00') TO ('"
				+ nextMonday + " 00:00:00+00')").update();
	}

	private List<ProcessedEvent> events(long project, Instant timestamp, int count) {
		return IntStream.range(0, count).mapToObj(i -> event(project, "fp", "prod", "t", timestamp.plusMillis(i))).toList();
	}

	private List<String> announcedTitles(long project) {
		return published.stream().map(NotificationOccurrence.NewIssue.class::cast)
			.filter(issue -> issue.projectId() == project).map(NotificationOccurrence.NewIssue::title).toList();
	}

	private long project() {
		String name = "batch-" + UUID.randomUUID();
		return jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id").param(name).param(name)
			.query(Long.class).single();
	}

	private void setStatus(long project, String fingerprint, String status) {
		jdbc.sql("UPDATE issue SET status = ? WHERE project_id = ? AND fingerprint = ?").param(status).param(project)
			.param(fingerprint).update();
	}

	private List<List<Map<String, Object>>> aggregates(long project) {
		return Stream.of("""
				SELECT fingerprint, title, culprit, level, status, first_seen, last_seen, event_count, users_affected
				FROM issue WHERE project_id = ? ORDER BY id
				""", """
				SELECT i.fingerprint, s.environment, s.event_count, s.last_seen
				FROM issue_env_stats s JOIN issue i ON i.id = s.issue_id WHERE i.project_id = ? ORDER BY 1, 2
				""", """
				SELECT i.fingerprint, s.release, s.environment, s.event_count, s.first_seen, s.last_seen
				FROM issue_release_env_stats s JOIN issue i ON i.id = s.issue_id WHERE i.project_id = ? ORDER BY 1, 2, 3
				""").map(sql -> jdbc.sql(sql).param(project).query().listOfRows()).toList();
	}

	private List<List<Map<String, Object>>> numbers(long project) {
		List<List<Map<String, Object>>> numbers = aggregates(project);
		numbers.getFirst().forEach(issue -> issue.keySet().removeAll(List.of("title", "culprit", "level")));
		numbers.getFirst().sort(Comparator.comparing(issue -> (String) issue.get("fingerprint")));
		return numbers;
	}

	private List<ProcessedEvent> randomBatch(Random random, long project) {
		List<String> texts = Arrays.asList(null, "plain", "NULL", "a,\"b\"\\c{}", "漢字 🔥");
		List<String> releases = Arrays.asList(null, " ", "shop@1", "shop@2");
		List<ProcessedEvent> batch = new ArrayList<>();
		for (int i = 0; i < 40; i++) {
			if (i > 0 && random.nextInt(8) == 0) {
				batch.add(batch.get(random.nextInt(i)));
				continue;
			}
			String culprit = texts.get(random.nextInt(5));
			batch.add(new ProcessedEvent(UUID.randomUUID(), project, random.nextBoolean() ? "prod" : "test",
					releases.get(random.nextInt(4)), SEEN.plusSeconds(random.nextInt(3600)), null,
					random.nextBoolean() ? "error" : "warning", "boom", null, "title " + texts.get(random.nextInt(5)), culprit,
					"fp-" + random.nextInt(4), texts.get(random.nextInt(5)), "{}", new byte[0], "none"));
		}
		return batch;
	}

	private static ProcessedEvent copyTo(long project, ProcessedEvent event) {
		return new ProcessedEvent(new UUID(~event.id().getMostSignificantBits(), event.id().getLeastSignificantBits()),
				project, event.environment(), event.release(), event.timestamp(), event.traceId(), event.level(),
				event.message(), event.exceptionType(), event.title(), event.culprit(), event.fingerprint(),
				event.userIdent(), event.data(), event.rawGzip(), event.symbolicationStatus());
	}

	private ProcessedEvent event(long project, String fingerprint, String environment, String title, Instant timestamp) {
		return new ProcessedEvent(UUID.randomUUID(), project, environment, "shop@1", timestamp, null, "error", "boom",
				"RuntimeException", title, null, fingerprint, null, "{}", new byte[0], "none");
	}
}
