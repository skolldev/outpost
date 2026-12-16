# No code comments

Code comments are banned in `server/` and `ui/`. Comments rot quietly, restate what the code says, or excuse an implementation that should be fixed instead. That last kind is the costliest, because the next change copies the excused pattern. Knowledge that comments used to carry now goes to one of four places:

- **A name or a type**, when the "why" is local: an intent-revealing method or variable name, a sealed result type, an enum constant.
- **A test**, when the comment guarded an invariant ("must stay in this order", "must match X").
- **An ADR**, when it records a decision someone could reasonably reverse without knowing the reason (ADR-0019 to ADR-0030 hold the decisions extracted from the backend sweep; ADR-0033 to ADR-0038, plus bullets added to earlier ADRs, hold the UI's).
- **An issue**, when it excused a shortcut. The issue is the debt record; the comment is not.

## Enforcement in the backend: a ratchet, not a cliff

`./gradlew check` (and so `./gradlew build` in CI) runs `commentRatchet`. It counts comment lines per file across `server/src`, `server/buildSrc` and the Gradle scripts, and compares them with `server/config/comment-baseline.txt`:

- A file with **more** comment lines than its baseline entry fails the build. Files not in the baseline are allowed zero, so new files start clean.
- A file with **fewer** comment lines than its baseline also fails the build, until someone runs `./gradlew updateCommentBaseline` and commits the result. That task only ever lowers counts, so deleted comments can't come back.
- Raising a count means hand-editing the baseline, which is visible in review.

The `outpost.comment-ratchet` plugin in `server/buildSrc` also provides `commentReport` (list comments) and `stripComments` (delete every comment in the named files), which the `/delete-comment` skill uses.

## Enforcement in the UI

`pnpm lint` (the ESLint CLI over all of `ui/`, run in CI) includes `outpost/no-comments`, a local rule in `ui/tools/comments`. It reports every comment in TypeScript, JavaScript and Angular templates, inline templates included. The baseline is ESLint's own bulk-suppressions file, `ui/eslint-suppressions.json`, which records the allowed count per file:

- A file with **more** comments than its suppression count fails lint. Files without an entry are allowed none.
- A file with **fewer** comments fails too ("suppressions left that do not occur anymore") until someone runs `pnpm comments:baseline` (`eslint . --prune-suppressions`) and commits the result. Pruning only lowers counts.
- Raising a count means hand-editing the JSON, or running `--suppress-rule`, either of which is visible in review.

`pnpm comments report|count|strip` lists and deletes comments with the same notion of a comment, and the `/delete-comment` skill drives it. Tool directives (`eslint-disable…`, `@ts-expect-error`, `@ts-check`, `prettier-ignore`, `/// <reference>`) are code, not comments, and are allowed.

Two areas are out of scope:

- **`ui/libs/`** is spartan's vendored Helm code, written by the `spartan` CLI. Its comments are upstream's, and stripping them would be undone by the next `spartan` update. It is not linted at all.
- **CSS** (`src/styles.css`) is not linted by ESLint here. It was swept by hand and holds no comments; `pnpm comments count` still counts it.

`ng lint` reads the same config and applies the same suppressions, but it cannot fail on stale ones, so CI uses the ESLint CLI.

The same rule, without a baseline, is in `tui/eslint.config.js`, so `tui/` allows no comments at all.

## Considered options

- **Checkstyle with a "no comments" rule and a suppressions file.** Suppressions are per file, so a suppressed file could gain new comments freely. That isn't a ratchet.
- **ESLint's `no-warning-comments` / `no-inline-comments`.** Neither bans a comment on its own line, and neither has a baseline. Bulk suppressions give the UI the same two-way ratchet the backend has, without a custom baseline file.
- **Ban comments outright in one PR.** That means categorising 2,200 comments, including 644 lines in immutable Flyway migrations, before anything merges.

## Consequences

- **Applied Flyway migrations keep their comments forever.** Flyway checksums the whole file, comments included, so editing an applied migration fails `validate-on-migrate` on every existing installation. `stripComments` skips `db/migration/`, and those baseline entries are permanent. New migrations get no allowance.
- **Javadoc and TSDoc are gone too.** Public types are documented by their names, their tests, and `docs/`. Editor hover text is the cost.
- **The lexer is deliberately small.** It handles Java/Groovy strings, text blocks, SQL dollar-quoting and YAML block scalars, which covers everything in `server/` today. A new file type needs a case in `CommentScanner` before the ratchet counts it.
