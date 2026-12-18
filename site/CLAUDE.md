# Outpost documentation

Rules for the pages in `src/content/docs/docs/`, served at getoutpost.dev/docs.
The reasons are in ADR-0059. Setup and commands are in `README.md`.

## Readers

People who install and run Outpost, and developers who send telemetry to it and
triage Issues. Most of them know Sentry. Contributor material stays in the repo.

## Sections

| Section                                     | Owns                                                      | Links to         |
| ------------------------------------------- | --------------------------------------------------------- | ---------------- |
| Quick starts (`quick-starts/`)              | the shortest path to one working setup                    | Learn, Reference |
| Learn (`learn/`)                            | what a concept is and why it exists                       | Reference, Guides |
| Guides (`guides/running/`, `guides/using/`) | the steps of one task                                     | Learn, Reference |
| Reference (`reference/`)                    | what each setting, Tool, Scope, endpoint and payload does | Learn            |

- **One home per fact.** Other pages link to it, with at most a one-line gloss.
  The Limits page is an overview, so it may repeat a value that it links to.
- **No concept before its home.** Learn is read in order, so a page uses only
  concepts that earlier pages taught.
- **Quick starts and guides teach nothing.** They give steps and link to the rest.
- **A guide is one task**, titled the way someone would search for it.
- **Reference is written by hand**, one heading per setting, Tool or Scope. That
  heading is only the name, as inline code: `pnpm check:docs` compares those
  headings with the server and fails when either side has one the other lacks.
- Order pages within a section with `sidebar.order`.

## Writing

- Use the terms in `CONTEXT.md` consistently. In prose, lowercase common nouns
  such as project, event, issue and API token. Preserve product names, acronyms
  and the exact casing of UI labels.
- Link to the next task where readers need it, including from Learn and
  Reference to a guide or quick start. Avoid linking every term in a sentence.
- Short sentences in the present tense, one idea each. State limits plainly. Do
  not sell; the landing page does that.
- Claim only what the code or a manual check shows. Run SDK, OpenTelemetry and
  MCP examples by hand before writing or changing them.
- Show full examples only for SDKs that have been verified.
- `/api/internal/**` stays out. Say that the Agent API is not a stable API for
  scripts (ADR-0039).
- Name the screen and button in bold, such as **Settings → API tokens**. Add a
  screenshot only where words cannot do the job, taken with `pnpm capture` in
  light and dark.

## Unreleased changes

The docs describe the latest Outpost Version, but the site deploys on every
merge. Write what the next version adds in a `since` block, and keep what it
replaces in an `until` block:

```md
:::until{version="next"}
Outpost keeps telemetry until you delete it.
:::

:::since{version="next"}
Outpost deletes telemetry after 90 days.
:::
```

Readers see the first until the release and the second after it, labelled with
the version. A page that is new as a whole has `since: next` in its frontmatter.

After a release, CI opens a PR in which `next` becomes the version, `until` blocks
are gone and the examples pin the new image. Merge it before the next release, or
its blocks get that version instead.
Remove a `since` label once nobody is likely to run an older version.

## URLs

A published URL works for good. A page that moves gets a line in
`public/_redirects`. A heading that is renamed gets `<a id="old-name"></a>` above
it, because a server never sees the anchor. `pnpm check:docs` enforces both.
