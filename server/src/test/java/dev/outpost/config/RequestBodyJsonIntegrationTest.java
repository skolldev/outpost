package dev.outpost.config;

import static org.assertj.core.api.Assertions.assertThat;

import dev.outpost.TestcontainersConfiguration;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.converter.json.JacksonJsonHttpMessageConverter;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerAdapter;
import tools.jackson.core.TokenStreamFactory;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
		properties = { "outpost.admin.email=admin@test.local", "outpost.admin.password=test-password" })
@Import(TestcontainersConfiguration.class)
class RequestBodyJsonIntegrationTest {

	@Autowired
	@Qualifier("requestMappingHandlerAdapter")
	RequestMappingHandlerAdapter controllers;

	@Autowired
	JsonMapper telemetry;

	@Test
	void requestBodiesAreReadWithoutRememberingTheirPropertyNames() {
		assertThat(controllers.getMessageConverters()).filteredOn(JacksonJsonHttpMessageConverter.class::isInstance)
			.singleElement()
			.satisfies(converter -> {
				JsonMapper requests = ((JacksonJsonHttpMessageConverter) converter).getMapper();
				assertThat(requests.tokenStreamFactory()
					.isEnabled(TokenStreamFactory.Feature.CANONICALIZE_PROPERTY_NAMES)).isFalse();
				assertThat(requests.serializationConfig().getPropertyNamingStrategy())
					.isEqualTo(telemetry.serializationConfig().getPropertyNamingStrategy());
			});
	}
}
