package dev.outpost.auth;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

@Service
public class SessionCookieService {

	private static final Logger log = LoggerFactory.getLogger(SessionCookieService.class);

	public static final String COOKIE_NAME = "outpost_session";
	private static final Duration SESSION_TTL = Duration.ofDays(14);
	private static final String SECRET_SETTING = "session.signing-secret";

	private final byte[] secret;

	public SessionCookieService(JdbcClient jdbc) {
		this.secret = loadOrCreateSecret(jdbc);
	}

	private static byte[] loadOrCreateSecret(JdbcClient jdbc) {
		byte[] fresh = new byte[32];
		new SecureRandom().nextBytes(fresh);
		String created = HexFormat.of().formatHex(fresh);
		String stored = jdbc.sql("""
				INSERT INTO setting (key, value) VALUES (?, ?)
				ON CONFLICT (key) DO UPDATE SET value = setting.value
				RETURNING value
				""").param(SECRET_SETTING).param(created).query(String.class).single();
		if (stored.equals(created)) {
			log.info("created a new session signing secret; earlier sessions are no longer valid");
		}
		return HexFormat.of().parseHex(stored);
	}

	public record Session(String email, String role, Instant issuedAt) {

		public boolean beganBefore(Instant moment) {
			return moment.truncatedTo(ChronoUnit.SECONDS).isAfter(issuedAt);
		}
	}

	public void issue(HttpServletResponse response, String email, String role) {
		long expiry = Instant.now().plus(SESSION_TTL).getEpochSecond();
		String payload = base64(email.getBytes(StandardCharsets.UTF_8)) + "." + base64(role.getBytes(StandardCharsets.UTF_8))
				+ "." + expiry;
		String value = payload + "." + base64(hmac(payload));
		response.addCookie(build(value, (int) SESSION_TTL.toSeconds()));
	}

	public void clear(HttpServletResponse response) {
		response.addCookie(build("", 0));
	}

	public Session verify(HttpServletRequest request) {
		Cookie[] cookies = request.getCookies();
		if (cookies == null) {
			return null;
		}
		for (Cookie cookie : cookies) {
			if (COOKIE_NAME.equals(cookie.getName())) {
				return verifyValue(cookie.getValue());
			}
		}
		return null;
	}

	private Session verifyValue(String value) {
		String[] parts = value.split("\\.");
		if (parts.length != 4) {
			return null;
		}
		String payload = parts[0] + "." + parts[1] + "." + parts[2];
		try {
			byte[] expected = hmac(payload);
			byte[] actual = Base64.getUrlDecoder().decode(parts[3]);
			if (!MessageDigest.isEqual(expected, actual)) {
				return null;
			}
			if (Long.parseLong(parts[2]) < Instant.now().getEpochSecond()) {
				return null;
			}
			return new Session(new String(Base64.getUrlDecoder().decode(parts[0]), StandardCharsets.UTF_8),
					new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8),
					Instant.ofEpochSecond(Long.parseLong(parts[2])).minus(SESSION_TTL));
		}
		catch (IllegalArgumentException e) {
			return null;
		}
	}

	private Cookie build(String value, int maxAge) {
		Cookie cookie = new Cookie(COOKIE_NAME, value);
		cookie.setHttpOnly(true);
		cookie.setPath("/");
		cookie.setMaxAge(maxAge);
		cookie.setAttribute("SameSite", "Lax");
		return cookie;
	}

	private byte[] hmac(String payload) {
		try {
			Mac mac = Mac.getInstance("HmacSHA256");
			mac.init(new SecretKeySpec(secret, "HmacSHA256"));
			return mac.doFinal(payload.getBytes(StandardCharsets.UTF_8));
		}
		catch (Exception e) {
			throw new IllegalStateException(e);
		}
	}

	private static String base64(byte[] bytes) {
		return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
	}
}
