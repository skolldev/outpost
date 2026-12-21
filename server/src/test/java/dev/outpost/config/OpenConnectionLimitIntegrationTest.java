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
	void outpostLimitsItsConnectionsByItsOwnHeapAndLetsABurstWaitInTheKernel() {
		TomcatWebServer server = (TomcatWebServer) context.getWebServer();
		AbstractProtocol<?> protocol = (AbstractProtocol<?>) server.getTomcat().getConnector().getProtocolHandler();

		assertThat(protocol.getMaxConnections())
			.isEqualTo(OpenConnectionLimit.forHeap(Runtime.getRuntime().maxMemory()));
		assertThat(protocol.getAcceptCount()).isEqualTo(1000);
		assertThat(server.getTomcat().getEngine().getPipeline().getValves())
			.hasAtLeastOneElementOfType(CrowdedConnectionValve.class);
	}
}
