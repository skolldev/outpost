package dev.outpost.notifications;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class WebhookSenderTest {

	private static final String BODY_THAT_NEVER_ENDS = "Content-Length: 100\r\n\r\nhalf an answer";

	private static final int LONGER_THAN_EVERY_ATTEMPT_SECONDS = 10;

	private final List<String> requests = new CopyOnWriteArrayList<>();

	private final CompletableFuture<Void> senderHungUp = new CompletableFuture<>();

	private ServerSocket receiver;

	private volatile String answer;

	@BeforeEach
	void openReceiver() throws IOException {
		receiver = new ServerSocket(0, 50, InetAddress.getLoopbackAddress());
		Thread.ofVirtual().start(() -> {
			while (!receiver.isClosed()) {
				try {
					Socket connection = receiver.accept();
					Thread.ofVirtual().start(() -> answerAndKeepOpen(connection));
				}
				catch (IOException closed) {
					return;
				}
			}
		});
	}

	@AfterEach
	void closeReceiver() throws IOException {
		receiver.close();
	}

	@Test
	void anAcceptedMessageIsDeliveredOnceThoughTheAnswerNeverEnds() throws Exception {
		answer = "HTTP/1.1 200 OK\r\n" + BODY_THAT_NEVER_ENDS;

		WebhookSender.Result result = send(new WebhookSender(3, 5, 1));

		assertThat(result).isEqualTo(new WebhookSender.Result(true, null, null, 1));
		assertThat(requests).hasSize(1);
		senderHungUp.get(LONGER_THAN_EVERY_ATTEMPT_SECONDS, TimeUnit.SECONDS);
	}

	@Test
	void aRefusalThatNeverEndsIsRetriedAndReportedAsItsStatus() throws Exception {
		answer = "HTTP/1.1 503 Service Unavailable\r\n" + BODY_THAT_NEVER_ENDS;

		WebhookSender.Result result = send(new WebhookSender(3, 5, 1));

		assertThat(result).isEqualTo(new WebhookSender.Result(false, "HTTP 503", "HTTP 503", 3));
		assertThat(requests).hasSize(3);
	}

	@Test
	void aRedirectThatNeverEndsCountsAgainstTheLimitOfTheAttempt() throws Exception {
		answer = "HTTP/1.1 307 Temporary Redirect\r\nLocation: " + url() + "\r\n" + BODY_THAT_NEVER_ENDS;

		WebhookSender.Result result = send(new WebhookSender(2, 1, 1));

		assertThat(result.success()).isFalse();
		assertThat(result.attempts()).isEqualTo(2);
		assertThat(result.errorDetail()).isEqualTo("timed out after 1 s");
		assertThat(result.loggableCause()).isEqualTo("timed out after 1 s");
		assertThat(requests).hasSize(2);
		senderHungUp.get(LONGER_THAN_EVERY_ATTEMPT_SECONDS, TimeUnit.SECONDS);
	}

	@Test
	void aReceiverThatNeverAnswersTimesOut() throws Exception {
		answer = "";

		WebhookSender.Result result = send(new WebhookSender(1, 1, 1));

		assertThat(result).isEqualTo(new WebhookSender.Result(false, "timed out after 1 s", "timed out after 1 s", 1));
	}

	@Test
	void aConnectionThatIsRefusedIsReportedAsItsException() throws Exception {
		receiver.close();

		WebhookSender.Result result = send(new WebhookSender(1, 5, 1));

		assertThat(result.success()).isFalse();
		assertThat(result.loggableCause()).isEqualTo("ConnectException");
		assertThat(result.errorDetail()).startsWith("java.net.ConnectException");
	}

	@Test
	void anAddressNobodyCanConnectToIsReportedAsItsException() {
		WebhookSender.Result result = new WebhookSender(1, 5, 1).send("http://localhost:99999/hook", "{}");

		assertThat(result.success()).isFalse();
		assertThat(result.loggableCause()).isEqualTo("IllegalArgumentException");
	}

	@Test
	void anInterruptedSenderGivesUpInsteadOfRetrying() throws Exception {
		answer = "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n";
		CompletableFuture<WebhookSender.Result> result = new CompletableFuture<>();

		Thread.ofVirtual().start(() -> {
			Thread.currentThread().interrupt();
			result.complete(new WebhookSender(3, 5, 1).send(url(), "{}"));
		});

		assertThat(result.get(LONGER_THAN_EVERY_ATTEMPT_SECONDS, TimeUnit.SECONDS))
			.isEqualTo(new WebhookSender.Result(false, "interrupted", "interrupted", 1));
		assertThat(send(new WebhookSender(1, 5, 1)).success()).isTrue();
		assertThat(requests).hasSize(1);
	}

	private WebhookSender.Result send(WebhookSender sender) throws Exception {
		CompletableFuture<WebhookSender.Result> result = new CompletableFuture<>();
		Thread.ofVirtual().start(() -> result.complete(sender.send(url(), "{}")));
		return result.get(LONGER_THAN_EVERY_ATTEMPT_SECONDS, TimeUnit.SECONDS);
	}

	private String url() {
		return "http://localhost:" + receiver.getLocalPort() + "/hook";
	}

	private void answerAndKeepOpen(Socket connection) {
		try (connection) {
			BufferedReader in = new BufferedReader(
					new InputStreamReader(connection.getInputStream(), StandardCharsets.US_ASCII));
			String requestLine = in.readLine();
			while (!in.readLine().isEmpty()) {
			}
			in.read(new char[2]);
			requests.add(requestLine);
			connection.getOutputStream().write(answer.getBytes(StandardCharsets.US_ASCII));
			connection.getOutputStream().flush();
			if (in.read() == -1) {
				senderHungUp.complete(null);
			}
		}
		catch (IOException reset) {
			senderHungUp.complete(null);
		}
	}
}
