package dev.outpost.auth;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class InvitationService {

	public static final Duration LIFETIME = Duration.ofDays(7);

	public record Invitation(long id, String role, @Nullable String note, Instant createdAt, Instant expiresAt) {
	}

	public record CreatedInvitation(Invitation invitation, String secret) {
	}

	private static final String SELECT_USABLE = """
			SELECT id, role, note, created_at, expires_at FROM invitation WHERE expires_at > now()
			""";

	private final JdbcClient jdbc;
	private final UserService users;

	public InvitationService(JdbcClient jdbc, UserService users) {
		this.jdbc = jdbc;
		this.users = users;
	}

	public CreatedInvitation create(String role, @Nullable String note, long createdBy) {
		OneTimeSecret secret = OneTimeSecret.generate();
		Invitation invitation = jdbc.sql("""
				INSERT INTO invitation (secret_hash, role, note, created_by, expires_at)
				VALUES (?, ?, ?, ?, now() + make_interval(secs => ?))
				RETURNING id, role, note, created_at, expires_at
				""")
			.param(secret.hash())
			.param(role)
			.param(note)
			.param(createdBy)
			.param(LIFETIME.toSeconds())
			.query(InvitationService::mapInvitation)
			.single();
		return new CreatedInvitation(invitation, secret.secret());
	}

	public List<Invitation> listUsable() {
		deleteExpired();
		return jdbc.sql(SELECT_USABLE + "ORDER BY id").query(InvitationService::mapInvitation).list();
	}

	public boolean revoke(long id) {
		return jdbc.sql("DELETE FROM invitation WHERE id = ?").param(id).update() > 0;
	}

	public Optional<Invitation> findUsable(String secret) {
		deleteExpired();
		return jdbc.sql(SELECT_USABLE + "AND secret_hash = ?")
			.param(OneTimeSecret.hash(secret))
			.query(InvitationService::mapInvitation)
			.optional();
	}

	@Transactional
	public Optional<UserService.User> redeem(String secret, String email, String password) {
		Optional<String> role = jdbc
			.sql("DELETE FROM invitation WHERE secret_hash = ? AND expires_at > now() RETURNING role")
			.param(OneTimeSecret.hash(secret))
			.query(String.class)
			.optional();
		return role.map(r -> users.create(email, password, r));
	}

	private void deleteExpired() {
		jdbc.sql("DELETE FROM invitation WHERE expires_at <= now()").update();
	}

	private static Invitation mapInvitation(ResultSet rs, int rowNum) throws SQLException {
		return new Invitation(rs.getLong("id"), rs.getString("role"), rs.getString("note"),
				rs.getTimestamp("created_at").toInstant(), rs.getTimestamp("expires_at").toInstant());
	}
}
