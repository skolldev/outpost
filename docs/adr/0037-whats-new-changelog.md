# The "What's new" changelog

Every PR adds a pending entry under `.changelog/`, and a release step merges them into a changelog that Outpost serves on its "What's new" page. `ui/tools/changelog` implements it; the root `CLAUDE.md` covers how to write an entry.

## Decisions

- **Entries live at the repo root, not in `ui/`.** Server changes need release notes too, so `.changelog/` sits beside both.
- **The changelog ships in the bundle.** `pnpm changelog generate` writes `ui/public/CHANGELOG.md`, which Angular copies to the bundle root; the page fetches it from there, with no API endpoint. The page drops the `# Changelog` title, because it has its own, and spells out each section's ISO date.
- **Entry files get random three-word names** (`brave-otters-dance`), so two branches never collide on a file name.
- **Pending entries are ordered by when they were committed**, oldest first; entries not committed yet go last, by name. The order comes from git, not from the file names.
- **Sections are Outpost Versions, headed `## X.Y.Z — YYYY-MM-DD`** (ADR-0042). `generate` works the version out from `version` in `server/build.gradle` and the pending entries: an `added`, `changed`, `deprecated` or `removed` entry bumps the minor, otherwise the patch. `--version` overrides it, but never with an older version, nor with the current one once it is published or has a section of its own: a version number is used once. The tool doesn't write `build.gradle`; the release PR does.
- **An unpublished version is folded into the next one.** If the newest section is the version in `build.gradle` and no `vX.Y.Z` tag for it exists on `origin`, its release build never published. `generate` merges that section into the new one, so no version number appears in the changelog without an image. The tag is looked up with `git ls-remote`, because a checkout may not have fetched tags; if `origin` can't be reached, `generate` fails rather than guess.
- **`generate` adds to the section for its version**, creating it newest-first if needed, and preserves hand-written content already in the file. Unknown hand-written headings sort before the known categories, so new categories go after them. Output is formatted with the repo's Prettier config, so `prettier:check` stays green. When only `--empty` entries are pending they are consumed without touching the changelog.
- **`check` fails a PR that adds no entry or an invalid one.** A release branch, which runs `generate`, adds none, so consuming entries or updating the changelog also passes.
- **"What's new" is tracked per browser.** The latest Outpost Version seen is kept in `localStorage` and compared numerically. A first visit, or an unreadable value, is seeded with the current latest version, so a new user isn't told about the whole history. A date left by the dated scheme counts as older than every version.
- **Errors meant for the person running the CLI** are `CliError`s: printed without a stack trace, exit code 1.
