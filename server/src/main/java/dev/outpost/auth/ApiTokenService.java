package dev.outpost.auth;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

@Service
public class ApiTokenService {

	public static final String SCOPE_ARTIFACTS_WRITE = "artifacts:write";

	public static final String SCOPE_TELEMETRY_READ = "telemetry:read";

	public static final String SCOPE_ISSUES_WRITE = "issues:write";

	public record ApiToken(long id, String name, List<String> scopes, Instant createdAt, @Nullable Long ownerUserId,
			@Nullable String ownerEmail, @Nullable Instant expiresAt, @Nullable Instant lastUsedAt) {
	}

	public record CreatedToken(ApiToken token, String secret) {
	}

	private static final String SELECT = """
			SELECT t.id, t.name, t.scopes, t.created_at, t.owner_user_id, u.email AS owner_email, t.expires_at,
			       t.last_used_at
			FROM api_token t LEFT JOIN app_user u ON u.id = t.owner_user_id
			""";

	private final JdbcClient jdbc;
	private final SecureRandom random = new SecureRandom();

	public ApiTokenService(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	public CreatedToken create(String name, List<String> scopes, @Nullable Long ownerUserId,
			@Nullable Integer expiresInDays) {
		byte[] bytes = new byte[24];
		random.nextBytes(bytes);
		String secret = "outpost_" + HexFormat.of().formatHex(bytes);
		long id = jdbc.sql("""
				INSERT INTO api_token (name, token_hash, scopes, owner_user_id, expires_at)
				VALUES (?, ?, string_to_array(?, ','), ?, now() + make_interval(hours => 24 * ?))
				RETURNING id
				""")
			.param(name)
			.param(hash(secret))
			.param(String.join(",", scopes))
			.param(ownerUserId)
			.param(expiresInDays)
			.query(Long.class)
			.single();
		return new CreatedToken(find(id).orElseThrow(), secret);
	}

	public List<ApiToken> list() {
		return jdbc.sql(SELECT + "ORDER BY t.id").query(ApiTokenService::mapToken).list();
	}

	public List<ApiToken> listOwnedBy(long ownerUserId) {
		return jdbc.sql(SELECT + "WHERE t.owner_user_id = ? ORDER BY t.id")
			.param(ownerUserId)
			.query(ApiTokenService::mapToken)
			.list();
	}

	public Optional<ApiToken> find(long id) {
		return jdbc.sql(SELECT + "WHERE t.id = ?").param(id).query(ApiTokenService::mapToken).optional();
	}

	public boolean delete(long id) {
		return jdbc.sql("DELETE FROM api_token WHERE id = ?").param(id).update() > 0;
	}

	public boolean deleteOwnedBy(long id, long ownerUserId) {
		return jdbc.sql("DELETE FROM api_token WHERE id = ? AND owner_user_id = ?")
			.param(id)
			.param(ownerUserId)
			.update() > 0;
	}

	public Optional<ApiToken> authenticate(String bearerToken) {
		String tokenHash = hash(bearerToken);
		return jdbc.sql("""
				WITH recorded_use AS (
				    UPDATE api_token SET last_used_at = now()
				    WHERE token_hash = ? AND (expires_at IS NULL OR expires_at > now())
				      AND (last_used_at IS NULL OR last_used_at < now() - interval '5 minutes')
				)
				""" + SELECT + "WHERE t.token_hash = ? AND (t.expires_at IS NULL OR t.expires_at > now())")
			.param(tokenHash)
			.param(tokenHash)
			.query(ApiTokenService::mapToken)
			.optional();
	}

	public boolean expired(String bearerToken) {
		return expiredTokenId(bearerToken).isPresent();
	}

	public Optional<Long> expiredTokenId(String bearerToken) {
		return jdbc.sql("SELECT id FROM api_token WHERE token_hash = ? AND expires_at <= now()")
			.param(hash(bearerToken))
			.query(Long.class)
			.optional();
	}

	private static ApiToken mapToken(java.sql.ResultSet rs, int rowNum) throws java.sql.SQLException {
		long ownerUserId = rs.getLong("owner_user_id");
		Long owner = rs.wasNull() ? null : ownerUserId;
		return new ApiToken(rs.getLong("id"), rs.getString("name"),
				List.of((String[]) rs.getArray("scopes").getArray()), rs.getTimestamp("created_at").toInstant(), owner,
				rs.getString("owner_email"), instantOrNull(rs.getTimestamp("expires_at")),
				instantOrNull(rs.getTimestamp("last_used_at")));
	}

	private static @Nullable Instant instantOrNull(java.sql.@Nullable Timestamp timestamp) {
		return timestamp == null ? null : timestamp.toInstant();
	}

	private static String hash(String token) {
		try {
			MessageDigest digest = MessageDigest.getInstance("SHA-256");
			return HexFormat.of().formatHex(digest.digest(token.getBytes(StandardCharsets.UTF_8)));
		}
		catch (NoSuchAlgorithmException e) {
			throw new IllegalStateException(e);
		}
	}
}
