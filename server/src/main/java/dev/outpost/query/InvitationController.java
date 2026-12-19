package dev.outpost.query;

import dev.outpost.auth.InvitationService;
import dev.outpost.auth.UserActions;
import dev.outpost.auth.UserService;
import dev.outpost.config.OutpostProperties;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/internal/invitations")
@PreAuthorize("hasRole('ADMIN')")
public class InvitationController {

	public static final int MAX_NOTE_LENGTH = 200;

	public record CreateInvitation(@Nullable String role, @Nullable String note) {
	}

	public record CreatedInvitationResponse(long id, String role, @Nullable String note, Instant createdAt,
			Instant expiresAt, String url) {
	}

	private static final Set<String> ROLES = Set.of("admin", "member");

	private final InvitationService invitations;
	private final UserService users;
	private final OutpostProperties properties;
	private final UserActions actions;

	public InvitationController(InvitationService invitations, UserService users, OutpostProperties properties,
			UserActions actions) {
		this.invitations = invitations;
		this.users = users;
		this.properties = properties;
		this.actions = actions;
	}

	@GetMapping
	public List<InvitationService.Invitation> list() {
		return invitations.listUsable();
	}

	@PostMapping
	public ResponseEntity<?> create(@RequestBody CreateInvitation request, Authentication authentication) {
		if (request.role() == null || !ROLES.contains(request.role())) {
			return ResponseEntity.badRequest().body(Map.of("detail", "role must be admin or member"));
		}
		String note = request.note() == null || request.note().isBlank() ? null : request.note().strip();
		if (note != null && note.codePointCount(0, note.length()) > MAX_NOTE_LENGTH) {
			return ResponseEntity.badRequest()
				.body(Map.of("detail", "note must be at most " + MAX_NOTE_LENGTH + " characters"));
		}
		UserService.User creator = users.findByEmail(authentication.getName()).orElse(null);
		if (creator == null) {
			return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
		}
		InvitationService.CreatedInvitation created = invitations.create(request.role(), note, creator.id());
		InvitationService.Invitation invitation = created.invitation();
		actions.completed(authentication, "invitation {} created with role {}, expiring {},", invitation.id(),
				invitation.role(), invitation.expiresAt());
		return ResponseEntity.status(HttpStatus.CREATED)
			.body(new CreatedInvitationResponse(invitation.id(), invitation.role(), invitation.note(),
					invitation.createdAt(), invitation.expiresAt(),
					properties.baseUrl() + "/invite/" + created.secret()));
	}

	@DeleteMapping("/{id}")
	public ResponseEntity<Void> revoke(@PathVariable long id, Authentication authentication) {
		if (!invitations.revoke(id)) {
			return ResponseEntity.notFound().build();
		}
		actions.completed(authentication, "invitation {} revoked", id);
		return ResponseEntity.noContent().build();
	}
}
