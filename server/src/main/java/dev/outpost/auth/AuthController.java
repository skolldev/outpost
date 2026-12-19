package dev.outpost.auth;

import dev.outpost.logging.LogThrottle;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.security.Principal;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/internal/auth")
public class AuthController {

	private static final Logger log = LoggerFactory.getLogger(AuthController.class);

	public record Credentials(String email, String password) {
	}

	public record PasswordChange(String currentPassword, String newPassword) {
	}

	public record PasswordResetNotice(Instant resetAt, String resetBy, boolean afterSessionBegan) {
	}

	private final UserService users;
	private final SessionCookieService sessions;
	private final UserActions actions;
	private final LogThrottle refusedPasswordChanges = new LogThrottle(Duration.ofMinutes(5));

	public AuthController(UserService users, SessionCookieService sessions, UserActions actions) {
		this.users = users;
		this.sessions = sessions;
		this.actions = actions;
	}

	@PostMapping("/login")
	public ResponseEntity<Map<String, String>> login(@RequestBody Credentials credentials,
			HttpServletResponse response) {
		if (credentials.email() == null || credentials.password() == null) {
			return ResponseEntity.badRequest().body(Map.of("detail", "email and password are required"));
		}
		return users.authenticate(credentials.email(), credentials.password()).map(user -> {
			sessions.issue(response, user.email(), user.role());
			log.info("user {} signed in", user.id());
			return ResponseEntity.ok(Map.of("email", user.email(), "role", user.role()));
		}).orElseGet(() -> ResponseEntity.status(HttpStatus.UNAUTHORIZED)
			.body(Map.of("detail", "invalid credentials")));
	}

	@PostMapping("/logout")
	public ResponseEntity<Void> logout(HttpServletResponse response, Principal principal) {
		sessions.clear(response);
		actions.completed(principal.getName(), "session ended");
		return ResponseEntity.noContent().build();
	}

	@PostMapping("/password")
	public ResponseEntity<Map<String, String>> changePassword(@RequestBody PasswordChange request,
			Principal principal) {
		if (request.currentPassword() == null || request.currentPassword().isEmpty()) {
			return ResponseEntity.badRequest().body(Map.of("detail", "current password is required"));
		}
		if (!UserService.isAcceptablePassword(request.newPassword())) {
			return ResponseEntity.badRequest()
				.body(Map.of("detail", "new password must be at least " + UserService.MIN_PASSWORD_LENGTH
						+ " characters"));
		}
		if (!users.changePassword(principal.getName(), request.currentPassword(), request.newPassword())) {
			refusedPasswordChanges.suppressedSinceLastLine(principal.getName())
				.ifPresent(suppressed -> actions.completed(principal.getName(),
						"password change refused, current password incorrect ({} more since the last line)", suppressed));
			return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
				.body(Map.of("detail", "current password is incorrect"));
		}
		actions.completed(principal.getName(), "password changed");
		return ResponseEntity.noContent().build();
	}

	@GetMapping("/me")
	public ResponseEntity<Map<String, String>> me(HttpServletRequest request) {
		SessionCookieService.Session session = sessions.verify(request);
		if (session == null) {
			return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
		}
		return ResponseEntity.ok(Map.of("email", session.email(), "role", session.role()));
	}

	@GetMapping("/password-reset-notice")
	public ResponseEntity<PasswordResetNotice> passwordResetNotice(HttpServletRequest request) {
		SessionCookieService.Session session = sessions.verify(request);
		if (session == null) {
			return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
		}
		return users.lastPasswordReset(session.email())
			.map(reset -> ResponseEntity.ok(new PasswordResetNotice(reset.resetAt(), reset.resetBy(),
					session.beganBefore(reset.resetAt()))))
			.orElseGet(() -> ResponseEntity.noContent().build());
	}
}
