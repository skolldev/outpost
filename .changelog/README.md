# Pending changelog entries

Each Markdown file in this folder is one user-facing change that hasn't been released yet. Run the
commands below from `ui/`.

- **Add an entry:** `pnpm changelog`. It asks what kind of change it is and for a one-line summary.
  Non-interactive: `pnpm changelog add --type fixed -m "Failed uptime checks now show why they failed."`
- **No entry needed?** `pnpm changelog add --empty`. CI requires every PR to add a file here
  (Dependabot PRs are exempt).
- **Release:** before building a new image, `pnpm changelog generate` merges all entries into
  `ui/public/CHANGELOG.md` under today's date and deletes them. The app shows that file on its
  "What's new" page. A release PR needs no entry of its own.

Write the summary for Outpost users (developers and ops people reading issues, logs, traces and uptime),
not for Outpost contributors: describe what they will notice, not how it was built. Entries can be
edited by hand before release:

```md
---
type: fixed
---

Failed uptime checks now show why they failed.
```

`type` is one of `added`, `changed`, `deprecated`, `removed`, `fixed`, `security`.
