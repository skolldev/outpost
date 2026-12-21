package dev.outpost.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.apache.coyote.AbstractProtocol;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.tomcat.TomcatWebServer;
import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory;
import org.springframework.mock.env.MockEnvironment;

class OpenConnectionLimitTest {

	static final long MIB = 1024 * 1024;

	static final long HEAP_FOR_TEN_CONNECTIONS = 10L * 16 * 16 * 1024;

	final MockEnvironment environment = new MockEnvironment();

	final List<Socket> sockets = new ArrayList<>();

	TomcatWebServer server;

	@AfterEach
	void close() throws IOException {
		for (Socket socket : sockets) {
			socket.close();
		}
		if (server != null) {
			server.stop();
			server.destroy();
		}
	}

	@ParameterizedTest
	@CsvSource({ "128, 512", "256, 1024", "2047, 8188", "2048, 8192", "16384, 8192" })
	void socketBuffersMayFillASixteenthOfTheHeapUpToTomcatsOwnDefault(long heapMib, int connections) {
		assertThat(OpenConnectionLimit.forHeap(heapMib * MIB)).isEqualTo(connections);
	}

	@Test
	void theLimitFollowsTheHeap() {
		start(128 * MIB);

		assertThat(protocol().getMaxConnections()).isEqualTo(512);
	}

	@Test
	void aLimitSetByTheOperatorWins() {
		environment.setProperty("server.tomcat.max-connections", "3000");

		start(128 * MIB);

		assertThat(protocol().getMaxConnections()).isEqualTo(8192);
	}

	@Test
	void connectionsStayOpenWhileMostOfTheLimitIsFree() throws IOException {
		start(HEAP_FOR_TEN_CONNECTIONS);

		for (int open = 1; open <= 4; open++) {
			assertThat(responseHead(connect())).as("connection %d", open).startsWith("HTTP/1.1 404")
				.doesNotContainIgnoringCase("connection: close");
		}
		assertThat(responseHead(sockets.getFirst())).startsWith("HTTP/1.1 404");
	}

	@Test
	void aConnectionClosesAfterItsResponseOnceHalfTheLimitIsInUse() throws IOException {
		start(HEAP_FOR_TEN_CONNECTIONS);
		for (int open = 1; open <= 5; open++) {
			connect();
		}

		Socket sixth = connect();

		assertThat(responseHead(sixth)).startsWith("HTTP/1.1 404").containsIgnoringCase("connection: close");
		assertThat(sixth.getInputStream().read()).isEqualTo(-1);
	}

	@Test
	void idleClientsCannotUseUpTheLimit() throws IOException {
		start(HEAP_FOR_TEN_CONNECTIONS);

		for (int client = 1; client <= 30; client++) {
			assertThat(responseHead(connect())).as("client %d", client).startsWith("HTTP/1.1 404");
		}
	}

	@Test
	void liveTailCanStillAnswerAsynchronously() {
		assertThat(new CrowdedConnectionValve().isAsyncSupported()).isTrue();
	}

	private void start(long maxHeapBytes) {
		TomcatServletWebServerFactory factory = new TomcatServletWebServerFactory(0);
		new OpenConnectionLimit(environment, maxHeapBytes).customize(factory);
		server = (TomcatWebServer) factory.getWebServer();
		server.start();
	}

	private AbstractProtocol<?> protocol() {
		return (AbstractProtocol<?>) server.getTomcat().getConnector().getProtocolHandler();
	}

	private Socket connect() throws IOException {
		Socket socket = new Socket(InetAddress.getLoopbackAddress(), server.getPort());
		socket.setSoTimeout(5000);
		sockets.add(socket);
		return socket;
	}

	private static String responseHead(Socket socket) throws IOException {
		socket.getOutputStream().write("HEAD / HTTP/1.1\r\nHost: outpost\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
		InputStream in = socket.getInputStream();
		StringBuilder head = new StringBuilder();
		int next;
		while (head.indexOf("\r\n\r\n") < 0 && (next = in.read()) >= 0) {
			head.append((char) next);
		}
		return head.toString();
	}
}
