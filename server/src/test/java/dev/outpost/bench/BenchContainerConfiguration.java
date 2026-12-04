package dev.outpost.bench;

import dev.outpost.TestcontainersConfiguration;
import java.util.ArrayList;
import java.util.List;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.testcontainers.postgresql.PostgreSQLContainer;

@TestConfiguration(proxyBeanMethods = false)
public class BenchContainerConfiguration {

	public static final long SHARED_MEMORY_BYTES = 2L * 1024 * 1024 * 1024;

	public static final List<String> SERVER_SETTINGS = List.of("shared_buffers=1GB", "effective_cache_size=3GB",
			"work_mem=32MB", "maintenance_work_mem=512MB", "max_wal_size=8GB", "synchronous_commit=off");

	public static final String DATABASE_USER_AND_PASSWORD_AS_TESTCONTAINERS_NAMES_THEM = "test";

	@Bean
	@ServiceConnection
	PostgreSQLContainer postgresContainer() {
		return new PostgreSQLContainer(TestcontainersConfiguration.POSTGRES_IMAGE)
			.withSharedMemorySize(SHARED_MEMORY_BYTES)
			.withCommand(command());
	}

	private static String[] command() {
		List<String> command = new ArrayList<>(List.of("postgres"));
		for (String setting : SERVER_SETTINGS) {
			command.add("-c");
			command.add(setting);
		}
		return command.toArray(String[]::new);
	}

}
