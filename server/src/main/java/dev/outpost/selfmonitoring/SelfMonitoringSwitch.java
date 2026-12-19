package dev.outpost.selfmonitoring;

import java.util.Map;
import org.springframework.boot.EnvironmentPostProcessor;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.config.ConfigDataEnvironmentPostProcessor;
import org.springframework.core.Ordered;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;
import org.springframework.util.StringUtils;

public class SelfMonitoringSwitch implements EnvironmentPostProcessor, Ordered {

	static final String SERVER_DSN = "outpost.self-monitoring.server-dsn";

	@Override
	public void postProcessEnvironment(ConfigurableEnvironment environment, SpringApplication application) {
		String dsn = environment.getProperty(SERVER_DSN);
		Map<String, Object> sentry = StringUtils.hasText(dsn)
				? Map.of("sentry.dsn", dsn, "sentry.logging.enabled", "true",
						"spring.datasource.hikari.data-source-properties.logServerErrorDetail", "false",
						"logging.level.dev.outpost", "debug", "logging.threshold.console",
						environment.getProperty("logging.threshold.console", "info"))
				: Map.of("sentry.dsn", "false", "sentry.logging.enabled", "false");
		environment.getPropertySources().addFirst(new MapPropertySource("selfMonitoring", sentry));
	}

	@Override
	public int getOrder() {
		return ConfigDataEnvironmentPostProcessor.ORDER + 1;
	}
}
