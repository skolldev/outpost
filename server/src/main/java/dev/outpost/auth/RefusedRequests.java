package dev.outpost.auth;

import dev.outpost.logging.LogThrottle;
import java.time.Duration;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.core.Authentication;

final class RefusedRequests {

	private static final Logger log = LoggerFactory.getLogger(RefusedRequests.class);

	private static final String BROWSER_API = "/api/internal";

	private record TokenOnSurface(long tokenId, String surface) {
	}

	private final ApiTokenService apiTokens;

	private final LogThrottle unauthenticated;

	private final LogThrottle forbidden;

	RefusedRequests(ApiTokenService apiTokens) {
		this(apiTokens, new LogThrottle(Duration.ofMinutes(1)), new LogThrottle(Duration.ofMinutes(5)));
	}

	RefusedRequests(ApiTokenService apiTokens, LogThrottle unauthenticated, LogThrottle forbidden) {
		this.apiTokens = apiTokens;
		this.unauthenticated = unauthenticated;
		this.forbidden = forbidden;
	}

	void bearerTokenRefused(String bearerToken, String surface) {
		unauthenticated.suppressedSinceLastLine(surface).ifPresent(suppressed -> {
			try {
				apiTokens.expiredTokenId(bearerToken)
					.ifPresentOrElse(
							id -> log.warn("API token {} refused on {}: expired ({} more refusals since the last line)", id,
									surface, suppressed),
							() -> log.warn("unknown API token refused on {} ({} more refusals since the last line)", surface,
									suppressed));
			}
			catch (RuntimeException e) {
				log.warn("API token refused on {}, and it could not be looked up: {}", surface,
						e.getClass().getSimpleName());
			}
		});
	}

	void accessDenied(@Nullable Authentication caller, @Nullable String surface) {
		String refusedOn = surface == null ? BROWSER_API : surface;
		if (caller != null && caller.getDetails() instanceof SecurityConfig.TokenId token) {
			forbidden.suppressedSinceLastLine(new TokenOnSurface(token.value(), refusedOn))
				.ifPresent(suppressed -> log.warn(
						"API token {} refused on {}: missing a scope ({} more refusals since the last line)",
						token.value(), refusedOn, suppressed));
			return;
		}
		forbidden.suppressedSinceLastLine(refusedOn)
			.ifPresent(suppressed -> log.info(
					"signed-in user refused on {}: not permitted ({} more refusals since the last line)", refusedOn,
					suppressed));
	}
}
