package dev.outpost.auth;

import dev.outpost.logging.LogThrottle;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class UserService {

	private static final Logger log = LoggerFactory.getLogger(UserService.class);

	private static final String NO_SUCH_ACCOUNT = "no such account";

	public static final int MIN_PASSWORD_LENGTH = 8;

	public record User(long id, String email, String role, Instant createdAt) {
	}

	public record ListedUser(long id, String email, String role, Instant createdAt,
			@Nullable Instant passwordResetAt, @Nullable String passwordResetBy,
			@Nullable Instant passwordResetExpiresAt) {
	}

	public static boolean isAcceptablePassword(String password) {
		return password != null && password.codePointCount(0, password.length()) >= MIN_PASSWORD_LENGTH;
	}

	private final LogThrottle refusedSignIns = new LogThrottle(Duration.ofMinutes(5));
	private final JdbcClient jdbc;
	private final PasswordEncoder passwordEncoder = new PasswordHashing(
			Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8(),
			PasswordHashing.atOnce(Runtime.getRuntime().maxMemory(), Runtime.getRuntime().availableProcessors()));

	public UserService(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	private record UserWithHash(User user, String passwordHash) {
	}

	private User mapUser(java.sql.ResultSet rs, int rowNum) throws java.sql.SQLException {
		return new User(rs.getLong("id"), rs.getString("email"), rs.getString("role"),
				rs.getTimestamp("created_at").toInstant());
	}

	public Optional<User> authenticate(String email, String password) {
		Optional<UserWithHash> account = jdbc
			.sql("SELECT id, email, password_hash, role, created_at FROM app_user WHERE lower(email) = lower(?)")
			.param(email)
			.query((rs, i) -> new UserWithHash(mapUser(rs, i), rs.getString("password_hash")))
			.optional();
		Optional<User> signedIn = account.filter(u -> passwordEncoder.matches(password, u.passwordHash()))
			.map(UserWithHash::user);
		if (signedIn.isEmpty()) {
			logRefusedSignIn(account.map(UserWithHash::user));
		}
		return signedIn;
	}

	private void logRefusedSignIn(Optional<User> account) {
		Object key = account.<Object>map(User::id).orElse(NO_SUCH_ACCOUNT);
		refusedSignIns.suppressedSinceLastLine(key)
			.ifPresent(suppressed -> account.ifPresentOrElse(
					user -> log.warn("sign-in refused for user {}: wrong password ({} more since the last line)", user.id(),
							suppressed),
					() -> log.warn("sign-in refused: no such account ({} more since the last line)", suppressed)));
	}

	public List<ListedUser> list() {
		return jdbc.sql("""
				SELECT u.id, u.email, u.role, u.created_at, u.password_reset_at, u.password_reset_by,
					r.expires_at AS password_reset_expires_at
				FROM app_user u
				LEFT JOIN password_reset r ON r.user_id = u.id AND r.expires_at > now()
				ORDER BY u.id
				""")
			.query((rs, i) -> new ListedUser(rs.getLong("id"), rs.getString("email"), rs.getString("role"),
					rs.getTimestamp("created_at").toInstant(), instant(rs.getTimestamp("password_reset_at")),
					rs.getString("password_reset_by"), instant(rs.getTimestamp("password_reset_expires_at"))))
			.list();
	}

	private static @Nullable Instant instant(@Nullable Timestamp timestamp) {
		return timestamp == null ? null : timestamp.toInstant();
	}

	public User create(String email, String password, String role) {
		return jdbc.sql("""
				INSERT INTO app_user (email, password_hash, role) VALUES (?, ?, ?)
				RETURNING id, email, role, created_at
				""")
			.param(email)
			.param(passwordEncoder.encode(password))
			.param(role)
			.query(this::mapUser)
			.single();
	}

	@Transactional
	public boolean changePassword(String email, String currentPassword, String newPassword) {
		Optional<String> currentHash = jdbc
			.sql("SELECT password_hash FROM app_user WHERE lower(email) = lower(?) FOR UPDATE")
			.param(email)
			.query(String.class)
			.optional();
		if (currentHash.isEmpty() || !passwordEncoder.matches(currentPassword, currentHash.get())) {
			return false;
		}
		jdbc.sql("UPDATE app_user SET password_hash = ? WHERE lower(email) = lower(?)")
			.param(passwordEncoder.encode(newPassword))
			.param(email)
			.update();
		jdbc.sql("DELETE FROM password_reset WHERE user_id = (SELECT id FROM app_user WHERE lower(email) = lower(?))")
			.param(email)
			.update();
		return true;
	}

	public User resetPassword(long id, String newPassword, String resetBy) {
		return jdbc.sql("""
				UPDATE app_user SET password_hash = ?, password_reset_at = ?, password_reset_by = ?
				WHERE id = ?
				RETURNING id, email, role, created_at
				""")
			.param(passwordEncoder.encode(newPassword))
			.param(Timestamp.from(Instant.now()))
			.param(resetBy)
			.param(id)
			.query(this::mapUser)
			.single();
	}

	public record LastPasswordReset(Instant resetAt, String resetBy) {
	}

	public Optional<LastPasswordReset> lastPasswordReset(String email) {
		return jdbc.sql("""
				SELECT password_reset_at, password_reset_by FROM app_user
				WHERE lower(email) = lower(?) AND password_reset_at IS NOT NULL
				""")
			.param(email)
			.query((rs, i) -> new LastPasswordReset(rs.getTimestamp("password_reset_at").toInstant(),
					rs.getString("password_reset_by")))
			.optional();
	}

	public Optional<User> findByEmail(String email) {
		return jdbc.sql("SELECT id, email, role, created_at FROM app_user WHERE lower(email) = lower(?)")
			.param(email)
			.query(this::mapUser)
			.optional();
	}

	public Optional<User> find(long id) {
		return jdbc.sql("SELECT id, email, role, created_at FROM app_user WHERE id = ?")
			.param(id)
			.query(this::mapUser)
			.optional();
	}

	public boolean delete(long id) {
		return jdbc.sql("""
				DELETE FROM app_user
				WHERE id = ?
					AND (role <> 'admin'
						OR EXISTS (SELECT 1 FROM app_user other WHERE other.role = 'admin' AND other.id <> ? FOR UPDATE))
				""").param(id).param(id).update() == 1;
	}

	public long count() {
		return jdbc.sql("SELECT count(*) FROM app_user").query(Long.class).single();
	}
}
