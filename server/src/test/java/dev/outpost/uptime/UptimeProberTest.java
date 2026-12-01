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
	void latencyIncludesTheBody() {
		stub.createContext("/trickle", exchange -> {
			exchange.sendResponseHeaders(200, 0);
			try (OutputStream out = exchange.getResponseBody()) {
				out.write("first".getBytes(StandardCharsets.UTF_8));
				out.flush();
				Thread.sleep(400);
				out.write("last".getBytes(StandardCharsets.UTF_8));
			}
			catch (InterruptedException e) {
				Thread.currentThread().interrupt();
			}
			exchange.close();
		});

		ProbeResult result = prober.probe(base + "/trickle", 5);

		assertThat(result.success()).isTrue();
		assertThat(result.latencyMs()).isGreaterThanOrEqualTo(400);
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
		// A server that answers the TLS ClientHello with plain HTTP, as a misconfigured port would.
		try (java.net.ServerSocket plain = new java.net.ServerSocket(0, 1,
				java.net.InetAddress.getLoopbackAddress())) {
			Thread.ofVirtual().start(() -> {
				try (java.net.Socket socket = plain.accept()) {
					socket.getInputStream().read(new byte[4096]); // the ClientHello, as a real server would read a request first
					socket.getOutputStream()
						.write("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.UTF_8));
					socket.getOutputStream().flush();
					Thread.sleep(500);
				}
				catch (IOException | InterruptedException ignored) {
				}
			});

			ProbeResult result = prober.probe("https://" + hostLiteral(plain.getInetAddress()) + ":" + plain.getLocalPort() + "/", 5);

			assertThat(result.failureKind()).isEqualTo(FailureKind.TLS);
		}
	}

	@Test
	void unresolvableHostIsDns() {
		ProbeResult result = prober.probe("http://outpost-probe-test.invalid/", 5);

		assertThat(result.failureKind()).isEqualTo(FailureKind.DNS);
	}

	private static String hostLiteral(java.net.InetAddress address) {
		String host = address.getHostAddress();
		return address instanceof java.net.Inet6Address ? "[" + host + "]" : host;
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
