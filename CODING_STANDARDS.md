# Coding standards

Judgement calls for review. Mechanical rules live in the linters
(`ui/eslint.config.js`, `./gradlew check`), and the per-area idioms in
`server/CLAUDE.md`, `ui/CLAUDE.md` and `docs/adr/`.

## Changelog entries

Each `.changelog/` summary is a release note on the "What's new" page. Outpost users (developers and ops people reading issues, logs, traces and uptime) scan it to decide whether a release affects them. An entry announces one change; how the feature works belongs in the docs.

A change no user will notice (refactor, dependency bump, tests, invisible performance work) gets `pnpm changelog add --empty`.

**What to say**
- Announce the change, plus at most one thing the user must know or do about it. Everything else true about the feature stays out.
- Lead with anything that alters existing data, settings or projects on upgrade, or that needs the user to act (reconfigure, update an SDK).

**Shape**
- One sentence that stands on its own; a second only for the rule the user must know or the thing they must do.
- Present tense, with the thing that changed as the subject: "now" for new behaviour, "no longer" for behaviour that stopped.

**Wording**
- Names as they appear on screen (Issues, Last hour, uptime monitor, Settings → Users) in place of code, file, library or ticket names.
- Everyday words that name the actual difference. Pin a general change to one concrete case ("such as from Issues to Logs").

**Accuracy**
- Claim only what the diff, tests or a manual check show. When unsure how it looks on screen, describe less.
- Every sentence carries a difference the user will notice.

**Examples**

Upgrade impact buried:
- ❌ Project names must now be unique. Names that differ only in letter case, such as Frontend and frontend, count as the same name. When you upgrade, Outpost adds the slug to any project name that clashes with an older project's name, such as Frontend (admin-web).
- ✅ When you upgrade, Outpost renames any project whose name clashes with an older one by adding its slug, such as Frontend (admin-web). Project names must now be unique, ignoring letter case.

Explains the feature instead of announcing it:
- ❌ Admins can now reset another user's password from Settings → Users. Reset password shows a link that works once, for 24 hours. Whoever opens it chooses a new password and is signed in. Anyone still signed in to that account sees a banner naming the admin who reset it.
- ✅ Admins can now reset another user's password from Settings → Users, which creates a single-use link that expires after 24 hours.

Vague:
- ❌ Improved navigation between views.
- ✅ Links between views now keep your time range, such as from Issues to Logs.

Internal names:
- ❌ Fixed a bug in `IssueListComponent` where grouping failed for events with null fingerprints.
- ✅ Issues no longer splits identical errors into separate entries when they arrive without a fingerprint.

Not user-visible:
- ❌ Refactored uptime check scheduling.
- ✅ `pnpm changelog add --empty`

## Server

- **DTOs are `record`s declared inside the controller that uses them.** Where a second production consumer appears (the MCP Surface's Tools read the same data as the UI), the records move to the service that owns the statements producing them, and both callers import from there. See `uptime/UptimeStatusService`. The alternative is a copy of the SQL or a Tool injecting a `@RestController`, and both are worse.

## UI

- **Styling uses semantic Tailwind tokens only** (`bg-card`, `text-muted-foreground`, `--level-*` for status colours), never raw colours. A new token is added to **both** `:root` and `:root.dark` in `ui/src/styles.css`.

## Tests

- **An absence assertion needs a presence twin.** A test asserting something
  is not there (`queryBy… not.toBeInTheDocument()`, an empty list, a missing
  param) passes for a wrong locator too. Pair it with a test where the same
  locator finds the thing, in the same `describe`.
