# UI routes and access

The server is the access boundary (ADR-0020). These are the decisions about how the UI routes people and what it shows them.

## Decisions

- **Route guards are UX, not security.** `adminGuard` keeps Members off screens they can't use; every endpoint behind those screens checks the role itself. A guard bug shows a Member a page of 403s, not data.
- **Settings is guarded per tab, not as a whole.** Every Settings tab is Admin-only except API tokens, which Members use to mint a Personal Token for their own agent (ADR-0017). The guard therefore sits on each child route, and the Settings shell only hides the tabs a Member can't open. The shell's nav shows Settings to Members for the same reason: it is their only way to API tokens. `authGuard` on the parent has already resolved the Session before the `redirectTo` runs.
- **`/account` is neither Admin-guarded nor under Settings.** It is the user's own account, not an Installation setting.
- **Changing a password sends no identity.** The server takes the account from the Session's principal, never from the request body, so the form has no email field. A 401 is the only outcome reported as a wrong current password; any other failure is reported as a failure, not as a bad password. Changing a password leaves the Session alone (ADR-0012), so the user stays signed in. The "confirm password" check exists only in the client, to catch a typo before submit.
- **An expired session redirects to `/login` mid-use**, from an HTTP interceptor, with a `returnUrl`, rather than leaving each page to handle 401s. Requests under `/auth/` are exempt, so a failed sign-in or a wrong current password stays on its own page.
- **Deleting an Outpost User passes the server's 409 message through.** Self-deletion and removing the last Admin are refused with a reason that is the whole message; the toast shows it verbatim instead of a generic failure.
- **Only a 401 means signed out.** When the Session check (`/auth/me`) fails any other way, such as a 502 while the server restarts, the Session stays unresolved and both guards show the `unavailable` page instead of `/login`, which would ask someone with a valid Session to sign in again. The redirect skips the location change, so the address bar keeps the requested page: a reload and "Try again" both check the Session again and end up there. The sign-in form draws the same line: only a 401 is reported as a wrong email or password.
- **Outpost is served at the host root**, sharing one origin with its API (`/api/internal`). Serving it under a URL sub-path is not supported yet (#235). The API Token dialog therefore takes the MCP URL from the creation response rather than `location.origin`, which can't see a reverse-proxy prefix.
