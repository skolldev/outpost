package dev.outpost.auth;

import jakarta.servlet.http.HttpServletResponse;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(PasswordResetRedemptionController.PATH)
public class PasswordResetRedemptionController {

	private static final Logger log = LoggerFactory.getLogger(PasswordResetRedemptionController.class);

	static final String PATH = "/api/internal/auth/reset";

	public static final String NO_LONGER_VALID = "This password reset link is no longer valid.";

	public record Lookup(@Nullable String secret) {
	}

	public record PasswordResetLookup(String email) {
	}

	public record Redemption(@Nullable String secret, @Nullable String password) {
	}

	private final PasswordResetService resets;
	private final SessionCookieService sessions;

	public PasswordResetRedemptionController(PasswordResetService resets, SessionCookieService sessions) {
		this.resets = resets;
		this.sessions = sessions;
	}

	@PostMapping
	public ResponseEntity<?> lookup(@RequestBody Lookup request) {
		if (request.secret() == null) {
			return noLongerValid();
		}
		return resets.findTarget(request.secret())
			.<ResponseEntity<?>>map(user -> ResponseEntity.ok(new PasswordResetLookup(user.email())))
			.orElseGet(PasswordResetRedemptionController::noLongerValid);
	}

	@PostMapping("/redeem")
	public ResponseEntity<Map<String, String>> redeem(@RequestBody Redemption request,
			HttpServletResponse response) {
		if (request.secret() == null) {
			return noLongerValid();
		}
		if (!UserService.isAcceptablePassword(request.password())) {
			return ResponseEntity.badRequest()
				.body(Map.of("detail", "password must be at least " + UserService.MIN_PASSWORD_LENGTH + " characters"));
		}
		return resets.redeem(request.secret(), request.password()).map(user -> {
			log.info("password reset redeemed for user {}", user.id());
			sessions.issue(response, user.email(), user.role());
			return ResponseEntity.ok(Map.of("email", user.email(), "role", user.role()));
		}).orElseGet(PasswordResetRedemptionController::noLongerValid);
	}

	private static ResponseEntity<Map<String, String>> noLongerValid() {
		return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("detail", NO_LONGER_VALID));
	}
}
