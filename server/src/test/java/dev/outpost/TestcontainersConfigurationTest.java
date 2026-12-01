package dev.outpost;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.testcontainers.utility.DockerImageName;

class TestcontainersConfigurationTest {

	private static final DockerImageName IMAGE = TestcontainersConfiguration.POSTGRES_IMAGE;

	private static final Path DOCKER_COMPOSE = Path.of("../docker-compose.yml");

	@Test
	void testDatabaseRunsTheImageAndPlannerCostsDockerComposeShips() throws IOException {
		String compose = Files.readString(DOCKER_COMPOSE, StandardCharsets.UTF_8);

		assertThat(compose)
			.contains("image: " + IMAGE.getUnversionedPart() + ":" + IMAGE.getVersionPart())
			.contains("\"" + TestcontainersConfiguration.RANDOM_PAGE_COST_AS_IN_DOCKER_COMPOSE + "\"");
	}
}
