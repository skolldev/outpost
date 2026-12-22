package dev.outpost.config;

import org.apache.coyote.AbstractProtocol;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.tomcat.ConfigurableTomcatWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

@Component
class OpenConnectionLimit implements WebServerFactoryCustomizer<ConfigurableTomcatWebServerFactory> {

	private static final String SPRING_SETTING = "server.tomcat.max-connections";

	private static final int TOMCAT_DEFAULT = 8192;

	private static final int BUFFER_BYTES_PER_CONNECTION = 2 * 8192;

	private static final int HEAP_SHARE_FOR_BUFFERS = 16;

	private final Integer operatorLimit;

	private final boolean limitedThroughSpring;

	private final long maxHeapBytes;

	@Autowired
	OpenConnectionLimit(@Value("${outpost.max-connections:}") Integer operatorLimit, Environment environment) {
		this(operatorLimit, environment, Runtime.getRuntime().maxMemory());
	}

	OpenConnectionLimit(Integer operatorLimit, Environment environment, long maxHeapBytes) {
		if (operatorLimit != null && operatorLimit < 1) {
			throw new IllegalArgumentException("outpost.max-connections must be at least 1");
		}
		this.operatorLimit = operatorLimit;
		this.limitedThroughSpring = environment.containsProperty(SPRING_SETTING);
		this.maxHeapBytes = maxHeapBytes;
	}

	@Override
	public void customize(ConfigurableTomcatWebServerFactory factory) {
		if (operatorLimit != null) {
			limit(factory, operatorLimit);
		}
		else if (!limitedThroughSpring) {
			limit(factory, connectionsForHeap(maxHeapBytes));
		}
		factory.addEngineValves(new CrowdedConnectionValve());
	}

	private static void limit(ConfigurableTomcatWebServerFactory factory, int connections) {
		factory.addConnectorCustomizers(
				connector -> ((AbstractProtocol<?>) connector.getProtocolHandler()).setMaxConnections(connections));
	}

	static int connectionsForHeap(long maxHeapBytes) {
		return (int) Math.min(TOMCAT_DEFAULT, maxHeapBytes / HEAP_SHARE_FOR_BUFFERS / BUFFER_BYTES_PER_CONNECTION);
	}
}
