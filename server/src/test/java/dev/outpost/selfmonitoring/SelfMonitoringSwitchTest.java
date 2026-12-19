package dev.outpost.selfmonitoring;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.boot.SpringApplication;
import org.springframework.mock.env.MockEnvironment;

class SelfMonitoringSwitchTest {

	@Test
	void aSentryDsnMeantForAnotherApplicationDoesNotTurnItOn() {
		MockEnvironment environment = new MockEnvironment().withProperty("sentry.dsn", "https://key@other.test/1")
			.withProperty(SelfMonitoringSwitch.SERVER_DSN, "");

		apply(environment);

		assertThat(environment.getProperty("sentry.dsn")).isEqualTo("false");
		assertThat(environment.getProperty("sentry.logging.enabled")).isEqualTo("false");
	}

	@Test
	void theServerDsnTurnsItOn() {
		MockEnvironment environment = new MockEnvironment().withProperty(SelfMonitoringSwitch.SERVER_DSN,
				"https://key@watcher.test/1");

		apply(environment);

		assertThat(environment.getProperty("sentry.dsn")).isEqualTo("https://key@watcher.test/1");
		assertThat(environment.getProperty("sentry.logging.enabled")).isEqualTo("true");
	}

	@Test
	void debugLinesGoToTheWatcherAndNotToTheConsole() {
		MockEnvironment environment = new MockEnvironment().withProperty(SelfMonitoringSwitch.SERVER_DSN,
				"https://key@watcher.test/1");

		apply(environment);

		assertThat(environment.getProperty("logging.level.dev.outpost")).isEqualTo("debug");
		assertThat(environment.getProperty("logging.threshold.console")).isEqualTo("info");
	}

	@Test
	void logLevelsAreUntouchedWhileItIsOff() {
		MockEnvironment environment = new MockEnvironment();

		apply(environment);

		assertThat(environment.getProperty("logging.level.dev.outpost")).isNull();
		assertThat(environment.getProperty("logging.threshold.console")).isNull();
	}

	private static void apply(MockEnvironment environment) {
		new SelfMonitoringSwitch().postProcessEnvironment(environment, new SpringApplication());
	}
}
