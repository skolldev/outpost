package dev.outpost.config;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Duration;
import java.util.Set;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.servlet.resource.ResourceHttpRequestHandler;

@Configuration
class WebConfig implements WebMvcConfigurer {

	private static final String BUNDLE = "classpath:/static/";

	private static final boolean CACHE_EVERY_PATH_EVER_ASKED_FOR = false;

	private final Set<String> bundledFiles;

	WebConfig() throws IOException {
		this.bundledFiles = BundledFileResolver.bundledFiles();
	}

	@Override
	public void addInterceptors(InterceptorRegistry registry) {
		registry.addInterceptor(new HandlerInterceptor() {
			@Override
			public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler)
					throws IOException {
				if (handler instanceof ResourceHttpRequestHandler && couldNameAUrlProtocol(request.getServletPath())) {
					response.sendError(HttpServletResponse.SC_NOT_FOUND);
					return false;
				}
				return true;
			}
		});
		registry.addInterceptor(new HandlerInterceptor() {
			@Override
			public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
				response.setHeader("Referrer-Policy", "no-referrer");
				return true;
			}
		}).addPathPatterns("/invite/**", "/reset/**");
	}

	private static boolean couldNameAUrlProtocol(String path) {
		return path.contains(":");
	}

	@Override
	public void addResourceHandlers(ResourceHandlerRegistry registry) {
		registry.addResourceHandler("/*.js", "/*.css", "/media/**")
			.addResourceLocations(BUNDLE)
			.setCacheControl(CacheControl.maxAge(Duration.ofDays(365)).immutable())
			.resourceChain(CACHE_EVERY_PATH_EVER_ASKED_FOR)
			.addResolver(new BundledFileResolver(bundledFiles, false));

		registry.addResourceHandler("/**")
			.addResourceLocations(BUNDLE)
			.setCacheControl(CacheControl.noCache())
			.resourceChain(CACHE_EVERY_PATH_EVER_ASKED_FOR)
			.addResolver(new BundledFileResolver(bundledFiles, true));
	}
}
