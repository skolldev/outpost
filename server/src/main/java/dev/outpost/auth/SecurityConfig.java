package dev.outpost.auth;

import dev.outpost.selfmonitoring.UiMonitoringController;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import java.util.Optional;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.OncePerRequestFilter;

@Configuration
@EnableWebSecurity
@EnableMethodSecurity
public class SecurityConfig {

	@Bean
	SecurityFilterChain filterChain(HttpSecurity http, SessionCookieService sessions, ApiTokenService apiTokens)
			throws Exception {
		RefusedRequests refused = new RefusedRequests(apiTokens);
		return http
			.csrf(csrf -> csrf.disable())
			.cors(cors -> cors.configurationSource(ingestCorsSource()))
			.sessionManagement(session -> session.disable())
			.securityContext(context -> context.disable())
			.requestCache(cache -> cache.disable())
			.authorizeHttpRequests(auth -> auth
				.requestMatchers("/api/internal/auth/login", InvitationRedemptionController.PATH,
						InvitationRedemptionController.PATH + "/redeem", PasswordResetRedemptionController.PATH,
						PasswordResetRedemptionController.PATH + "/redeem", UiMonitoringController.PATH)
				.permitAll()
				.requestMatchers("/api/internal/**").authenticated()
				.requestMatchers("/api/0/**").hasAuthority("SCOPE_" + ApiTokenService.SCOPE_ARTIFACTS_WRITE)
				.requestMatchers(HttpMethod.PATCH, ApiTokenFilter.TUI_API + "/**")
				.hasAllAuthorities("SCOPE_" + ApiTokenService.SCOPE_TELEMETRY_READ,
						"SCOPE_" + ApiTokenService.SCOPE_ISSUES_WRITE)
				.requestMatchers("/mcp", "/mcp/**", ApiTokenFilter.AGENT_API, ApiTokenFilter.AGENT_API + "/**",
						ApiTokenFilter.TUI_API, ApiTokenFilter.TUI_API + "/**")
				.hasAuthority("SCOPE_" + ApiTokenService.SCOPE_TELEMETRY_READ)
				.anyRequest().permitAll())
			.exceptionHandling(handling -> handling
				.authenticationEntryPoint((request, response, e) -> refuseAnonymous(request, response, apiTokens, refused))
				.accessDeniedHandler((request, response, e) -> denyAccess(request, response, refused)))
			.addFilterBefore(new SessionCookieFilter(sessions), UsernamePasswordAuthenticationFilter.class)
			.addFilterBefore(new ApiTokenFilter(apiTokens), UsernamePasswordAuthenticationFilter.class)
			.addFilterAfter(new AnonymousBodyLimit(), AuthorizationFilter.class)
			.build();
	}

	record TokenId(long value) {
	}

	private static void refuseAnonymous(HttpServletRequest request, HttpServletResponse response,
			ApiTokenService apiTokens, RefusedRequests refused) throws IOException {
		ApiTokenFilter.surface(request.getRequestURI())
			.ifPresent(surface -> ApiTokenFilter.bearerToken(request)
				.ifPresent(token -> refused.bearerTokenRefused(token, surface)));
		if (ApiTokenFilter.tuiSurface(request.getRequestURI())) {
			response.setHeader("WWW-Authenticate", ApiTokenFilter.bearerToken(request)
				.map(token -> apiTokens.expired(token)
						? "Bearer error=\"invalid_token\", error_description=\"The access token expired\""
						: "Bearer error=\"invalid_token\"")
				.orElse("Bearer"));
		}
		response.sendError(HttpStatus.UNAUTHORIZED.value());
	}

	private static void denyAccess(HttpServletRequest request, HttpServletResponse response,
			RefusedRequests refused) throws IOException {
		refused.accessDenied(SecurityContextHolder.getContext().getAuthentication(),
				ApiTokenFilter.surface(request.getRequestURI()).orElse(null));
		boolean mcpSurface = ApiTokenFilter.mcpSurface(request.getRequestURI());
		boolean tuiSurface = ApiTokenFilter.tuiSurface(request.getRequestURI());
		if (mcpSurface || tuiSurface) {
			boolean changesStatus = tuiSurface && HttpMethod.PATCH.matches(request.getMethod());
			response.setHeader("WWW-Authenticate",
					"Bearer error=\"insufficient_scope\", scope=\"" + ApiTokenService.SCOPE_TELEMETRY_READ
							+ (changesStatus ? " " + ApiTokenService.SCOPE_ISSUES_WRITE : "") + "\"");
		}
		response.sendError(mcpSurface ? HttpStatus.UNAUTHORIZED.value() : HttpStatus.FORBIDDEN.value());
	}

	private CorsConfigurationSource ingestCorsSource() {
		CorsConfiguration ingest = new CorsConfiguration();
		ingest.setAllowedOrigins(List.of("*"));
		ingest.setAllowedMethods(List.of("POST", "OPTIONS"));
		ingest.setAllowedHeaders(List.of("sentry-trace", "baggage", "content-type", "content-encoding",
				"x-sentry-auth", "authorization"));
		ingest.setExposedHeaders(List.of("x-sentry-rate-limits", "retry-after"));
		ingest.setAllowCredentials(false);
		UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
		source.registerCorsConfiguration("/api/{projectId:\\d+}/**", ingest);
		return source;
	}

	static final class ApiTokenFilter extends OncePerRequestFilter {

		private static final String MCP = "/mcp";

		static final String AGENT_API = "/api/agent";

		static final String TUI_API = "/api/tui";

		private static final List<String> BEARER_SURFACES = List.of("/api/0", MCP, AGENT_API, TUI_API);

		private final ApiTokenService apiTokens;

		ApiTokenFilter(ApiTokenService apiTokens) {
			this.apiTokens = apiTokens;
		}

		@Override
		protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
				throws ServletException, IOException {
			if (surface(request.getRequestURI()).isPresent()
					&& SecurityContextHolder.getContext().getAuthentication() == null) {
				bearerToken(request).flatMap(apiTokens::authenticate).ifPresent(token -> {
					var authorities = token.scopes().stream()
						.map(scope -> new SimpleGrantedAuthority("SCOPE_" + scope))
						.toList();
					var authentication = UsernamePasswordAuthenticationToken.authenticated("token:" + token.name(), null,
							authorities);
					authentication.setDetails(new TokenId(token.id()));
					SecurityContextHolder.getContext().setAuthentication(authentication);
				});
			}
			try {
				chain.doFilter(request, response);
			}
			finally {
				SecurityContextHolder.clearContext();
			}
		}

		@Override
		protected boolean shouldNotFilterAsyncDispatch() {
			return false;
		}

		static Optional<String> surface(String uri) {
			return BEARER_SURFACES.stream().filter(surface -> below(uri, surface)).findFirst();
		}

		static Optional<String> bearerToken(HttpServletRequest request) {
			String header = request.getHeader("Authorization");
			return header != null && header.startsWith("Bearer ")
					? Optional.of(header.substring("Bearer ".length()).strip()) : Optional.empty();
		}

		static boolean mcpSurface(String uri) {
			return below(uri, MCP);
		}

		static boolean tuiSurface(String uri) {
			return below(uri, TUI_API);
		}

		private static boolean below(String uri, String surface) {
			return uri.equals(surface) || uri.startsWith(surface + "/");
		}
	}

	static final class SessionCookieFilter extends OncePerRequestFilter {

		private final SessionCookieService sessions;

		SessionCookieFilter(SessionCookieService sessions) {
			this.sessions = sessions;
		}

		@Override
		protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
				throws ServletException, IOException {
			SessionCookieService.Session session = sessions.verify(request);
			if (session != null) {
				var authentication = UsernamePasswordAuthenticationToken.authenticated(session.email(), null,
						List.of(new SimpleGrantedAuthority("ROLE_" + session.role().toUpperCase())));
				SecurityContextHolder.getContext().setAuthentication(authentication);
			}
			try {
				chain.doFilter(request, response);
			}
			finally {
				SecurityContextHolder.clearContext();
			}
		}
	}
}
