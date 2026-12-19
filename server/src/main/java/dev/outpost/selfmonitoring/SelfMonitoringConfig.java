package dev.outpost.selfmonitoring;

import com.zaxxer.hikari.HikariDataSource;
import io.sentry.Sentry;
import io.sentry.SentryOptions;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.boot.info.BuildProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
@ConditionalOnExpression("!'${outpost.self-monitoring.server-dsn:}'.isBlank()")
class SelfMonitoringConfig {

	private static final String JDBC = "jdbc:";

	private static final String P6SPY = "jdbc:p6spy:";

	@Bean
	Sentry.OptionsConfiguration<SentryOptions> outpostRelease(BuildProperties build) {
		return options -> options.setRelease(SelfMonitoringProperties.release(build.getVersion()));
	}

	@Bean
	RequestSampler requestSampler(SelfMonitoringProperties properties) {
		return new RequestSampler(properties.tracesSampleRate());
	}

	@Bean
	RequestScrubber requestScrubber() {
		return new RequestScrubber();
	}

	@Bean
	static BeanPostProcessor sqlSpans() {
		return new BeanPostProcessor() {
			@Override
			public Object postProcessBeforeInitialization(Object bean, String beanName) {
				if (bean instanceof HikariDataSource pool && pool.getJdbcUrl() != null
						&& !pool.getJdbcUrl().startsWith(P6SPY)) {
					pool.setDriverClassName("com.p6spy.engine.spy.P6SpyDriver");
					pool.setJdbcUrl(P6SPY + pool.getJdbcUrl().substring(JDBC.length()));
				}
				return bean;
			}
		};
	}
}
