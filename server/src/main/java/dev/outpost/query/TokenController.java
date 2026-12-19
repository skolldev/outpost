package dev.outpost.query;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import dev.outpost.auth.ApiTokenService;
import dev.outpost.auth.UserActions;
import dev.outpost.auth.UserService;
import dev.outpost.config.OutpostProperties;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/internal/tokens")
public class TokenController {

	public record CreateToken(String name, List<String> scopes, @Nullable Boolean personal,
			@Nullable Integer expiresInDays) {
	}

	public record CreatedTokenResponse(@JsonUnwrapped ApiTokenService.ApiToken apiToken, String token, String mcpUrl) {
	}

	private static final Set<String> KNOWN_SCOPES = Set.of(ApiTokenService.SCOPE_TELEMETRY_READ,
			ApiTokenService.SCOPE_ISSUES_WRITE, ApiTokenService.SCOPE_ARTIFACTS_WRITE);

	private static final List<Integer> EXPIRY_PRESET_DAYS = List.of(7, 30, 90, 365);

	private static final Set<String> MEMBER_SCOPES = Set.of(ApiTokenService.SCOPE_TELEMETRY_READ,
			ApiTokenService.SCOPE_ISSUES_WRITE);

	private final ApiTokenService tokens;

	private final UserService users;

	private final OutpostProperties properties;

	private final UserActions actions;

	public TokenController(ApiTokenService tokens, UserService users, OutpostProperties properties,
			UserActions actions) {
		this.tokens = tokens;
		this.users = users;
		this.properties = properties;
		this.actions = actions;
	}

	@GetMapping
	public List<ApiTokenService.ApiToken> list(Authentication authentication) {
		if (isAdmin(authentication)) {
			return tokens.list();
		}
		return caller(authentication).map(user -> tokens.listOwnedBy(user.id())).orElseGet(List::of);
	}

	@PostMapping
	public ResponseEntity<?> create(@RequestBody CreateToken request, Authentication authentication) {
		if (request.name() == null || request.name().isBlank()) {
			return ResponseEntity.badRequest().body(Map.of("detail", "name required"));
		}
		Set<String> scopes = new LinkedHashSet<>(request.scopes() == null ? List.<String>of() : request.scopes());
		scopes.remove(null);
		if (scopes.isEmpty()) {
			return ResponseEntity.badRequest().body(Map.of("detail", "Select at least one scope."));
		}
		if (!KNOWN_SCOPES.containsAll(scopes)) {
			return ResponseEntity.badRequest().body(Map.of("detail", "Unknown scope."));
		}
		if (request.expiresInDays() != null && !EXPIRY_PRESET_DAYS.contains(request.expiresInDays())) {
			return ResponseEntity.badRequest()
				.body(Map.of("detail", "A token expires after " + presetList() + " days, or never.", "field",
						"expires_in_days"));
		}
		boolean admin = isAdmin(authentication);
		if (!admin && !MEMBER_SCOPES.containsAll(scopes)) {
			return ResponseEntity.status(HttpStatus.FORBIDDEN)
				.body(Map.of("detail", "Only an admin can grant the " + ApiTokenService.SCOPE_ARTIFACTS_WRITE
						+ " scope."));
		}
		boolean personal = request.personal() == null ? !admin : request.personal();
		if (!admin && !personal) {
			return ResponseEntity.status(HttpStatus.FORBIDDEN)
				.body(Map.of("detail", "Only an admin can create an installation token."));
		}
		Long ownerUserId = null;
		if (personal) {
			UserService.User owner = caller(authentication).orElse(null);
			if (owner == null) {
				return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
					.body(Map.of("detail", "Your account no longer exists."));
			}
			ownerUserId = owner.id();
		}
		ApiTokenService.CreatedToken created = tokens.create(request.name().strip(), List.copyOf(scopes), ownerUserId,
				request.expiresInDays());
		actions.completed(authentication, "{} API token {} created with scopes {}, expiring {},",
				personal ? "personal" : "installation", created.token().id(), created.token().scopes(),
				created.token().expiresAt() == null ? "never" : created.token().expiresAt());
		return ResponseEntity.status(HttpStatus.CREATED)
			.body(new CreatedTokenResponse(created.token(), created.secret(), properties.baseUrl() + "/mcp"));
	}

	@DeleteMapping("/{id}")
	public ResponseEntity<Void> delete(@PathVariable long id, Authentication authentication) {
		boolean deleted = isAdmin(authentication) ? tokens.delete(id)
				: caller(authentication).map(user -> tokens.deleteOwnedBy(id, user.id())).orElse(false);
		if (deleted) {
			actions.completed(authentication, "API token {} revoked", id);
		}
		return deleted ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
	}

	private static String presetList() {
		List<String> days = EXPIRY_PRESET_DAYS.stream().map(String::valueOf).toList();
		return String.join(", ", days.subList(0, days.size() - 1)) + " or " + days.getLast();
	}

	private Optional<UserService.User> caller(Authentication authentication) {
		return users.findByEmail(authentication.getName());
	}

	private static boolean isAdmin(Authentication authentication) {
		return authentication.getAuthorities()
			.stream()
			.anyMatch(authority -> "ROLE_ADMIN".equals(authority.getAuthority()));
	}
}
