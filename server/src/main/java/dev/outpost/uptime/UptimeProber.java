package dev.outpost.uptime;

import java.io.IOException;
import java.io.InputStream;
import java.net.ConnectException;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpResponse;
import java.net.http.HttpRequest;
import java.net.http.HttpTimeoutException;
import java.nio.channels.UnresolvedAddressException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.SSLException;
import org.springframework.stereotype.Component;

@Component
public class UptimeProber {

	public record ProbeResult(boolean success, Integer statusCode, int latencyMs, String error,
			FailureKind failureKind, String requestedUrl, String finalUrl, String responseExcerpt,
			Map<String, String> responseHeaders) {

		public static ProbeResult succeeded(int statusCode, int latencyMs) {
			return new ProbeResult(true, statusCode, latencyMs, null, null, null, null, null, null);
		}
	}

	private static final int MAX_ERROR_LENGTH = 500;

	static final int MAX_EXCERPT_BYTES = 2048;

	static final List<String> KEPT_HEADERS = List.of("content-type", "content-length", "server", "retry-after",
			"location");

	private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();

	public ProbeResult probe(String url, int timeoutSeconds) {
		long started = System.nanoTime();
		long deadline = started + TimeUnit.SECONDS.toNanos(timeoutSeconds);
		HttpClient client = freshConnectionClient();
		try {
			HttpRequest request = HttpRequest.newBuilder(URI.create(url))
				.timeout(Duration.ofSeconds(timeoutSeconds))
				.GET()
				.build();
			HttpResponse<InputStream> response = client.send(request, HttpResponse.BodyHandlers.ofInputStream());
			int latency = elapsedMillis(started);
			int status = response.statusCode();
			try (InputStream body = response.body()) {
				if (status < 400) {
					return ProbeResult.succeeded(status, latency);
				}
				byte[] head = readHead(body, deadline);
				return new ProbeResult(false, status, latency, "HTTP " + status, FailureKind.HTTP_STATUS, url,
						response.uri().toString(), excerpt(response, head), keptHeaders(response));
			}
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			return failure(url, started, FailureKind.OTHER, "interrupted");
		}
		catch (IOException | RuntimeException e) {
			return failure(url, started, classify(e), withoutNul(truncate(e.toString())));
		}
		finally {
			client.shutdownNow();
		}
	}

	private HttpClient freshConnectionClient() {
		return HttpClient.newBuilder()
			.followRedirects(HttpClient.Redirect.NORMAL)
			.connectTimeout(Duration.ofSeconds(30))
			.executor(executor)
			.build();
	}

	private static ProbeResult failure(String url, long started, FailureKind kind, String error) {
		return new ProbeResult(false, null, elapsedMillis(started), error, kind, url, null, null, null);
	}

	static FailureKind classify(Throwable failure) {
		for (Throwable t = failure; t != null; t = t.getCause()) {
			if (t instanceof UnresolvedAddressException || t instanceof UnknownHostException) {
				return FailureKind.DNS;
			}
			if (t instanceof HttpTimeoutException) {
				return FailureKind.TIMEOUT;
			}
			if (t instanceof SSLException) {
				return FailureKind.TLS;
			}
		}
		for (Throwable t = failure; t != null; t = t.getCause()) {
			if (t instanceof ConnectException) {
				return FailureKind.CONNECTION_REFUSED;
			}
		}
		return FailureKind.OTHER;
	}

	private byte[] readHead(InputStream body, long deadline) {
		CompletableFuture<byte[]> read = CompletableFuture.supplyAsync(() -> {
			try {
				return body.readNBytes(MAX_EXCERPT_BYTES);
			}
			catch (IOException e) {
				return new byte[0];
			}
		}, executor);
		try {
			return read.get(Math.max(0, deadline - System.nanoTime()), TimeUnit.NANOSECONDS);
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			return new byte[0];
		}
		catch (Exception e) {
			read.cancel(true);
			return new byte[0];
		}
	}

	private static String excerpt(HttpResponse<?> response, byte[] head) {
		String contentType = response.headers().firstValue("content-type").orElse(null);
		if (contentType == null) {
			return null;
		}
		if (!isTextual(contentType)) {
			return "binary body (" + mediaType(contentType) + ")";
		}
		return head.length == 0 ? null : withoutNul(new String(head, StandardCharsets.UTF_8));
	}

	static boolean isTextual(String contentType) {
		String media = mediaType(contentType);
		return media.startsWith("text/") || media.equals("application/json") || media.endsWith("+json")
				|| media.equals("application/xml") || media.endsWith("+xml");
	}

	private static String mediaType(String contentType) {
		int semicolon = contentType.indexOf(';');
		return (semicolon < 0 ? contentType : contentType.substring(0, semicolon)).trim().toLowerCase(Locale.ROOT);
	}

	private static Map<String, String> keptHeaders(HttpResponse<?> response) {
		Map<String, String> kept = new LinkedHashMap<>();
		for (String name : KEPT_HEADERS) {
			response.headers().firstValue(name).ifPresent(value -> kept.put(name, value));
		}
		return kept;
	}

	public static String validateUrl(String url) {
		if (url == null || url.isBlank()) {
			return "url is required";
		}
		URI uri;
		try {
			uri = URI.create(url);
		}
		catch (IllegalArgumentException e) {
			return "url is not a valid URI";
		}
		if (!"http".equals(uri.getScheme()) && !"https".equals(uri.getScheme())) {
			return "url must use http or https";
		}
		if (uri.getHost() == null || uri.getHost().isBlank()) {
			return "url must have a host";
		}
		return null;
	}

	private static int elapsedMillis(long startedNanos) {
		return (int) Math.min(Integer.MAX_VALUE, (System.nanoTime() - startedNanos) / 1_000_000);
	}

	private static String withoutNul(String remoteText) {
		return remoteText.replace('\0', '\uFFFD');
	}

	private static String truncate(String message) {
		return message.length() <= MAX_ERROR_LENGTH ? message : message.substring(0, MAX_ERROR_LENGTH);
	}
}
