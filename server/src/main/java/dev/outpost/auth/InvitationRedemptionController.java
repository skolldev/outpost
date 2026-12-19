package dev.outpost.auth;

import jakarta.servlet.http.HttpServletResponse;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(InvitationRedemptionController.PATH)
public class InvitationRedemptionController {

	private static final Logger log = LoggerFactory.getLogger(InvitationRedemptionController.class);

	static final String PATH = "/api/internal/auth/invitation";

	public static final String NO_LONGER_VALID = "This invitation is no longer valid.";

	public record Lookup(@Nullable String secret) {
	}

	public record InvitationLookup(String role) {
	}

	public record Redemption(@Nullable String secret, @Nullable String email, @Nullable String password) {
	}

	private final InvitationService invitations;
	private final SessionCookieService sessions;

	public InvitationRedemptionController(InvitationService invitations, SessionCookieService sessions) {
		this.invitations = invitations;
		this.sessions = sessions;
	}

	@PostMapping
	public ResponseEntity<?> lookup(@RequestBody Lookup request) {
		if (request.secret() == null) {
			return noLongerValid();
		}
		return invitations.findUsable(request.secret())
			.<ResponseEntity<?>>map(invitation -> ResponseEntity.ok(new InvitationLookup(invitation.role())))
			.orElseGet(InvitationRedemptionController::noLongerValid);
	}

	@PostMapping("/redeem")
	public ResponseEntity<Map<String, String>> redeem(@RequestBody Redemption request,
			HttpServletResponse response) {
		if (request.secret() == null) {
			return noLongerValid();
		}
		if (request.email() == null || !request.email().contains("@")) {
			return ResponseEntity.badRequest().body(Map.of("detail", "valid email required"));
		}
		if (!UserService.isAcceptablePassword(request.password())) {
			return ResponseEntity.badRequest()
				.body(Map.of("detail", "password must be at least " + UserService.MIN_PASSWORD_LENGTH + " characters"));
		}
		try {
			return invitations.redeem(request.secret(), request.email().strip(), request.password()).map(redeemed -> {
				UserService.User user = redeemed.user();
				log.info("invitation {} redeemed: user {} created with role {}", redeemed.invitationId(), user.id(),
						user.role());
				sessions.issue(response, user.email(), user.role());
				return ResponseEntity.ok(Map.of("email", user.email(), "role", user.role()));
			}).orElseGet(InvitationRedemptionController::noLongerValid);
		}
		catch (DuplicateKeyException e) {
			return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("detail", "email already registered"));
		}
	}

	private static ResponseEntity<Map<String, String>> noLongerValid() {
		return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("detail", NO_LONGER_VALID));
	}
}
