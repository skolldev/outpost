package dev.outpost.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.apache.coyote.AbstractProtocol;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.autoconfigure.context.PropertyPlaceholderAutoConfiguration;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.tomcat.TomcatWebServer;
import org.springframework.boot.tomcat.autoconfigure.servlet.TomcatServletWebServerAutoConfiguration;
import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.servlet.context.ServletWebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Import;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.env.SystemEnvironmentPropertySource;
import org.springframework.mock.env.MockEnvironment;

class OpenConnectionLimitTest {

	@ImportAutoConfiguration({ PropertyPlaceholderAutoConfiguration.class, TomcatServletWebServerAutoConfiguration.class })
	@Import(OpenConnectionLimit.class)
	static class TomcatWithTheLimit {
	}

	static final long MIB = 1024 * 1024;

	static final long HEAP_FOR_TEN_CONNECTIONS = 10L * 16 * 16 * 1024;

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
		assertThat(OpenConnectionLimit.connectionsForHeap(heapMib * MIB)).isEqualTo(connections);
	}

	@Test
	void theLimitFollowsTheHeap() {
		start(128 * MIB);

		assertThat(protocol(server).getMaxConnections()).isEqualTo(512);
	}

	@Test
	void aLimitSetByTheOperatorApplies() {
		assertThat(limitOfAnApplicationStartedWith(Map.of("OUTPOST_MAX_CONNECTIONS", "3000"))).isEqualTo(3000);
	}

	@Test
	void aLimitSetThroughSpringStillApplies() {
		assertThat(limitOfAnApplicationStartedWith(Map.of("SERVER_TOMCAT_MAX_CONNECTIONS", "3000"))).isEqualTo(3000);
	}

	@Test
	void theOutpostSettingWinsOverSprings() {
		assertThat(limitOfAnApplicationStartedWith(Map.of("OUTPOST_MAX_CONNECTIONS", "3000",
				"SERVER_TOMCAT_MAX_CONNECTIONS", "2000")))
			.isEqualTo(3000);
	}

	@Test
	void aSingleConnectionIsTheSmallestLimit() {
		assertThat(limitOfAnApplicationStartedWith(Map.of("OUTPOST_MAX_CONNECTIONS", "1"))).isEqualTo(1);
	}

	@ParameterizedTest
	@ValueSource(strings = { "0", "-1" })
	void outpostDoesNotStartWithALimitBelowOne(String limit) {
		assertThatThrownBy(() -> limitOfAnApplicationStartedWith(Map.of("OUTPOST_MAX_CONNECTIONS", limit)))
			.hasRootCauseInstanceOf(IllegalArgumentException.class)
			.hasRootCauseMessage("outpost.max-connections must be at least 1");
	}

	@Test
	void outpostDoesNotStartWithALimitThatIsNotANumber() {
		assertThatThrownBy(() -> limitOfAnApplicationStartedWith(Map.of("OUTPOST_MAX_CONNECTIONS", "many")))
			.hasRootCauseInstanceOf(NumberFormatException.class)
			.hasStackTraceContaining("\"many\"");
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
	void theValveSupportsAsynchronousResponses() {
		assertThat(new CrowdedConnectionValve().isAsyncSupported()).isTrue();
	}

	private void start(long maxHeapBytes) {
		TomcatServletWebServerFactory factory = new TomcatServletWebServerFactory(0);
		new OpenConnectionLimit(null, new MockEnvironment(), maxHeapBytes).customize(factory);
		server = (TomcatWebServer) factory.getWebServer();
		server.start();
	}

	private static int limitOfAnApplicationStartedWith(Map<String, Object> environmentVariables) {
		StandardEnvironment environment = new StandardEnvironment();
		environment.getPropertySources()
			.replace(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME, new SystemEnvironmentPropertySource(
					StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME, environmentVariables));
		try (ConfigurableApplicationContext application = new SpringApplicationBuilder(TomcatWithTheLimit.class)
			.properties("server.port=0", "spring.main.banner-mode=off")
			.environment(environment)
			.run()) {
			return protocol((TomcatWebServer) ((ServletWebServerApplicationContext) application).getWebServer())
				.getMaxConnections();
		}
	}

	private static AbstractProtocol<?> protocol(TomcatWebServer server) {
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
