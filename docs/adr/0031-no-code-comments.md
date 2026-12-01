# No code comments in the backend

Code comments are banned in `server/`. Comments rot quietly, restate what the code says, or excuse an implementation that should be fixed instead. That last kind is the costliest, because the next change copies the excused pattern. Knowledge that comments used to carry now goes to one of four places:

- **A name or a type**, when the "why" is local: an intent-revealing method or variable name, a sealed result type, an enum constant.
- **A test**, when the comment guarded an invariant ("must stay in this order", "must match X").
- **An ADR**, when it records a decision someone could reasonably reverse without knowing the reason (ADR-0019 to ADR-0030 hold the decisions extracted from the first sweep).
- **An issue**, when it excused a shortcut. The issue is the debt record; the comment is not.

## Enforcement: a ratchet, not a cliff

`./gradlew check` (and so `./gradlew build` in CI) runs `commentRatchet`. It counts comment lines per file across `server/src`, `server/buildSrc` and the Gradle scripts, and compares them with `server/config/comment-baseline.txt`:

- A file with **more** comment lines than its baseline entry fails the build. Files not in the baseline are allowed zero, so new files start clean.
- A file with **fewer** comment lines than its baseline also fails the build, until someone runs `./gradlew updateCommentBaseline` and commits the result. That task only ever lowers counts, so deleted comments can't come back.
- Raising a count means hand-editing the baseline, which is visible in review.

The `outpost.comment-ratchet` plugin in `server/buildSrc` also provides `commentReport` (list comments) and `stripComments` (delete every comment in the named files), which the `/delete-comment` skill uses.

## Considered options

- **Checkstyle with a "no comments" rule and a suppressions file.** Suppressions are per file, so a suppressed file could gain new comments freely. That isn't a ratchet.
- **Ban comments outright in one PR.** That means categorising 2,200 comments, including 644 lines in immutable Flyway migrations, before anything merges.

## Consequences

- **Applied Flyway migrations keep their comments forever.** Flyway checksums the whole file, comments included, so editing an applied migration fails `validate-on-migrate` on every existing installation. `stripComments` skips `db/migration/`, and those baseline entries are permanent. New migrations get no allowance.
- **Javadoc is gone too.** Public types are documented by their names, their tests, and `docs/`.
- **The lexer is deliberately small.** It handles Java/Groovy strings, text blocks, SQL dollar-quoting and YAML block scalars, which covers everything in `server/` today. A new file type needs a case in `CommentScanner` before the ratchet counts it.
