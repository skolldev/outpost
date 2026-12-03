# Coding standards

Judgement calls for review. Mechanical rules live in the linters
(`pnpm lint`, `./gradlew check`), and the per-area idioms in
`server/CLAUDE.md`, `docs/ui-idioms.md` and `docs/adr/`.

## Changelog entries

Each `.changelog/` summary is a release note on the "What's new" page. Outpost users (developers and ops people reading issues, logs, traces and uptime) scan it to decide whether a release affects them. An entry announces one change; how the feature works belongs in the docs.

A change no user will notice (refactor, dependency bump, tests, invisible performance work) gets `pnpm changelog add --empty`. So does a change only the operator notices, such as CI, image architectures or image tags: steps an operator must take belong in the upgrade guide (ADR-0042), not here.

**What to say**
- Announce the change, plus at most one thing the user must know or do about it. Everything else true about the feature stays out.
- Lead with anything that alters existing data, settings or projects on upgrade, or that needs the user to act (reconfigure, update an SDK). A new default look or behaviour, such as following the system's dark mode, is the change itself, not an upgrade impact.

**Shape**
- One short sentence that stands on its own: what is new and where to find it. A second only for the rule the user must know or the thing they must do; flag any other second sentence.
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

Wordy:
- ❌ After you upgrade, Outpost may open dark: it now has a dark theme and follows your system's light or dark setting. Choose Light, Dark or System from the theme button next to your email in the header.
- ✅ Outpost now has a dark mode, which you can switch on from the button next to your email.

Vague:
- ❌ Improved navigation between views.
- ✅ Links between views now keep your time range, such as from Issues to Logs.

Internal names:
- ❌ Fixed a bug in `IssueListComponent` where grouping failed for events with null fingerprints.
- ✅ Issues no longer splits identical errors into separate entries when they arrive without a fingerprint.

Not user-visible:
- ❌ Refactored uptime check scheduling.
- ✅ `pnpm changelog add --empty`

## Naming

- **Identifiers use the terms in `CONTEXT.md`.** A term listed there under _Avoid_ is a finding, such as `Release` for what `CONTEXT.md` calls an Outpost Version.

## Server

- **A type whose fields are all final is a `record`.** A `final class` whose constructor only assigns its fields is a record written out by hand. Keep a class for mutable state, for a type that has to extend another, or where a framework needs one. This covers `server/buildSrc` too.
- **DTOs are `record`s declared inside the controller that uses them.** Where a second production consumer appears (the MCP Surface's Tools read the same data as the UI), the records move to the service that owns the statements producing them, and both callers import from there. See `uptime/UptimeStatusService`. The alternative is a copy of the SQL or a Tool injecting a `@RestController`, and both are worse.
- **One clock per comparison.** A timestamp later compared with a JVM `Instant`, such as a Session cookie's issue time, is written from the JVM (`Instant.now()` as a parameter), not by SQL `now()`. Mixing the database clock with the JVM clock turns skew between them into wrong answers.
- **Replacing "the row for X" is one upsert.** Write `INSERT … ON CONFLICT (x) DO UPDATE`, not `DELETE` then `INSERT`: under READ COMMITTED two concurrent replacements both insert, and the second fails the unique constraint as a 500.

## UI

- **Styling uses semantic Tailwind tokens only** (`bg-card`, `text-muted-foreground`, `--level-*` for status colours), never raw colours. `pnpm lint` checks that each token exists and has a dark twin.

## Tests

- **An absence assertion needs a presence twin.** A test asserting something
  is not there (`queryBy… not.toBeInTheDocument()`, an empty list, a missing
  param) passes for a wrong locator too. Pair it with a test where the same
  locator finds the thing, in the same `describe`.
- **A row found by day stands two days clear of `now`.** A test that filters
  or buckets by calendar day dates that row at least two days from every
  `now`-relative row; rows seconds apart straddle UTC midnight.
