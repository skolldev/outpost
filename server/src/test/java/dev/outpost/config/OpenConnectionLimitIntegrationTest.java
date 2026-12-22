package dev.outpost.config;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import org.apache.coyote.AbstractProtocol;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.tomcat.TomcatWebServer;
import org.springframework.boot.web.server.servlet.context.ServletWebServerApplicationContext;
import org.springframework.context.annotation.Import;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class OpenConnectionLimitIntegrationTest {

	@Autowired
	ServletWebServerApplicationContext context;

	@Test
	void outpostStartsWithTheConnectionLimitAndTimeoutsInPlace() {
		TomcatWebServer server = (TomcatWebServer) context.getWebServer();
		AbstractProtocol<?> protocol = (AbstractProtocol<?>) server.getTomcat().getConnector().getProtocolHandler();

		assertThat(protocol.getMaxConnections())
			.isEqualTo(OpenConnectionLimit.connectionsForHeap(Runtime.getRuntime().maxMemory()));
		assertThat(protocol.getAcceptCount()).isEqualTo(1000);
		assertThat(protocol.getConnectionTimeout()).isEqualTo(20_000);
		assertThat(protocol.getKeepAliveTimeout()).isEqualTo(60_000);
		assertThat(server.getTomcat().getEngine().getPipeline().getValves())
			.hasAtLeastOneElementOfType(CrowdedConnectionValve.class);
	}
}
