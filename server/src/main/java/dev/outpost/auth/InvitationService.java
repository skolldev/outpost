package dev.outpost.auth;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class InvitationService {

	private static final Logger log = LoggerFactory.getLogger(InvitationService.class);

	public static final Duration LIFETIME = Duration.ofDays(7);

	public record Invitation(long id, String role, @Nullable String note, Instant createdAt, Instant expiresAt) {
	}

	public record CreatedInvitation(Invitation invitation, String secret) {
	}

	public record RedeemedInvitation(long invitationId, UserService.User user) {
	}

	private record InvitedRole(long invitationId, String role) {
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
	public Optional<RedeemedInvitation> redeem(String secret, String email, String password) {
		Optional<InvitedRole> invited = jdbc
			.sql("DELETE FROM invitation WHERE secret_hash = ? AND expires_at > now() RETURNING id, role")
			.param(OneTimeSecret.hash(secret))
			.query((rs, i) -> new InvitedRole(rs.getLong("id"), rs.getString("role")))
			.optional();
		return invited
			.map(as -> new RedeemedInvitation(as.invitationId(), users.create(email, password, as.role())));
	}

	private void deleteExpired() {
		int expired = jdbc.sql("DELETE FROM invitation WHERE expires_at <= now()").update();
		if (expired > 0) {
			log.info("{} expired invitations removed", expired);
		}
	}

	private static Invitation mapInvitation(ResultSet rs, int rowNum) throws SQLException {
		return new Invitation(rs.getLong("id"), rs.getString("role"), rs.getString("note"),
				rs.getTimestamp("created_at").toInstant(), rs.getTimestamp("expires_at").toInstant());
	}
}
