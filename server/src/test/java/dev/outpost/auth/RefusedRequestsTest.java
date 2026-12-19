package dev.outpost.auth;

import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import dev.outpost.logging.LogThrottle;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

class RefusedRequestsTest {

	private static final String EXPIRED_SECRET = "outpost_expired";

	private final Logger logger = (Logger) LoggerFactory.getLogger(RefusedRequests.class);

	private final ListAppender<ILoggingEvent> lines = new ListAppender<>();

	private final AtomicLong now = new AtomicLong();

	private final AtomicInteger lookups = new AtomicInteger();

	private final ApiTokenService tokens = new ApiTokenService(null) {
		@Override
		public Optional<Long> expiredTokenId(String bearerToken) {
			lookups.incrementAndGet();
			return EXPIRED_SECRET.equals(bearerToken) ? Optional.of(7L) : Optional.empty();
		}
	};

	private final RefusedRequests refused = new RefusedRequests(tokens,
			new LogThrottle(Duration.ofMinutes(1), now::get), new LogThrottle(Duration.ofMinutes(5), now::get));

	@BeforeEach
	void listen() {
		lines.start();
		logger.addAppender(lines);
	}

	@AfterEach
	void stopListening() {
		logger.detachAppender(lines);
	}

	@Test
	void namesAnExpiredTokenByIdAndNeverBySecret() {
		refused.bearerTokenRefused(EXPIRED_SECRET, "/mcp");

		assertThat(messages()).singleElement().asString().contains("API token 7", "/mcp", "expired")
			.doesNotContain(EXPIRED_SECRET);
	}

	@Test
	void aFloodOfUnknownTokensCostsOneLookupAndOneLine() {
		for (int i = 0; i < 50; i++) {
			refused.bearerTokenRefused("guess-" + i, "/mcp");
		}
		assertThat(lookups).hasValue(1);
		assertThat(messages()).singleElement().asString().startsWith("unknown API token").doesNotContain("guess");

		now.addAndGet(Duration.ofMinutes(1).toNanos());
		refused.bearerTokenRefused("guess", "/mcp");

		assertThat(messages().getLast()).contains("49 more");
	}

	@Test
	void namesATokenWithoutTheScopeByIdAndNeverByItsFreeTextName() {
		var caller = UsernamePasswordAuthenticationToken.authenticated("token:private name", null, List.of());
		caller.setDetails(new SecurityConfig.TokenId(9));

		refused.accessDenied(caller, "/api/agent");
		refused.accessDenied(caller, "/api/agent");

		assertThat(messages()).singleElement().asString().contains("API token 9", "/api/agent", "missing a scope")
			.doesNotContain("private name");
	}

	@Test
	void aSignedInUserIsNotNamed() {
		refused.accessDenied(UsernamePasswordAuthenticationToken.authenticated("a@test.local", null, List.of()), null);

		assertThat(messages()).singleElement().asString().startsWith("signed-in user refused on /api/internal")
			.doesNotContain("a@test.local");
	}

	private List<String> messages() {
		return lines.list.stream().map(ILoggingEvent::getFormattedMessage).toList();
	}
}
