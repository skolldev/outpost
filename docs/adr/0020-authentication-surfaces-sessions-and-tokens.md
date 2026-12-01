# Authentication surfaces, sessions and tokens

Outpost has three authenticated surfaces: ingest, the UI's internal API, and the bearer-token surfaces `/api/0/**`, `/mcp` and `/api/agent/**` (ADR-0039). Each surface has exactly one credential type, and no credential works across surfaces.

## Decisions

- **The security chain splits by surface.** Ingest is open at the filter level and authenticates itself by DSN key. `/api/internal/**` requires the session cookie. `/api/0/**`, `/mcp` and `/api/agent/**` require a bearer token with the matching Scope. Admin endpoints use `@PreAuthorize`. CSRF is covered by `SameSite=Lax` on the session cookie plus a JSON-only API.
- **The token filter is scoped to its three surfaces**, so a token can't authenticate `/api/internal/**`. `/api/agent/**` takes the same `telemetry:read` Scope as `/mcp`. A surface is matched as "this path or a path below it", not as a bare prefix: `startsWith("/mcp")` would also match `/mcp-anything`, which the SPA fallback serves.
- **The token filter re-authenticates on async dispatch**, which `OncePerRequestFilter` skips by default. `/mcp`'s streamable transport goes async after committing headers, and an empty security context on re-dispatch shows up as a torn stream rather than a clean 401.
- **A missing Scope gets 403, except on `/mcp`.** There it gets a 401 with an RFC 6750 `insufficient_scope` challenge, so an MCP client re-prompts for a token instead of treating the failure as permanent.
- **Ingest CORS is open**, because browser SDKs post envelopes cross-origin.
- **Sessions are stateless signed cookies.** The cookie value is `base64url(email).base64url(role).expiry.base64url(hmacSha256)`. The signing secret is generated on first boot and stored in the `setting` table, so sessions survive restarts. A single `INSERT … ON CONFLICT … RETURNING` both stores the secret on first boot and reads it on later boots.
- **API tokens are opaque, shown once, and SHA-256 hashed at rest.** Fast hashing is fine because tokens are 192-bit random, unlike passwords. `telemetry:read` is named for the capability, not for MCP, so a future public read API can reuse the scope. When reading the owner column, `owner_user_id` must be read before `wasNull()` is checked, because `wasNull()` reflects the most recent read.
- **Ownership is never confirmed to non-owners.** Revoking or deleting someone else's token answers exactly like a token that doesn't exist (404, `false`), so ids can't be probed.
- **Passwords are argon2id with a minimum length of 8.** 8 is NIST SP 800-63B's floor, not its recommended 15, because Installations are small, operator-network accounts. Length is counted in code points, so emoji aren't double-counted. Raising the minimum doesn't invalidate existing hashes, because it's only checked when a password is set.
- **The password check and write happen in one locked transaction**, so two concurrent changes can't both verify against the same hash. Self-service password change lives on `AuthController`, not on the admin-gated `UserController`, and requires the current password (ADR-0013).
- **Last-admin protection is one `FOR UPDATE`-locked statement**, so two Admins deleting each other concurrently can't both pass the check and leave the Installation with none. Deleting yourself is refused, because the Session outlives the account (ADR-0012).
- **A Session whose account is gone owns nothing.** Token endpoints resolve the account behind the Session and treat a missing one as owning no tokens. Without this, a deleted user's request would mint an Installation Token.
- **Validation messages for the settings page are written as sentences**, because the UI shows them verbatim.
- **Actuator runs on its own port (9090).** `SecurityConfig` ends in `permitAll`, so `/actuator/**` on 8080 would be world-readable. Liveness and readiness are pinned back to the main port via `additional-path`. The port is 9090, not the conventional 8081, because docker-compose binds 8081 to the demo backend.
- **The first admin is seeded from `OUTPOST_ADMIN_EMAIL` / `OUTPOST_ADMIN_PASSWORD`**, and only when the user table is empty.
