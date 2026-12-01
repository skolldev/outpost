package dev.outpost;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

@TestConfiguration(proxyBeanMethods = false)
public class TestcontainersConfiguration {

	public static final DockerImageName POSTGRES_IMAGE = DockerImageName.parse("postgres:17-alpine");

	static final String RANDOM_PAGE_COST_AS_IN_DOCKER_COMPOSE = "random_page_cost=1.1";

	private static final String[] COMMAND_REPLACING_TESTCONTAINERS_DEFAULTS = {
		"postgres", "-c", "fsync=off", "-c", RANDOM_PAGE_COST_AS_IN_DOCKER_COMPOSE };

	@Bean
	@ServiceConnection
	PostgreSQLContainer postgresContainer() {
		return new PostgreSQLContainer(POSTGRES_IMAGE).withCommand(COMMAND_REPLACING_TESTCONTAINERS_DEFAULTS);
	}
}
