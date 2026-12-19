package dev.outpost.auth;

import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PasswordResetService {

	private static final Logger log = LoggerFactory.getLogger(PasswordResetService.class);

	public static final Duration LIFETIME = Duration.ofHours(24);

	public record CreatedPasswordReset(Instant expiresAt, String secret) {
	}

	private record Redeemed(long userId, String resetBy) {
	}

	private final JdbcClient jdbc;
	private final UserService users;

	public PasswordResetService(JdbcClient jdbc, UserService users) {
		this.jdbc = jdbc;
		this.users = users;
	}

	public CreatedPasswordReset create(long userId, long createdBy) {
		OneTimeSecret secret = OneTimeSecret.generate();
		Instant expiresAt = jdbc.sql("""
				INSERT INTO password_reset (secret_hash, user_id, created_by, expires_at)
				VALUES (?, ?, ?, now() + make_interval(secs => ?))
				ON CONFLICT (user_id) DO UPDATE SET secret_hash = EXCLUDED.secret_hash,
					created_by = EXCLUDED.created_by, created_at = now(), expires_at = EXCLUDED.expires_at
				RETURNING expires_at
				""")
			.param(secret.hash())
			.param(userId)
			.param(createdBy)
			.param(LIFETIME.toSeconds())
			.query((rs, i) -> rs.getTimestamp("expires_at").toInstant())
			.single();
		return new CreatedPasswordReset(expiresAt, secret.secret());
	}

	public boolean revoke(long userId) {
		deleteExpired();
		return jdbc.sql("DELETE FROM password_reset WHERE user_id = ?").param(userId).update() > 0;
	}

	public Optional<UserService.User> findTarget(String secret) {
		deleteExpired();
		return jdbc.sql("SELECT user_id FROM password_reset WHERE secret_hash = ? AND expires_at > now()")
			.param(OneTimeSecret.hash(secret))
			.query(Long.class)
			.optional()
			.flatMap(users::find);
	}

	@Transactional
	public Optional<UserService.User> redeem(String secret, String newPassword) {
		return jdbc.sql("""
				DELETE FROM password_reset r
				USING app_user creator
				WHERE r.secret_hash = ? AND r.expires_at > now() AND creator.id = r.created_by
				RETURNING r.user_id, creator.email
				""")
			.param(OneTimeSecret.hash(secret))
			.query((rs, i) -> new Redeemed(rs.getLong("user_id"), rs.getString("email")))
			.optional()
			.map(redeemed -> users.resetPassword(redeemed.userId(), newPassword, redeemed.resetBy()));
	}

	public void deleteExpired() {
		int expired = jdbc.sql("DELETE FROM password_reset WHERE expires_at <= now()").update();
		if (expired > 0) {
			log.info("{} expired password resets removed", expired);
		}
	}
}
