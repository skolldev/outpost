# API Tokens may expire and record their last use

ADR-0017 rejected requiring an expiry on [[API Token]]s for v1. Its reasons were that renewing would become a recurring chore, and that the owner cascade already covered people who leave. The [[Agent API]] (ADR-0039) changes the threat model. An agent with a shell can read any credential its user can, so hiding a token is not something we can claim in a security review. What we can claim is a limit on what a leaked token can do, and for how long. So every API Token now gets an optional expiry and a last-used timestamp. This applies on all three bearer surfaces: `/api/0/**`, `/mcp` and `/api/agent/**`.

## Decisions

- **Expiry is optional and chosen from presets**: 7, 30, 90 or 365 days, or Never. The preselected value depends on the kind of token. A [[Personal Token]] defaults to 90 days, and an [[Installation Token]] defaults to Never, because an Installation Token is usually CI and a silent expiry there is the incident ADR-0017 warned about. Only the default depends on the kind. Expiry is not derived from the kind or the [[Scope]], and anyone may choose any preset, including Never.
- **Expiry is an exact moment**: the creation time plus N×24 hours. It is not rounded to the end of a day.
- **Expiry is fixed at creation.** There is no extend or renew. To keep using a token past its expiry, create a new one and swap it in. If tokens could be extended, a leaked token could live forever.
- **An expired token is treated exactly like an unknown one.** It gets the same 401 on every surface, including `/mcp`'s plain 401, with no `invalid_token` challenge. It stays in the token list, marked Expired, until someone revokes it. Nothing purges it automatically, so the owner can see why their agent stopped working.
- **Tokens that existed before this change never expire.** Upgrading Outpost breaks no CI job or agent.
- **Last use is a timestamp only, accurate to within five minutes.** Authenticating writes only when the stored value is older than that, so each token causes at most one write every five minutes, however often the filter runs (it also runs on async redispatch, ADR-0020). We record no IP, user agent or surface. That would turn this into an audit log, which brings privacy and retention questions.
- **Warnings appear only in the UI.** The token list shows an "Expires in N days" badge within seven days of expiry, and the dialog that reveals a token states when it expires. There is no email, because SMTP is optional (ADR-0013), and no response header, because an agent client would show it to nobody.

## Considered options

- **A required expiry.** Rejected for the reasons ADR-0017 gave. Never stays available, so long-lived credentials are something the user chooses on purpose, not a mistake.
- **The same default for both kinds of token.** Rejected, because a 90-day default on CI tokens would turn every Installation into a quarterly outage.
- **Renewing a token in place.** Rejected. It needs an edit endpoint with its own permission rules, and it undoes the limit that expiry exists to provide.
- **An Installation-wide cap on token lifetime.** Deferred, not rejected. It needs expiry to exist first, and it raises its own questions: what happens to existing tokens, and what a [[Member]] sees.

## Consequences

- **This supersedes ADR-0017's "requiring an expiry" option.** It also closes the "tracked separately" consequence in ADR-0039.
- **Authenticating is no longer read-only.** The throttle keeps the cost down, but a token now writes to `api_token` from the request path, at most once every five minutes.
