package dev.outpost.selfmonitoring;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "outpost.self-monitoring")
public record SelfMonitoringProperties(String serverDsn, String uiDsn, String environment, double tracesSampleRate) {

	public SelfMonitoringProperties {
		if (!(tracesSampleRate >= 0 && tracesSampleRate <= 1)) {
			throw new IllegalArgumentException(
					"outpost.self-monitoring.traces-sample-rate must be between 0 and 1, was " + tracesSampleRate);
		}
	}

	static String release(String outpostVersion) {
		return "outpost@" + outpostVersion;
	}
}
