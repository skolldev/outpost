package dev.outpost.query;

import dev.outpost.auth.PasswordResetService;
import dev.outpost.auth.UserService;
import dev.outpost.config.OutpostProperties;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/internal/users")
@PreAuthorize("hasRole('ADMIN')")
public class UserController {

	public record CreatedPasswordResetResponse(Instant expiresAt, String url) {
	}

	private final UserService users;
	private final PasswordResetService resets;
	private final OutpostProperties properties;

	public UserController(UserService users, PasswordResetService resets, OutpostProperties properties) {
		this.users = users;
		this.resets = resets;
		this.properties = properties;
	}

	@GetMapping
	public List<UserService.ListedUser> list() {
		resets.deleteExpired();
		return users.list();
	}

	@DeleteMapping("/{id}")
	public ResponseEntity<?> delete(@PathVariable long id, Authentication authentication) {
		UserService.User user = users.find(id).orElse(null);
		if (user == null) {
			return ResponseEntity.notFound().build();
		}
		if (user.email().equalsIgnoreCase(authentication.getName())) {
			return ResponseEntity.status(HttpStatus.CONFLICT)
				.body(Map.of("detail", "You cannot delete your own account."));
		}
		if (!users.delete(id)) {
			if (users.find(id).isEmpty()) {
				return ResponseEntity.notFound().build();
			}
			return ResponseEntity.status(HttpStatus.CONFLICT)
				.body(Map.of("detail", "You cannot delete the last remaining admin."));
		}
		return ResponseEntity.noContent().build();
	}

	@PostMapping("/{id}/password-reset")
	public ResponseEntity<?> createPasswordReset(@PathVariable long id, Authentication authentication) {
		UserService.User target = users.find(id).orElse(null);
		if (target == null) {
			return ResponseEntity.notFound().build();
		}
		if (target.email().equalsIgnoreCase(authentication.getName())) {
			return ResponseEntity.status(HttpStatus.CONFLICT)
				.body(Map.of("detail", "You cannot reset your own password. Change it in Account settings."));
		}
		UserService.User creator = users.findByEmail(authentication.getName()).orElse(null);
		if (creator == null) {
			return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
		}
		PasswordResetService.CreatedPasswordReset created = resets.create(id, creator.id());
		return ResponseEntity.status(HttpStatus.CREATED)
			.body(new CreatedPasswordResetResponse(created.expiresAt(),
					properties.baseUrl() + "/reset/" + created.secret()));
	}

	@DeleteMapping("/{id}/password-reset")
	public ResponseEntity<Void> revokePasswordReset(@PathVariable long id) {
		return resets.revoke(id) ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
	}
}
