package dev.outpost.selfmonitoring;

import dev.outpost.config.QueryParameter;
import io.sentry.SamplingContext;
import io.sentry.SentryOptions.TracesSamplerCallback;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;

class RequestSampler implements TracesSamplerCallback {

	private static final List<String> TRACED = List.of("/api/internal/", "/api/tui/", "/api/agent", "/api/0/", "/mcp");

	private final double rate;

	RequestSampler(double rate) {
		this.rate = rate;
	}

	@Override
	public Double sample(SamplingContext context) {
		var custom = context.getCustomSamplingContext();
		if (custom == null || !(custom.get("request") instanceof HttpServletRequest request) || !traced(request)) {
			return 0.0;
		}
		Boolean callerSampled = context.getTransactionContext().getParentSampled();
		if (callerSampled != null) {
			return callerSampled ? 1.0 : 0.0;
		}
		return rate;
	}

	private static boolean traced(HttpServletRequest request) {
		String uri = request.getRequestURI();
		boolean liveTail = "true".equals(QueryParameter.first(request, "live"));
		return !liveTail && TRACED.stream().anyMatch(uri::startsWith);
	}
}
