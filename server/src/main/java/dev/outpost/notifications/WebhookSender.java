package dev.outpost.notifications;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class WebhookSender {

	public record Result(boolean success, String errorDetail, String loggableCause, int attempts) {
	}

	private static final int MAX_ERROR_LENGTH = 1000;

	private final HttpClient client = HttpClient.newBuilder()
		.followRedirects(HttpClient.Redirect.NORMAL)
		.connectTimeout(Duration.ofSeconds(10))
		.executor(Executors.newVirtualThreadPerTaskExecutor())
		.build();

	private final int maxAttempts;
	private final Duration attemptTimeout;
	private final long backoffMillis;

	public WebhookSender(@Value("${outpost.notifications.max-attempts:3}") int maxAttempts,
			@Value("${outpost.notifications.request-timeout-seconds:10}") int requestTimeoutSeconds,
			@Value("${outpost.notifications.retry-backoff-millis:500}") long backoffMillis) {
		if (maxAttempts < 1) {
			throw new IllegalArgumentException("outpost.notifications.max-attempts must be positive");
		}
		this.maxAttempts = maxAttempts;
		this.attemptTimeout = Duration.ofSeconds(requestTimeoutSeconds);
		this.backoffMillis = backoffMillis;
	}

	public Result send(String url, String jsonBody) {
		HttpRequest request = HttpRequest.newBuilder(URI.create(url))
			.header("Content-Type", "application/json")
			.POST(HttpRequest.BodyPublishers.ofString(jsonBody))
			.build();

		String lastError = null;
		String loggableCause = null;
		int attempts = 0;
		for (int attempt = 1; attempt <= maxAttempts; attempt++) {
			attempts = attempt;
			try {
				int status = attempt(request);
				if (status >= 200 && status < 300) {
					return new Result(true, null, null, attempt);
				}
				lastError = "HTTP " + status;
				loggableCause = lastError;
			}
			catch (InterruptedException e) {
				Thread.currentThread().interrupt();
				return new Result(false, "interrupted", "interrupted", attempt);
			}
			catch (TimeoutException e) {
				lastError = "timed out after " + attemptTimeout.toSeconds() + " s";
				loggableCause = lastError;
			}
			catch (Exception e) {
				Throwable failure = e instanceof ExecutionException ? e.getCause() : e;
				lastError = truncate(failure.toString());
				loggableCause = failure.getClass().getSimpleName();
			}
			if (attempt < maxAttempts && !backoff(attempt)) {
				break;
			}
		}
		return new Result(false, lastError, loggableCause, attempts);
	}

	private int attempt(HttpRequest request) throws InterruptedException, TimeoutException, ExecutionException {
		if (Thread.interrupted()) {
			throw new InterruptedException();
		}
		CompletableFuture<HttpResponse<InputStream>> exchange = client.sendAsync(request,
				HttpResponse.BodyHandlers.ofInputStream());
		try {
			return exchange.thenApply(WebhookSender::statusWithoutReadingTheBody)
				.get(attemptTimeout.toNanos(), TimeUnit.NANOSECONDS);
		}
		finally {
			exchange.cancel(true);
		}
	}

	private static int statusWithoutReadingTheBody(HttpResponse<InputStream> response) {
		try {
			response.body().close();
		}
		catch (IOException theStatusIsKnownAnyway) {
			return response.statusCode();
		}
		return response.statusCode();
	}

	private boolean backoff(int attempt) {
		if (backoffMillis <= 0) {
			return true;
		}
		try {
			Thread.sleep(backoffMillis * attempt);
			return true;
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			return false;
		}
	}

	private static String truncate(String message) {
		if (message == null) {
			return null;
		}
		return message.length() <= MAX_ERROR_LENGTH ? message : message.substring(0, MAX_ERROR_LENGTH);
	}
}
