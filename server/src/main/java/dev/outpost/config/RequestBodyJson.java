package dev.outpost.config;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.jackson.autoconfigure.JsonMapperBuilderCustomizer;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.converter.HttpMessageConverters;
import org.springframework.http.converter.json.JacksonJsonHttpMessageConverter;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import tools.jackson.core.TokenStreamFactory;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.json.JsonMapper;

@Configuration
public class RequestBodyJson implements WebMvcConfigurer {

	public static final JsonFactory REMEMBERS_NO_PROPERTY_NAMES = JsonFactory.builder()
		.disable(TokenStreamFactory.Feature.CANONICALIZE_PROPERTY_NAMES)
		.build();

	private final ObjectProvider<JsonMapperBuilderCustomizer> customizers;

	RequestBodyJson(ObjectProvider<JsonMapperBuilderCustomizer> customizers) {
		this.customizers = customizers;
	}

	@Override
	public void configureMessageConverters(HttpMessageConverters.ServerBuilder converters) {
		JsonMapper.Builder mapper = JsonMapper.builder(REMEMBERS_NO_PROPERTY_NAMES);
		customizers.orderedStream().forEach(customizer -> customizer.customize(mapper));
		converters.withJsonConverter(new JacksonJsonHttpMessageConverter(mapper.build()));
	}
}
