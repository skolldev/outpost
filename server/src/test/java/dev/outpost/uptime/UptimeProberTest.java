package dev.outpost.uptime;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import dev.outpost.uptime.UptimeProber.ProbeResult;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class UptimeProberTest {

	private final UptimeProber prober = new UptimeProber();

	private HttpServer stub;

	private String base;

	@BeforeEach
	void setUp() throws IOException {
		stub = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		stub.setExecutor(java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor());
		stub.start();
		base = "http://127.0.0.1:" + stub.getAddress().getPort();
	}

	@AfterEach
	void tearDown() {
		stub.stop(0);
	}

	@Test
	void httpErrorStatusCapturesTheResponse() {
		stub.createContext("/down", exchange -> {
			exchange.getResponseHeaders().add("Content-Type", "text/plain; charset=utf-8");
			exchange.getResponseHeaders().add("Retry-After", "120");
			exchange.getResponseHeaders().add("X-Secret", "not kept");
			respond(exchange, 503, "maintenance until 14:00");
		});

		ProbeResult result = prober.probe(base + "/down", 5);

		assertThat(result.success()).isFalse();
		assertThat(result.statusCode()).isEqualTo(503);
		assertThat(result.failureKind()).isEqualTo(FailureKind.HTTP_STATUS);
		assertThat(result.error()).isEqualTo("HTTP 503");
		assertThat(result.requestedUrl()).isEqualTo(base + "/down");
		assertThat(result.finalUrl()).isEqualTo(base + "/down");
		assertThat(result.responseExcerpt()).isEqualTo("maintenance until 14:00");
		assertThat(result.responseHeaders()).containsEntry("content-type", "text/plain; charset=utf-8")
			.containsEntry("retry-after", "120")
			.doesNotContainKey("x-secret");
	}

	@Test
	void successCarriesNoFailureDetails() {
		stub.createContext("/ok", exchange -> respond(exchange, 200, "fine"));

		ProbeResult result = prober.probe(base + "/ok", 5);

		assertThat(result.success()).isTrue();
		assertThat(result.statusCode()).isEqualTo(200);
		assertThat(result.failureKind()).isNull();
		assertThat(result.finalUrl()).isNull();
		assertThat(result.responseExcerpt()).isNull();
		assertThat(result.responseHeaders()).isNull();
	}

	@Test
	void finalUrlIsWhereRedirectsEnded() {
		stub.createContext("/old", exchange -> {
			exchange.getResponseHeaders().add("Location", base + "/gone");
			respond(exchange, 301, "");
		});
		stub.createContext("/gone", exchange -> respond(exchange, 404, "not here"));

		ProbeResult result = prober.probe(base + "/old", 5);

		assertThat(result.failureKind()).isEqualTo(FailureKind.HTTP_STATUS);
		assertThat(result.requestedUrl()).isEqualTo(base + "/old");
		assertThat(result.finalUrl()).isEqualTo(base + "/gone");
	}

	@Test
	void excerptStopsAtTwoKilobytes() {
		stub.createContext("/big", exchange -> {
			exchange.getResponseHeaders().add("Content-Type", "application/json");
			respond(exchange, 500, "x".repeat(10_000));
		});

		ProbeResult result = prober.probe(base + "/big", 5);

		assertThat(result.responseExcerpt()).hasSize(2048);
	}

	@Test
	void untypedBodyIsNotCaptured() {
		stub.createContext("/untyped", exchange -> respond(exchange, 500, "who knows what this is"));

		ProbeResult result = prober.probe(base + "/untyped", 5);

		assertThat(result.failureKind()).isEqualTo(FailureKind.HTTP_STATUS);
		assertThat(result.responseExcerpt()).isNull();
	}

	@Test
	void latencyStopsAtTheResponseHeaders() {
		stub.createContext("/stall", exchange -> respondStalled(exchange, 200, "first", 3_000, ""));

		ProbeResult result = prober.probe(base + "/stall", 2);

		assertThat(result.success()).isTrue();
		assertThat(result.latencyMs()).isLessThan(1_000);
	}

	@Test
	void httpErrorExcerptDoesNotAddToLatency() {
		stub.createContext("/slow-error", exchange -> {
			exchange.getResponseHeaders().add("Content-Type", "text/plain");
			respondStalled(exchange, 500, "server ", 1_500, "exploded");
		});

		ProbeResult result = prober.probe(base + "/slow-error", 5);

		assertThat(result.responseExcerpt()).isEqualTo("server exploded");
		assertThat(result.latencyMs()).isLessThan(1_000);
	}

	@Test
	void latencyCoversTheWaitForResponseHeaders() {
		stub.createContext("/think", exchange -> {
			try {
				Thread.sleep(300);
			}
			catch (InterruptedException e) {
				Thread.currentThread().interrupt();
			}
			respond(exchange, 200, "ok");
		});

		ProbeResult result = prober.probe(base + "/think", 5);

		assertThat(result.latencyMs()).isGreaterThanOrEqualTo(300);
	}

	@Test
	void status400IsAFailure() {
		stub.createContext("/bad", exchange -> respond(exchange, 400, ""));

		ProbeResult result = prober.probe(base + "/bad", 5);

		assertThat(result.success()).isFalse();
		assertThat(result.statusCode()).isEqualTo(400);
		assertThat(result.failureKind()).isEqualTo(FailureKind.HTTP_STATUS);
	}

	@Test
	void errorExcerptGivesUpAtTheProbeDeadline() {
		stub.createContext("/stalled-error", exchange -> {
			exchange.getResponseHeaders().add("Content-Type", "text/plain");
			respondStalled(exchange, 500, "partial", 4_000, "");
		});

		long started = System.nanoTime();
		ProbeResult result = prober.probe(base + "/stalled-error", 1);
		long tookMs = (System.nanoTime() - started) / 1_000_000;

		assertThat(tookMs).isLessThan(3_000);
		assertThat(result.statusCode()).isEqualTo(500);
		assertThat(result.failureKind()).isEqualTo(FailureKind.HTTP_STATUS);
		assertThat(result.responseExcerpt()).isNull();
	}

	@Test
	void everyProbeOpensItsOwnConnection() {
		java.util.Set<Integer> clientPorts = java.util.concurrent.ConcurrentHashMap.newKeySet();
		stub.createContext("/down", exchange -> {
			clientPorts.add(exchange.getRemoteAddress().getPort());
			exchange.getResponseHeaders().add("Content-Type", "text/plain");
			respond(exchange, 503, "down");
		});

		prober.probe(base + "/down", 5);
		prober.probe(base + "/down", 5);

		assertThat(clientPorts).hasSize(2);
	}

	@Test
	void probeClosesItsConnectionWhenItReturns() throws Exception {
		try (java.net.ServerSocket server = new java.net.ServerSocket(0, 1,
				java.net.InetAddress.getLoopbackAddress())) {
			java.util.concurrent.CompletableFuture<Integer> readAfterResponse = java.util.concurrent.CompletableFuture
				.supplyAsync(() -> {
					try (java.net.Socket socket = server.accept()) {
						socket.setSoTimeout(2_000);
						java.io.BufferedReader request = new java.io.BufferedReader(
								new java.io.InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
						request.lines().takeWhile(line -> !line.isEmpty()).count();
						OutputStream out = socket.getOutputStream();
						out.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".getBytes(StandardCharsets.US_ASCII));
						out.flush();
						return request.read();
					}
					catch (java.net.SocketTimeoutException e) {
						return Integer.MIN_VALUE;
					}
					catch (IOException e) {
						throw new java.io.UncheckedIOException(e);
					}
				}, java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor());

			ProbeResult result = prober.probe(urlOf(server), 5);

			assertThat(result.success()).isTrue();
			assertThat(readAfterResponse.get(5, java.util.concurrent.TimeUnit.SECONDS)).isEqualTo(-1);
		}
	}

	@Test
	void binaryBodyIsNamedNotCaptured() {
		stub.createContext("/img", exchange -> {
			exchange.getResponseHeaders().add("Content-Type", "image/png");
			respond(exchange, 500, "\u0089PNG");
		});

		ProbeResult result = prober.probe(base + "/img", 5);

		assertThat(result.responseExcerpt()).isEqualTo("binary body (image/png)");
	}

	@Test
	void closedPortIsConnectionRefused() throws IOException {
		int port;
		try (java.net.ServerSocket socket = new java.net.ServerSocket(0)) {
			port = socket.getLocalPort();
		}

		ProbeResult result = prober.probe("http://127.0.0.1:" + port + "/", 5);

		assertThat(result.success()).isFalse();
		assertThat(result.failureKind()).isEqualTo(FailureKind.CONNECTION_REFUSED);
		assertThat(result.requestedUrl()).isEqualTo("http://127.0.0.1:" + port + "/");
		assertThat(result.finalUrl()).isNull();
		assertThat(result.error()).isNotBlank();
	}

	@Test
	void slowResponseIsTimeout() {
		stub.createContext("/slow", exchange -> {
			try {
				Thread.sleep(3_000);
			}
			catch (InterruptedException e) {
				Thread.currentThread().interrupt();
			}
			respond(exchange, 200, "late");
		});

		ProbeResult result = prober.probe(base + "/slow", 1);

		assertThat(result.failureKind()).isEqualTo(FailureKind.TIMEOUT);
	}

	@Test
	void httpsAgainstPlainHttpIsTls() throws Exception {
		try (java.net.ServerSocket plain = new java.net.ServerSocket(0, 1,
				java.net.InetAddress.getLoopbackAddress())) {
			Thread.ofVirtual().start(() -> {
				try (java.net.Socket socket = plain.accept()) {
					byte[] clientHello = new byte[4096];
					socket.getInputStream().read(clientHello);
					socket.getOutputStream()
						.write("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.UTF_8));
					socket.getOutputStream().flush();
					Thread.sleep(500);
				}
				catch (IOException | InterruptedException proberHungUpFirst) {
				}
			});

			ProbeResult result = prober.probe("https://" + hostLiteral(plain.getInetAddress()) + ":" + plain.getLocalPort() + "/", 5);

			assertThat(result.failureKind()).isEqualTo(FailureKind.TLS);
		}
	}

	@Test
	void connectionClosedWithoutAnAnswerIsOther() throws Exception {
		try (java.net.ServerSocket server = new java.net.ServerSocket(0, 1,
				java.net.InetAddress.getLoopbackAddress())) {
			Thread.ofVirtual().start(() -> {
				while (!server.isClosed()) {
					try (java.net.Socket socket = server.accept()) {
						readRequestHead(socket);
					}
					catch (IOException serverClosed) {
					}
				}
			});

			ProbeResult result = prober.probe(urlOf(server), 5);

			assertThat(result.success()).isFalse();
			assertThat(result.statusCode()).isNull();
			assertThat(result.failureKind()).isEqualTo(FailureKind.OTHER);
		}
	}

	@Test
	void errorBodyCutShortStillReportsTheStatus() throws Exception {
		try (java.net.ServerSocket server = new java.net.ServerSocket(0, 1,
				java.net.InetAddress.getLoopbackAddress())) {
			Thread.ofVirtual().start(() -> {
				try (java.net.Socket socket = server.accept()) {
					readRequestHead(socket);
					OutputStream out = socket.getOutputStream();
					out.write("""
							HTTP/1.1 500 Internal Server Error\r
							Content-Type: text/plain\r
							Content-Length: 100\r
							\r
							short""".getBytes(StandardCharsets.US_ASCII));
					out.flush();
				}
				catch (IOException proberHungUpFirst) {
				}
			});

			ProbeResult result = prober.probe(urlOf(server), 5);

			assertThat(result.statusCode()).isEqualTo(500);
			assertThat(result.failureKind()).isEqualTo(FailureKind.HTTP_STATUS);
			assertThat(result.responseExcerpt()).isNull();
		}
	}

	@Test
	void contentTypeWithAnEmptyMediaTypeIsBinary() {
		stub.createContext("/odd", exchange -> {
			exchange.getResponseHeaders().add("Content-Type", ";+json");
			respond(exchange, 500, "{}");
		});

		ProbeResult result = prober.probe(base + "/odd", 5);

		assertThat(result.responseExcerpt()).isEqualTo("binary body ()");
	}

	@Test
	void unresolvableHostIsDns() {
		ProbeResult result = prober.probe("http://outpost-probe-test.invalid/", 5);

		assertThat(result.failureKind()).isEqualTo(FailureKind.DNS);
	}

	private static String urlOf(java.net.ServerSocket server) {
		return "http://" + hostLiteral(server.getInetAddress()) + ":" + server.getLocalPort() + "/";
	}

	private static String hostLiteral(java.net.InetAddress address) {
		String host = address.getHostAddress();
		return address instanceof java.net.Inet6Address ? "[" + host + "]" : host;
	}

	private static void readRequestHead(java.net.Socket socket) throws IOException {
		java.io.BufferedReader request = new java.io.BufferedReader(
				new java.io.InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
		request.lines().takeWhile(line -> !line.isEmpty()).count();
	}

	private static void respondStalled(com.sun.net.httpserver.HttpExchange exchange, int status, String first,
			long stallMillis, String last) throws IOException {
		exchange.sendResponseHeaders(status, 0);
		try (OutputStream out = exchange.getResponseBody()) {
			out.write(first.getBytes(StandardCharsets.UTF_8));
			out.flush();
			Thread.sleep(stallMillis);
			out.write(last.getBytes(StandardCharsets.UTF_8));
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
		}
		exchange.close();
	}

	private static void respond(com.sun.net.httpserver.HttpExchange exchange, int status, String body)
			throws IOException {
		byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
		exchange.sendResponseHeaders(status, bytes.length == 0 ? -1 : bytes.length);
		if (bytes.length > 0) {
			try (OutputStream out = exchange.getResponseBody()) {
				out.write(bytes);
			}
		}
		exchange.close();
	}
}
