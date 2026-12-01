package dev.outpost.bench;

import dev.outpost.TestcontainersConfiguration;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.testcontainers.postgresql.PostgreSQLContainer;

@TestConfiguration(proxyBeanMethods = false)
public class BenchContainerConfiguration {

	private static final long SHARED_MEMORY_BYTES = 2L * 1024 * 1024 * 1024;

	@Bean
	@ServiceConnection
	PostgreSQLContainer postgresContainer() {
		return new PostgreSQLContainer(TestcontainersConfiguration.POSTGRES_IMAGE)
			.withSharedMemorySize(SHARED_MEMORY_BYTES)
			.withCommand("postgres",
				"-c", "shared_buffers=1GB",
				"-c", "effective_cache_size=3GB",
				"-c", "work_mem=32MB",
				"-c", "maintenance_work_mem=512MB",
				"-c", "max_wal_size=8GB",
				"-c", "synchronous_commit=off");
	}

}
