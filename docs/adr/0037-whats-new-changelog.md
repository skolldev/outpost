# The "What's new" changelog

Every PR adds a pending entry under `.changelog/`, and a release step merges them into a changelog that Outpost serves on its "What's new" page. `ui/tools/changelog` implements it; the root `CLAUDE.md` covers how to write an entry.

## Decisions

- **Entries live at the repo root, not in `ui/`.** Server changes need release notes too, so `.changelog/` sits beside both.
- **The changelog ships in the bundle.** `pnpm changelog generate` writes `ui/public/CHANGELOG.md`, which Angular copies to the bundle root; the page fetches it from there, with no API endpoint. The page drops the `# Changelog` title, because it has its own, and spells out ISO release dates.
- **Entry files get random three-word names** (`brave-otters-dance`), so two branches never collide on a file name.
- **Pending entries are ordered by when they were committed**, oldest first; entries not committed yet go last, by name. The order comes from git, not from the file names.
- **`generate` adds to the dated section**, creating it newest-first if needed, and preserves hand-written content already in the file. Unknown hand-written headings sort before the known categories, so new categories go after them. Output is formatted with the repo's Prettier config, so `prettier:check` stays green. When only `--empty` entries are pending they are consumed without touching the changelog.
- **`check` fails a PR that adds no entry or an invalid one.** A release branch, which runs `generate`, adds none, so consuming entries or updating the changelog also passes.
- **"What's new" is tracked per browser.** The latest release seen is kept in `localStorage`. A first visit is seeded with the current latest release, so a new user isn't told about the whole history.
- **Errors meant for the person running the CLI** are `CliError`s: printed without a stack trace, exit code 1.
