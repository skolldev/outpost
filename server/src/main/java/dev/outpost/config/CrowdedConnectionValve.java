package dev.outpost.config;

import jakarta.servlet.ServletException;
import java.io.IOException;
import org.apache.catalina.connector.Request;
import org.apache.catalina.connector.Response;
import org.apache.catalina.valves.ValveBase;
import org.apache.coyote.AbstractProtocol;

class CrowdedConnectionValve extends ValveBase {

	private static final boolean ASYNC_SUPPORTED = true;

	CrowdedConnectionValve() {
		super(ASYNC_SUPPORTED);
	}

	@Override
	public void invoke(Request request, Response response) throws IOException, ServletException {
		AbstractProtocol<?> protocol = (AbstractProtocol<?>) request.getConnector().getProtocolHandler();
		if (protocol.getConnectionCount() > protocol.getMaxConnections() / 2) {
			response.setHeader("Connection", "close");
		}
		getNext().invoke(request, response);
	}
}
