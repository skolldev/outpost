package dev.outpost.bench;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.db.PartitionManager;
import dev.outpost.support.TelemetrySeeder;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Tag("benchmark")
@Tag("scratch")
class ScratchDatabase {

	private static final String JDBC_URL = "outpost.bench.jdbcUrl";

	@Autowired
	JdbcClient jdbc;

	@Autowired
	PartitionManager partitions;

	@DynamicPropertySource
	static void connectToTheContainerTheScriptStarted(DynamicPropertyRegistry registry) {
		registry.add("spring.datasource.url", ScratchDatabase::jdbcUrl);
		registry.add("spring.datasource.username",
				() -> BenchContainerConfiguration.DATABASE_USER_AND_PASSWORD_AS_TESTCONTAINERS_NAMES_THEM);
		registry.add("spring.datasource.password",
				() -> BenchContainerConfiguration.DATABASE_USER_AND_PASSWORD_AS_TESTCONTAINERS_NAMES_THEM);
	}

	private static String jdbcUrl() {
		String url = System.getProperty(JDBC_URL);
		assertThat(url).as("-Pbench.jdbcUrl — scripts/bench-db.sh starts the database and passes it").isNotBlank();
		return url;
	}

	@Test
	void seed() {
		double scale = Double.parseDouble(System.getProperty("outpost.bench.scale", "1.0"));
		TelemetrySeeder.Seeded seeded = new TelemetrySeeder(jdbc, partitions)
			.seed(TelemetrySeeder.Scale.DEFAULT.times(scale));

		System.out.printf("seeded %d events, %d log records, %d transactions, %d spans at scale %s%n", seeded.events(),
				seeded.logs(), seeded.txns(), seeded.spans(), scale);
		seeded.settings().forEach((name, value) -> System.out.printf("%s = %s%n", name, value));
	}

}
