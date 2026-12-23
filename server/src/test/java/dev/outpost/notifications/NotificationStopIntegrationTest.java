package dev.outpost.notifications;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import dev.outpost.TestcontainersConfiguration;
import dev.outpost.config.OutpostProperties;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.sql.Connection;
import java.sql.Statement;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
@ExtendWith(OutputCaptureExtension.class)
class NotificationStopIntegrationTest {

	@Autowired
	JdbcClient jdbc;

	@Autowired
	NotificationService notifications;

	@Autowired
	NotificationFormatters formatters;

	@Autowired
	WebhookSender sender;

	@Autowired
	OutpostProperties properties;

	@Autowired
	PlatformTransactionManager transactionManager;

	@Autowired
	DataSource dataSource;

	final CountDownLatch silentRequest = new CountDownLatch(1);

	final AtomicInteger silentRequests = new AtomicInteger();

	final AtomicInteger requests = new AtomicInteger();

	final CountDownLatch firstRequest = new CountDownLatch(1);

	final CountDownLatch answerFirstRequest = new CountDownLatch(1);

	HttpServer receiver;

	long projectId;

	@BeforeEach
	void setUp() throws IOException {
		jdbc.sql("DELETE FROM notification_history").update();
		jdbc.sql("DELETE FROM notification_channel").update();
		projectId = jdbc.sql("INSERT INTO project (slug, name) VALUES (?, ?) RETURNING id")
			.param("stop-" + UUID.randomUUID())
			.param("Stop " + UUID.randomUUID())
			.query(Long.class)
			.single();
		receiver = HttpServer.create(new InetSocketAddress(0), 0);
		receiver.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
		receiver.createContext("/refuses-the-first-request", exchange -> {
			boolean first = requests.incrementAndGet() == 1;
			if (first) {
				firstRequest.countDown();
				awaitUninterruptibly(answerFirstRequest);
			}
			exchange.sendResponseHeaders(first ? 503 : 200, -1);
			exchange.close();
		});
		receiver.createContext("/silent", exchange -> {
			silentRequests.incrementAndGet();
			silentRequest.countDown();
			awaitUninterruptibly(answerFirstRequest);
			exchange.close();
		});
		receiver.start();
	}

	@AfterEach
	void tearDown() {
		answerFirstRequest.countDown();
		receiver.stop(0);
		notifications.start();
	}

	@Test
	void aStopLetsARunningDeliveryFinishRetriesIncluded() throws Exception {
		long channelId = createChannel("/refuses-the-first-request");
		notifications.publish(newIssue());
		assertThat(firstRequest.await(30, TimeUnit.SECONDS)).isTrue();

		CompletableFuture<Void> stopping = CompletableFuture.runAsync(notifications::stop);

		assertThatThrownBy(() -> stopping.get(200, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
		answerFirstRequest.countDown();
		stopping.get(30, TimeUnit.SECONDS);
		assertThat(requests).hasValue(2);
		assertThat(status(channelId)).isEqualTo("sent");
	}

	@Test
	void aStopCutsOffWhatOutlastsItsTimeAndLogsEveryUndeliveredNotification(CapturedOutput output) throws Exception {
		long oneChannel = createChannel("/silent?token=s3cr3t");
		long otherChannel = createChannel("/silent?token=s3cr3t");
		NotificationService impatient = service(Duration.ofMillis(100));
		impatient.start();
		impatient.publish(newIssue());
		assertThat(silentRequest.await(30, TimeUnit.SECONDS)).isTrue();

		impatient.stop();

		String undelivered = "stopped before notification new_issue for issue 77 of project " + projectId
				+ " was delivered to channel ";
		assertThat(output).contains(undelivered + oneChannel)
			.contains(undelivered + otherChannel)
			.doesNotContain("s3cr3t");
		assertThat(silentRequests).hasValue(1);
		assertThat(jdbc.sql("SELECT status FROM notification_history").query(String.class).list())
			.containsExactly("failed");
	}

	@Test
	void aDeliveryCutOffBeforeItReachedAChannelIsLogged(CapturedOutput output) throws Exception {
		createChannel("/silent");
		NotificationService impatient = service(Duration.ofMillis(100));
		impatient.start();
		try (Connection gate = dataSource.getConnection()) {
			gate.setAutoCommit(false);
			try (Statement statement = gate.createStatement()) {
				statement.execute("LOCK TABLE notification_channel IN ACCESS EXCLUSIVE MODE");
			}
			impatient.publish(newIssue());
			impatient.stop();
			gate.rollback();
		}

		assertThat(output).contains("stopped before notification new_issue for issue 77 of project " + projectId
				+ " reached all its channels: ");
		assertThat(silentRequest.getCount()).isEqualTo(1);
	}

	@Test
	void aNotificationPublishedAfterTheStopIsLogged(CapturedOutput output) {
		NotificationService stopped = service(Duration.ofMillis(100));
		stopped.start();
		stopped.stop();
		Instant now = Instant.now();

		stopped.publish(newIssue());
		stopped.publish(new NotificationOccurrence.IncidentStarted(projectId, 5, "https://a.test/?s3cr3t", "prod",
				"s3cr3t", now));
		stopped.publish(new NotificationOccurrence.IncidentResolved(projectId, 6, "https://a.test/?s3cr3t", "prod", now,
				now, Duration.ZERO));

		assertThat(output)
			.contains("stopped before notification new_issue for issue 77 of project " + projectId + " was sent")
			.contains("stopped before notification incident_started for monitor 5 of project " + projectId + " was sent")
			.contains("stopped before notification incident_resolved for monitor 6 of project " + projectId + " was sent")
			.doesNotContain("s3cr3t");
	}

	@Test
	void aStopWithNothingToDeliverWaitsForNothing() throws Exception {
		CompletableFuture.runAsync(notifications::stop).get(2, TimeUnit.SECONDS);

		assertThat(notifications.isRunning()).isFalse();
	}

	@Test
	void testSendsDoNotHoldUpTheStopOfTheApplication() throws Exception {
		long channelId = createChannel("/silent");
		AnnotationConfigApplicationContext application = new AnnotationConfigApplicationContext();
		application.registerBean(NotificationService.class, () -> service(Duration.ofSeconds(5)));
		application.registerBean(TestSendDuringTheStop.class,
				() -> new TestSendDuringTheStop(application.getBean(NotificationService.class), channelId));
		application.refresh();
		CompletableFuture<NotificationService.TestSendResult> running = CompletableFuture
			.supplyAsync(() -> application.getBean(NotificationService.class).testSend(channelId));
		assertThat(silentRequest.await(30, TimeUnit.SECONDS)).isTrue();
		TestSendDuringTheStop late = application.getBean(TestSendDuringTheStop.class);

		CompletableFuture.runAsync(application::close).get(5, TimeUnit.SECONDS);

		assertThat(running.get(5, TimeUnit.SECONDS).status())
			.isEqualTo(NotificationService.TestSendResult.Status.UNAVAILABLE);
		assertThat(late.result.status()).isEqualTo(NotificationService.TestSendResult.Status.UNAVAILABLE);
		assertThat(jdbc.sql("SELECT status FROM notification_history WHERE channel_id = ? ORDER BY id LIMIT 1")
			.param(channelId)
			.query(String.class)
			.single()).isEqualTo("failed");
	}

	private static final class TestSendDuringTheStop implements SmartLifecycle {

		private final NotificationService notifications;

		private final long channelId;

		private volatile boolean running;

		private volatile NotificationService.TestSendResult result;

		private TestSendDuringTheStop(NotificationService notifications, long channelId) {
			this.notifications = notifications;
			this.channelId = channelId;
		}

		@Override
		public void start() {
			running = true;
		}

		@Override
		public void stop() {
			running = false;
			result = notifications.testSend(channelId);
		}

		@Override
		public boolean isRunning() {
			return running;
		}
	}

	private NotificationService service(Duration shutdownTimeout) {
		return new NotificationService(jdbc, formatters, sender, properties, transactionManager, shutdownTimeout);
	}

	private NotificationOccurrence newIssue() {
		return new NotificationOccurrence.NewIssue(projectId, 77, "TypeError", "cart.js", "prod", Instant.now());
	}

	private String status(long channelId) {
		return jdbc.sql("SELECT status FROM notification_history WHERE channel_id = ?")
			.param(channelId)
			.query(String.class)
			.single();
	}

	private long createChannel(String path) {
		return jdbc.sql("""
				INSERT INTO notification_channel (name, type, url, enabled, triggers, project_filter, environment_filter)
				VALUES (?, 'generic_json', ?, true, '{new_issue}', ARRAY[?::bigint], '{}')
				RETURNING id
				""")
			.param("ch-" + UUID.randomUUID())
			.param("http://localhost:" + receiver.getAddress().getPort() + path)
			.param(projectId)
			.query(Long.class)
			.single();
	}

	private static void awaitUninterruptibly(CountDownLatch latch) {
		try {
			latch.await(30, TimeUnit.SECONDS);
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
		}
	}
}
