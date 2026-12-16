# The TUI has its own token surface, and `issues:write` is a Scope

The [[Outpost TUI]] (ADR-0057) needs Issue lists, the live tail and Issue status changes, authenticated by something that can sit in a file on a developer's machine. No existing surface offers that: `/api/internal/**` takes only a [[Session]], and the [[Agent API]] is read-only and shaped for language models. So the TUI gets its own surface, `/api/tui/**`, reached with an [[API Token]], and a new [[Scope]], `issues:write`, that allows changing Issue status.

## Decisions

- **`/api/tui/**` holds only what the TUI shows**: the Outpost Version, [[Project]]s and [[Environment]]s, the Issue list, the Issue peek, the status change, recent [[Log Record]]s and the live tail. Its controllers reuse the statements behind `/api/internal/**` (ADR-0026), so they keep the same plan guards and filters.
- **It is private to the TUI, not a public API.** It only gains fields and endpoints until Outpost 1.0, so an older TUI keeps working against a newer server. No promise is made to anyone else.
- **It is a fourth bearer surface beside `/api/0/**`, `/mcp` and `/api/agent/**`** (ADR-0020). Tokens still cannot authenticate `/api/internal/**`.
- **Reading requires `telemetry:read`, and changing status requires `issues:write` too.** With only `telemetry:read` the TUI works and hides the status keys.
- **`issues:write` changes Issue status and nothing else.** The status endpoint does not accept `drops_new_events`, and answers 400 when it is sent. Leaving it out of the TUI alone would not hold, because anyone with the token can call the endpoint.
- **A [[Member]] may grant `issues:write`**, because a Member can already change Issue status in the web UI. As with the other Scopes, it does not decide whether a token is Personal or Installation (ADR-0017).
- **Existing tokens gain nothing.** `/mcp` and `/api/agent/**` stay read-only whatever Scopes a token carries.
- **Sign-in is a pasted [[Personal Token]].** On first run the TUI asks for the Installation's URL and opens the token page with both Scopes and the usual 90-day expiry chosen. It checks the token before saving it. An expired or revoked token leads back to the same step.
- **The URL and token are stored in a config file only its owner can read** (`0600`). `OUTPOST_URL` and `OUTPOST_TOKEN` override it.

## Considered options

- **Accepting tokens on `/api/internal/**`.** The least code. Rejected because it ends ADR-0020's rule that no credential works across surfaces, and leaves admin endpoints one missing check away from a token.
- **Extending the Agent API.** Rejected because its payloads are truncated for language models, it has no stream, and a write there would reach every agent.
- **Signing in with email and password.** No new Scope or surface. Rejected because the TUI would hold everything the account can do, Admin rights included, in a Session that nothing can revoke (ADR-0012).
- **Approving the TUI in the browser**, as `gh auth login` does. Deferred. It is smoother, but adds a sign-in flow to the server. It would mint the same token, so it can come later without changing anything here.
- **The operating system's keychain.** Rejected because it is often missing over SSH and in dev containers, and a program running as the same user can usually read it anyway.

## Consequences

- **A coding agent on the same machine can read the token and change Issue status with it.** As in ADR-0044, what protects the Installation is how little the token can do: both changes are reversible, and the token can be revoked.
- **Outpost does not record who changed an Issue's status**, in the web UI or here. A token makes that gap slightly wider.
- **`TokenController` gains a Scope that Members may grant**, and the token form gains an "Outpost TUI" preset.
