package dev.outpost.config;

import org.apache.catalina.connector.Connector;
import org.apache.coyote.AbstractProtocol;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.tomcat.ConfigurableTomcatWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

@Component
class OpenConnectionLimit implements WebServerFactoryCustomizer<ConfigurableTomcatWebServerFactory> {

	private static final String OPERATOR_SETTING = "server.tomcat.max-connections";

	private static final int TOMCAT_DEFAULT = 8192;

	private static final int BUFFER_BYTES_PER_CONNECTION = 2 * 8192;

	private static final int HEAP_SHARE_FOR_BUFFERS = 16;

	private final long maxHeapBytes;

	private final boolean setByOperator;

	@Autowired
	OpenConnectionLimit(Environment environment) {
		this(environment, Runtime.getRuntime().maxMemory());
	}

	OpenConnectionLimit(Environment environment, long maxHeapBytes) {
		this.setByOperator = environment.containsProperty(OPERATOR_SETTING);
		this.maxHeapBytes = maxHeapBytes;
	}

	@Override
	public void customize(ConfigurableTomcatWebServerFactory factory) {
		if (!setByOperator) {
			factory.addConnectorCustomizers(this::limit);
		}
		factory.addEngineValves(new CrowdedConnectionValve());
	}

	private void limit(Connector connector) {
		((AbstractProtocol<?>) connector.getProtocolHandler()).setMaxConnections(connectionsForHeap(maxHeapBytes));
	}

	static int connectionsForHeap(long maxHeapBytes) {
		return (int) Math.min(TOMCAT_DEFAULT, maxHeapBytes / HEAP_SHARE_FOR_BUFFERS / BUFFER_BYTES_PER_CONNECTION);
	}
}
