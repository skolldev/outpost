package dev.outpost.pipeline;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;

import dev.outpost.TestcontainersConfiguration;
import dev.outpost.db.PartitionManager;
import dev.outpost.ingest.IngestMetrics;
import dev.outpost.notifications.NotificationOccurrence;
import dev.outpost.notifications.NotificationPublisher;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
		"outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class EventStoreDifferentialTest {

	private static final int SEEDS = Integer.getInteger("differential.seeds", 300);
	private static final List<String> TEXT = java.util.Arrays.asList("plain", "", " ", "NULL", "null", "a,b", "{a}", "\"q\"", "back\\slash",
			"tab\tnew\nline", "ünïcødé 漢字 🔥", "lone \ud800 surrogate", "'; DROP TABLE issue; --", "$1 ? :x", "\\N", "{\"a\",NULL}");
	private static final List<String> RELEASES = java.util.Arrays.asList(null, "", "  ", "\t", "\u2003", "shop@1", "shop@2", "NULL", "a,\"b\"\\c");
	private static final List<String> ENVIRONMENTS = List.of("prod", "test", "PROD", "", "NULL", "e,{}\"");
	private static final List<String> USERS = java.util.Arrays.asList(null, null, "alice", "bob", "", "NULL", "10.0.0.1", "x".repeat(9000));
	private static final List<String> LEVELS = List.of("error", "warning", "fatal", "weird");

	@Autowired JdbcTemplate jdbc;
	@Autowired PlatformTransactionManager transactions;
	@Autowired PartitionManager partitions;
	@Autowired ObjectMapper mapper;
	@Autowired EventIssueLock lock;
	@Autowired TelemetryOrigins origins;

	private interface Store { void store(List<ProcessedEvent> batch); }

	private final class Side {
		final long[] projects = new long[2];
		final long idMask;
		final List<NotificationOccurrence.NewIssue> published = new ArrayList<>();
		final SimpleMeterRegistry meters = new SimpleMeterRegistry();
		final Store store;

		Side(boolean baseline, long idMask) {
			this.idMask = idMask;
			for (int i = 0; i < 2; i++) {
				String name = "diff-" + UUID.randomUUID();
				projects[i] = jdbc.queryForObject("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id", Long.class, name, name);
			}
			NotificationPublisher publisher = mock(NotificationPublisher.class);
			doAnswer(call -> published.add(call.getArgument(0))).when(publisher).publish(any());
			IngestMetrics metrics = new IngestMetrics(meters);
			store = baseline
					? new BaselineEventStore(jdbc, transactions, partitions, mapper, lock, publisher, metrics, origins)::store
					: new EventStore(jdbc, transactions, partitions, lock, publisher, metrics, origins)::store;
		}

		ProcessedEvent mine(ProcessedEvent e) {
			return new ProcessedEvent(new UUID(e.id().getMostSignificantBits() ^ idMask, e.id().getLeastSignificantBits()),
					projects[(int) e.projectId()], e.environment(), e.release(), e.timestamp(), e.traceId(), e.level(), e.message(),
					e.exceptionType(), e.title(), e.culprit(), e.fingerprint(), e.userIdent(), e.data(), e.rawGzip(), e.symbolicationStatus());
		}

		void apply(int project, String fingerprint, String status, boolean drops) {
			jdbc.update("UPDATE issue SET status = ?, drops_new_events = ? WHERE project_id = ? AND fingerprint = ?", status, drops,
					projects[project], fingerprint);
		}

		Map<String, Object> state() {
			Map<String, Object> state = new LinkedHashMap<>();
			for (int p = 0; p < 2; p++) {
				long id = projects[p];
				state.put(p + " issues in id order", jdbc.queryForList("""
						SELECT fingerprint, title, culprit, level, status, drops_new_events, first_seen, last_seen, event_count,
						       users_affected, dropped_event_count, last_dropped_at
						FROM issue WHERE project_id = ? ORDER BY id""", id));
				state.put(p + " environments", jdbc.queryForList("""
						SELECT fingerprint, s.environment, s.event_count, s.last_seen FROM issue_env_stats s JOIN issue i ON i.id = s.issue_id
						WHERE i.project_id = ? ORDER BY 1, 2""", id));
				state.put(p + " releases", jdbc.queryForList("""
						SELECT fingerprint, s.release, s.environment, s.event_count, s.first_seen, s.last_seen, s.project_id = i.project_id AS own
						FROM issue_release_env_stats s JOIN issue i ON i.id = s.issue_id WHERE i.project_id = ? ORDER BY 1, 2, 3""", id));
				state.put(p + " users", jdbc.queryForList("""
						SELECT fingerprint, s.user_ident_hash FROM issue_user_stats s JOIN issue i ON i.id = s.issue_id
						WHERE i.project_id = ? ORDER BY 1, 2""", id));
				state.put(p + " events", jdbc.queryForList("""
						SELECT substring(e.id::text, 19) AS tail, i.fingerprint, e.environment, e.release, e.timestamp, e.trace_id, e.level, e.message,
						       e.exception_type, e.user_ident, e.data::text, e.symbolication_status
						FROM event e LEFT JOIN issue i ON i.id = e.issue_id WHERE e.project_id = ? ORDER BY 1, 5""", id));
				state.put(p + " known", jdbc.queryForList("""
						SELECT 'e' AS k, name, NULL AS env, NULL::timestamptz AS at FROM environment WHERE project_id = ?
						UNION ALL SELECT 'r', version, NULL, NULL FROM release WHERE project_id = ?
						UNION ALL SELECT 'f', release, environment, first_seen FROM release_first_seen WHERE project_id = ?
						ORDER BY 1, 2, 3""", id, id, id));
			}
			Map<Long, String> fingerprints = new LinkedHashMap<>();
			jdbc.query("SELECT id, project_id, fingerprint FROM issue WHERE project_id IN (?, ?)",
					rs -> { fingerprints.put(rs.getLong(1), (rs.getLong(2) == projects[0] ? "0" : "1") + rs.getString(3)); }, projects[0], projects[1]);
			state.put("notifications in order", published.stream().map(n -> java.util.Arrays.asList(fingerprints.get(n.issueId()),
					n.title(), n.culprit(), n.environment(), n.firstSeen())).toList());
			state.put("meters", meters.getMeters().stream().filter(m -> m instanceof io.micrometer.core.instrument.Counter)
					.map(m -> m.getId().getName() + m.getId().getTags() + ((io.micrometer.core.instrument.Counter) m).count()).sorted().toList());
			return state;
		}
	}

	@Test
	void bothImplementationsLeaveTheSameState() {
		int poisoned = 0, dropped = 0, events = 0, issues = 0, reopened = 0;
		for (int seed = 0; seed < SEEDS; seed++) {
			Random random = new Random(seed);
			Side before = new Side(true, 0);
			Side after = new Side(false, 0x5a5a5a5a5a5a5a5aL);
			int fingerprints = List.of(1, 3, 12, 400).get(random.nextInt(4));
			boolean poison = random.nextInt(4) == 0;
			List<ProcessedEvent> history = new ArrayList<>();
			for (int round = 0; round < 6; round++) {
				List<ProcessedEvent> batch = new ArrayList<>();
				int size = 1 + random.nextInt(seed % 25 == 0 ? 500 : 60);
				for (int i = 0; i < size; i++) {
					ProcessedEvent e = !history.isEmpty() && random.nextInt(6) == 0 ? history.get(random.nextInt(history.size()))
							: event(random, fingerprints, poison);
					if (random.nextInt(40) == 0) {
						e = withTimestamp(e, e.timestamp().plusSeconds(1));
					}
					history.add(e);
					batch.add(e);
				}
				before.store.store(batch.stream().map(before::mine).toList());
				after.store.store(batch.stream().map(after::mine).toList());
				assertThat(after.state()).as("seed %d round %d", seed, round).isEqualTo(before.state());
				for (int change = random.nextInt(4); change > 0; change--) {
					int project = random.nextInt(2);
					String fingerprint = fingerprint(random.nextInt(fingerprints));
					String status = List.of("resolved", "resolved", "muted", "unresolved").get(random.nextInt(4));
					boolean drops = status.equals("muted") && random.nextBoolean();
					before.apply(project, fingerprint, status, drops);
					after.apply(project, fingerprint, status, drops);
				}
				events += size;
			}
			issues += after.published.size();
			poisoned += (int) after.meters.get("outpost.ingest.dropped").tag("stage", "store").counter().count();
			dropped += jdbc.queryForObject("SELECT COALESCE(sum(dropped_event_count), 0) FROM issue WHERE project_id = ?", Integer.class, after.projects[0]);
		}
		System.out.printf("DIFFERENTIAL store: %d seeds, %d events, %d new issues, %d poison rows, %d drops of muted, all states identical%n",
				SEEDS, events, issues, poisoned, dropped);
		assertThat(poisoned).isPositive();
		assertThat(dropped).isPositive();
	}

	private static <T> T pick(Random random, List<T> values) { return values.get(random.nextInt(values.size())); }

	private static String fingerprint(int n) { return "fp-" + n; }

	private ProcessedEvent event(Random random, int fingerprints, boolean poison) {
		boolean bad = poison && random.nextInt(20) == 0;
		int field = random.nextInt(3);
		Instant base = Instant.now().truncatedTo(ChronoUnit.DAYS).minus(Duration.ofDays(1));
		Instant timestamp = base.minusSeconds(random.nextInt(14 * 86400)).plusNanos(random.nextInt(1_000_000) * 1000L);
		return new ProcessedEvent(new UUID(random.nextLong(), random.nextLong()), random.nextInt(4) == 0 ? 1 : 0,
				pick(random, ENVIRONMENTS), bad && field == 0 ? "nul\0" : pick(random, RELEASES), timestamp, random.nextBoolean() ? null : "trace",
				pick(random, LEVELS), bad && field == 1 ? "nul\0" : pick(random, TEXT), random.nextBoolean() ? null : "Boom",
				bad && field == 2 ? "nul\0" : pick(random, TEXT), random.nextInt(3) == 0 ? null : pick(random, TEXT),
				fingerprint(random.nextInt(fingerprints)), pick(random, USERS), mapper.createObjectNode().put("n", random.nextInt()).toString(), new byte[] { 1 }, "none");
	}

	private static ProcessedEvent withTimestamp(ProcessedEvent e, Instant timestamp) {
		return new ProcessedEvent(e.id(), e.projectId(), e.environment(), e.release(), timestamp, e.traceId(), e.level(), e.message(),
				e.exceptionType(), e.title(), e.culprit(), e.fingerprint(), e.userIdent(), e.data(), e.rawGzip(), e.symbolicationStatus());
	}
}
