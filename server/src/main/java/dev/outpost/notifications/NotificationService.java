package dev.outpost.notifications;

import dev.outpost.config.OutpostProperties;
import dev.outpost.logging.LogThrottle;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.OptionalLong;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class NotificationService implements NotificationPublisher, SmartLifecycle {

	public record TestSendResult(Status status, String errorDetail) {

		public enum Status {
			NOT_FOUND, DISABLED, SENT, FAILED, UNAVAILABLE
		}

		static TestSendResult of(Status status) {
			return new TestSendResult(status, null);
		}
	}

	private record MatchedChannel(long id, String type, String url) {
	}

	private record ChannelRow(long id, String name, String type, String url, boolean enabled) {
	}

	private static final Logger log = LoggerFactory.getLogger(NotificationService.class);

	static final int RATE_CAP_PER_MINUTE = 10;

	private static final int RATE_LOCK_NAMESPACE = 0x4E4F5449;

	private static final int STOPS_AFTER_INGEST = 2_147_481_597;

	private static final Duration TIME_TO_REPORT_WHAT_WAS_CUT_OFF = Duration.ofSeconds(1);

	private final JdbcClient jdbc;
	private final NotificationFormatters formatters;
	private final WebhookSender sender;
	private final NotificationLinks links;
	private final TransactionTemplate rateLimitTransaction;
	private final Duration shutdownTimeout;
	private final Set<Future<?>> testSends = ConcurrentHashMap.newKeySet();
	private final LogThrottle suppressionLines = new LogThrottle(Duration.ofMinutes(1));
	private final LogThrottle failureLines = new LogThrottle(Duration.ofMinutes(1));

	private ExecutorService deliveries;
	private volatile boolean running;
	private volatile boolean cutOff;
	private volatile boolean closing;

	public NotificationService(JdbcClient jdbc, NotificationFormatters formatters, WebhookSender sender,
			OutpostProperties properties, PlatformTransactionManager transactionManager,
			@Value("${outpost.notifications.shutdown-timeout:5s}") Duration shutdownTimeout) {
		this.jdbc = jdbc;
		this.formatters = formatters;
		this.sender = sender;
		this.links = new NotificationLinks(properties.baseUrl());
		this.rateLimitTransaction = new TransactionTemplate(transactionManager);
		this.shutdownTimeout = shutdownTimeout;
	}

	@Override
	public synchronized void start() {
		if (running) {
			return;
		}
		running = true;
		cutOff = false;
		closing = false;
		deliveries = Executors.newThreadPerTaskExecutor(Thread.ofVirtual().name("notify-", 0).factory());
	}

	@Override
	public synchronized void stop() {
		running = false;
		if (deliveries == null) {
			return;
		}
		deliveries.shutdown();
		if (!deliveriesEndWithin(shutdownTimeout)) {
			cutOff = true;
			deliveries.shutdownNow();
			deliveriesEndWithin(TIME_TO_REPORT_WHAT_WAS_CUT_OFF);
		}
	}

	private boolean deliveriesEndWithin(Duration limit) {
		try {
			return deliveries.awaitTermination(limit.toNanos(), TimeUnit.NANOSECONDS);
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			return false;
		}
	}

	@EventListener(ContextClosedEvent.class)
	void cutOffTestSends() {
		closing = true;
		testSends.forEach(testSend -> testSend.cancel(true));
	}

	@Override
	public boolean isRunning() {
		return running;
	}

	@Override
	public int getPhase() {
		return STOPS_AFTER_INGEST;
	}

	@Override
	public void publish(NotificationOccurrence occurrence) {
		ExecutorService executor = this.deliveries;
		if (!running || executor == null) {
			logNotSent(occurrence);
			return;
		}
		try {
			executor.submit(() -> deliverSafely(occurrence));
		}
		catch (RejectedExecutionException e) {
			logNotSent(occurrence);
		}
	}

	private void deliverSafely(NotificationOccurrence occurrence) {
		try {
			deliver(occurrence);
		}
		catch (RuntimeException e) {
			if (!running) {
				log.warn("stopped before notification {} for {} reached all its channels: {}",
						occurrence.triggerType(), subject(occurrence), e.getClass().getSimpleName());
				return;
			}
			failureLines.suppressedSinceLastLine(occurrence.triggerType())
				.ifPresent(suppressed -> log.error(
						"notification {} for project {} failed; its remaining channels were skipped ({} more suppressed)",
						occurrence.triggerType(), projectId(occurrence), suppressed, e));
		}
	}

	private static void logNotSent(NotificationOccurrence occurrence) {
		log.warn("stopped before notification {} for {} was sent", occurrence.triggerType(), subject(occurrence));
	}

	private static void logCutOff(NotificationOccurrence occurrence, long channelId) {
		log.warn("stopped before notification {} for {} was delivered to channel {}", occurrence.triggerType(),
				subject(occurrence), channelId);
	}

	private static String subject(NotificationOccurrence occurrence) {
		return switch (occurrence) {
			case NotificationOccurrence.NewIssue issue -> "issue " + issue.issueId() + " of project " + issue.projectId();
			case NotificationOccurrence.IncidentStarted incident ->
				"monitor " + incident.monitorId() + " of project " + incident.projectId();
			case NotificationOccurrence.IncidentResolved incident ->
				"monitor " + incident.monitorId() + " of project " + incident.projectId();
			case NotificationOccurrence.Test test -> "channel " + test.channelId();
		};
	}

	private static Long projectId(NotificationOccurrence occurrence) {
		return switch (occurrence) {
			case NotificationOccurrence.NewIssue issue -> issue.projectId();
			case NotificationOccurrence.IncidentStarted incident -> incident.projectId();
			case NotificationOccurrence.IncidentResolved incident -> incident.projectId();
			case NotificationOccurrence.Test test -> null;
		};
	}

	private void deliver(NotificationOccurrence occurrence) {
		switch (occurrence) {
			case NotificationOccurrence.NewIssue issue -> deliverNewIssue(issue);
			case NotificationOccurrence.IncidentStarted incident ->
				deliverIncident(incident, incident.projectId(), incident.environment(), incident.monitorUrl());
			case NotificationOccurrence.IncidentResolved incident ->
				deliverIncident(incident, incident.projectId(), incident.environment(), incident.monitorUrl());
			case NotificationOccurrence.Test test -> deliverTest(test);
		}
	}

	private void deliverNewIssue(NotificationOccurrence.NewIssue occurrence) {
		NotificationContext context = resolveContext(occurrence.projectId(), links.forOccurrence(occurrence));
		if (context == null) {
			return;
		}
		deliverToMatches(occurrence, context, occurrence.projectId(), occurrence.environment(),
				occurrence.triggerType() + ": " + occurrence.title());
	}

	private void deliverIncident(NotificationOccurrence occurrence, long projectId, String environment,
			String monitorUrl) {
		NotificationContext context = resolveContext(projectId, links.forOccurrence(occurrence));
		if (context == null) {
			return;
		}
		deliverToMatches(occurrence, context, projectId, environment,
				occurrence.triggerType() + ": " + monitorUrl);
	}

	private void deliverToMatches(NotificationOccurrence occurrence, NotificationContext context, long projectId,
			String environment, String summary) {
		List<MatchedChannel> matches = matchChannels(occurrence.triggerType(), projectId, environment);
		log.debug("notification {} for project {} matched {} channels", occurrence.triggerType(), projectId,
				matches.size());
		if (matches.isEmpty()) {
			return;
		}
		Map<String, String> payloadByType = new HashMap<>();
		for (MatchedChannel channel : matches) {
			if (cutOff) {
				logCutOff(occurrence, channel.id());
				continue;
			}
			String payload = payloadByType.computeIfAbsent(channel.type(),
					type -> formatters.format(type, occurrence, context));
			OptionalLong reserved = reserveSlot(channel.id(), occurrence.triggerType(), summary);
			if (reserved.isEmpty()) {
				logSuppressed(channel.id(), occurrence.triggerType());
				continue;
			}
			long sendingSince = System.nanoTime();
			WebhookSender.Result result = sender.send(channel.url(), payload);
			boolean interrupted = Thread.interrupted();
			if (interrupted && !result.success()) {
				logCutOff(occurrence, channel.id());
			}
			else {
				logDelivery(channel.id(), reserved.getAsLong(), occurrence.triggerType(), result, sendingSince);
			}
			recordOutcome(reserved.getAsLong(), result);
		}
	}

	private void logSuppressed(long channelId, String triggerType) {
		suppressionLines.suppressedSinceLastLine(channelId)
			.ifPresent(unlogged -> log.warn(
					"notifications suppressed for channel {}: over {} a minute, trigger {} ({} more since the last line)",
					channelId, RATE_CAP_PER_MINUTE, triggerType, unlogged));
	}

	private static void logDelivery(long channelId, long historyId, String triggerType, WebhookSender.Result result,
			long sendingSince) {
		long tookMillis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - sendingSince);
		if (result.success()) {
			log.debug("notification delivered: channel {}, history {}, trigger {}, {} attempts, {} ms", channelId,
					historyId, triggerType, result.attempts(), tookMillis);
		}
		else {
			log.warn("notification given up: channel {}, history {}, trigger {}, {} attempts, {} ms, cause {}",
					channelId, historyId, triggerType, result.attempts(), tookMillis, result.loggableCause());
		}
	}

	private OptionalLong reserveSlot(long channelId, String triggerType, String summary) {
		return rateLimitTransaction.execute(status -> {
			lockChannelForRate(channelId);
			long recent = jdbc.sql("""
					SELECT count(*) FROM notification_history
					WHERE channel_id = ?
					  AND status <> 'suppressed'
					  AND created_at > now() - interval '1 minute'
					""").param(channelId).query(Long.class).single();
			if (recent >= RATE_CAP_PER_MINUTE) {
				jdbc.sql("""
						INSERT INTO notification_history (channel_id, trigger_type, status, summary, error_detail)
						VALUES (?, ?, 'suppressed', ?, ?)
						""")
					.param(channelId)
					.param(triggerType)
					.param(summary)
					.param("rate limit: over " + RATE_CAP_PER_MINUTE + " notifications/minute for this channel")
					.update();
				return OptionalLong.empty();
			}
			return OptionalLong.of(insertPending(channelId, triggerType, summary));
		});
	}

	private void lockChannelForRate(long channelId) {
		jdbc.sql("SELECT pg_advisory_xact_lock(?, ?)")
			.param(RATE_LOCK_NAMESPACE)
			.param(Long.hashCode(channelId))
			.query(rs -> {
			});
	}

	private TestSendResult deliverTest(NotificationOccurrence.Test occurrence) {
		ChannelRow channel = loadChannel(occurrence.channelId());
		if (channel == null) {
			return TestSendResult.of(TestSendResult.Status.NOT_FOUND);
		}
		if (!channel.enabled()) {
			return TestSendResult.of(TestSendResult.Status.DISABLED);
		}
		String payload = formatters.format(channel.type(), occurrence,
				new NotificationContext(null, null, links.forOccurrence(occurrence)));
		String summary = "test: " + channel.name();
		long historyId = insertPending(channel.id(), occurrence.triggerType(), summary);
		WebhookSender.Result result = sender.send(channel.url(), payload);
		Thread.interrupted();
		log.debug("test notification: channel {}, history {}, success {}, {} attempts, cause {}", channel.id(), historyId,
				result.success(), result.attempts(), result.loggableCause());
		recordOutcome(historyId, result);
		return new TestSendResult(result.success() ? TestSendResult.Status.SENT : TestSendResult.Status.FAILED,
				result.errorDetail());
	}

	public TestSendResult testSend(long channelId) {
		ChannelRow channel = loadChannel(channelId);
		if (channel == null) {
			return TestSendResult.of(TestSendResult.Status.NOT_FOUND);
		}
		if (!channel.enabled()) {
			return TestSendResult.of(TestSendResult.Status.DISABLED);
		}
		ExecutorService executor = this.deliveries;
		if (!running || executor == null) {
			return TestSendResult.of(TestSendResult.Status.UNAVAILABLE);
		}
		NotificationOccurrence.Test occurrence = new NotificationOccurrence.Test(channel.id(), channel.name(),
				Instant.now());
		try {
			Future<TestSendResult> future = executor.submit(() -> deliverTest(occurrence));
			testSends.add(future);
			if (closing) {
				future.cancel(true);
			}
			try {
				return future.get();
			}
			finally {
				testSends.remove(future);
			}
		}
		catch (RejectedExecutionException | CancellationException e) {
			return TestSendResult.of(TestSendResult.Status.UNAVAILABLE);
		}
		catch (ExecutionException e) {
			log.error("test notification to channel {} failed unexpectedly", channelId, e.getCause());
			return new TestSendResult(TestSendResult.Status.FAILED, e.getCause().toString());
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			return TestSendResult.of(TestSendResult.Status.UNAVAILABLE);
		}
	}

	private ChannelRow loadChannel(long channelId) {
		return jdbc.sql("SELECT id, name, type, url, enabled FROM notification_channel WHERE id = ?")
			.param(channelId)
			.query((rs, i) -> new ChannelRow(rs.getLong("id"), rs.getString("name"), rs.getString("type"),
					rs.getString("url"), rs.getBoolean("enabled")))
			.optional()
			.orElse(null);
	}

	private NotificationContext resolveContext(long projectId, String link) {
		return jdbc.sql("SELECT slug, name FROM project WHERE id = ?")
			.param(projectId)
			.query((rs, i) -> new NotificationContext(rs.getString("name"), rs.getString("slug"), link))
			.optional()
			.orElse(null);
	}

	private List<MatchedChannel> matchChannels(String triggerType, long projectId, String environment) {
		return jdbc.sql("""
				SELECT id, type, url FROM notification_channel
				WHERE enabled = true
				  AND ? = ANY(triggers)
				  AND (cardinality(project_filter) = 0 OR ? = ANY(project_filter))
				  AND (cardinality(environment_filter) = 0 OR ? = ANY(environment_filter))
				""")
			.param(triggerType)
			.param(projectId)
			.param(environment)
			.query((rs, i) -> new MatchedChannel(rs.getLong("id"), rs.getString("type"), rs.getString("url")))
			.list();
	}

	private long insertPending(long channelId, String triggerType, String summary) {
		return jdbc.sql("""
				INSERT INTO notification_history (channel_id, trigger_type, status, summary)
				VALUES (?, ?, 'pending', ?)
				RETURNING id
				""").param(channelId).param(triggerType).param(summary).query(Long.class).single();
	}

	private void recordOutcome(long historyId, WebhookSender.Result result) {
		jdbc.sql("""
				UPDATE notification_history
				SET status = ?, error_detail = ?, updated_at = now()
				WHERE id = ?
				""")
			.param(result.success() ? "sent" : "failed")
			.param(result.errorDetail())
			.param(historyId)
			.update();
	}
}
