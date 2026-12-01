# Coding standards

Judgement calls for review. Mechanical rules live in the linters
(`pnpm lint`, `./gradlew check`), and the per-area idioms in
`server/CLAUDE.md`, `docs/ui-idioms.md` and `docs/adr/`.

## Changelog entries

Each `.changelog/` summary is a release note read by Outpost users (developers and ops people reading issues, logs, traces and uptime) on the "What's new" page:

- Say what they will notice in the app, using the names on screen (Issues, Last hour, uptime monitor).
- Write a full present-tense sentence whose subject is the thing that changed. "now" marks new behaviour, "no longer" marks a fix.
- Make it land on the first read: everyday words, one idea per sentence, a second sentence where a colon or trailing clause would go.
- Pin a general change to one concrete case ("such as from Issues to Logs").
- Claim only what you have seen the app do.
- Give every sentence a difference the user will notice; behaviour that stays the same gets no sentence.

## Server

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
