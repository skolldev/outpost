package dev.outpost.config;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Duration;
import java.util.List;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.servlet.resource.PathResourceResolver;

@Configuration
class WebConfig implements WebMvcConfigurer {

	private static final String BUNDLE = "classpath:/static/";

	private static final boolean CACHE_EVERY_PATH_EVER_ASKED_FOR = false;

	private static final List<String> SERVER_OWNED = List.of("api/", "actuator/", "healthz", "readyz");

	@Override
	public void addInterceptors(InterceptorRegistry registry) {
		registry.addInterceptor(new HandlerInterceptor() {
			@Override
			public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
				response.setHeader("Referrer-Policy", "no-referrer");
				return true;
			}
		}).addPathPatterns("/invite/**", "/reset/**");
	}

	@Override
	public void addResourceHandlers(ResourceHandlerRegistry registry) {
		registry.addResourceHandler("/*.js", "/*.css", "/media/**")
			.addResourceLocations(BUNDLE)
			.setCacheControl(CacheControl.maxAge(Duration.ofDays(365)).immutable());

		registry.addResourceHandler("/**")
			.addResourceLocations(BUNDLE)
			.setCacheControl(CacheControl.noCache())
			.resourceChain(CACHE_EVERY_PATH_EVER_ASKED_FOR)
			.addResolver(new SpaFallbackResolver());
	}

	private static final class SpaFallbackResolver extends PathResourceResolver {

		@Override
		protected Resource getResource(String resourcePath, Resource location) throws IOException {
			Resource requested = super.getResource(resourcePath, location);
			if (requested != null) {
				return requested;
			}
			if (resourcePath.contains(".") || SERVER_OWNED.stream().anyMatch(resourcePath::startsWith)) {
				return null;
			}
			return super.getResource("index.html", location);
		}
	}
}
