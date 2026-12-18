# Outpost documentation handoff

Updated 18 December 2026 for [PR #592](https://github.com/skolldev/outpost/pull/592).
Check its merge state and the current branch before editing. If it has merged, start from current
`main`. Otherwise the Concepts work is on `codex/docs-concepts-navigation`.

## Start here

The docs live in [site/src/content/docs/docs](site/src/content/docs/docs). The top-level
`docs/` directory holds engineering notes and decisions. Read [site/README.md](site/README.md),
[site/CLAUDE.md](site/CLAUDE.md) and [ADR 0059](docs/adr/0059-the-documentation-describes-the-latest-outpost-version.md)
before changing the public site.

The work started with a comparison to [PostHog Docs](https://posthog.com/docs). The goal is to
help a self-hosting team get its first event into Outpost, investigate a real problem, and
understand the limits of what it sees. Keep the existing Starlight layout and Outpost styling.

| Change | Where to look |
| --- | --- |
| [#589](https://github.com/skolldev/outpost/pull/589) merged the homepage, installation configurator, integration selector and SDK examples. | [HomeLinks.astro](site/src/docs/HomeLinks.astro), [Installer.astro](site/src/docs/Installer.astro), [quick starts](site/src/content/docs/docs/quick-starts) |
| [#591](https://github.com/skolldev/outpost/pull/591) merged six feature overviews, practical guides, sidebar groups and contextual next steps. | [Features](site/src/content/docs/docs/features), [Guides](site/src/content/docs/docs/guides), [sidebar](site/astro.config.mjs) |
| [#592](https://github.com/skolldev/outpost/pull/592) moves the introduction to Getting started and organizes ten Concepts articles. | [Concepts](site/src/content/docs/docs/learn), [docs homepage](site/src/content/docs/docs/index.mdx) |

Features explain what a screen shows. Concepts explain the behavior behind it. Guides walk
through a task. Reference owns exact settings, payloads and limits. Keep each fact in one place
and link to it from the other sections.

## Suggested next task — search and discovery

First measure the current search experience on a production build. These are proposed checks,
not confirmed search failures.

| Search term | A useful destination |
| --- | --- |
| `missing errors` | [Troubleshoot missing telemetry](site/src/content/docs/docs/guides/using/troubleshoot-missing-telemetry.md) |
| `source maps` | [Upload](site/src/content/docs/docs/guides/using/upload-source-maps.mdx) and [troubleshoot](site/src/content/docs/docs/guides/using/troubleshoot-source-maps.md) source maps |
| `why did my issue reopen` | [Issue lifecycle](site/src/content/docs/docs/learn/issue-lifecycle.md) |
| `slow SQL` | [Find a slow database query](site/src/content/docs/docs/guides/using/find-a-slow-database-query.md) |
| `disk space` | [Estimate storage requirements](site/src/content/docs/docs/guides/running/estimate-storage.md) |

Record the first few results and try a query with no matches. Improve titles, descriptions
or opening paragraphs where the reader's wording is missing. Consider suggested searches or
troubleshooting links if the empty state still leaves readers stuck. Recheck the same queries,
keyboard navigation, Escape and focus return, and the mobile search dialog. Keep the change
small enough to review separately.

Other candidates, in no fixed order:

- Add a page feedback link that opens a prefilled GitHub issue for the reader to review.
  Include the page URL and a prompt to redact secrets. Leave submission to the reader.
- Verify more integrations, such as .NET, Django, FastAPI, Laravel, Rails or SvelteKit.
  Run each example against an isolated Outpost instance and confirm the stored issue and
  environment. A successful HTTP response only confirms queueing.
- Explore an SDK configuration helper, webhook payload explorer or storage estimator.
  Reuse verified examples and the existing [storage guide](site/src/content/docs/docs/guides/running/estimate-storage.md).
  These ideas have not been approved as a single implementation batch.

## Known limits and separate work

- [Go exception handling #590](https://github.com/skolldev/outpost/issues/590) is being handled
  separately. Outpost 0.5 stored a bare-array Go exception as an unlabeled error. The verified
  [Go example](site/src/content/docs/docs/quick-starts/go.md) uses `CaptureMessage`. Recheck
  `CaptureException`, grouping and stack frames against a released fix before removing the caveat.
- Next.js covers browser errors in the App Router. The Kubernetes configurator assumes external
  PostgreSQL. Its generated variants were checked structurally, without a live cluster deployment.
- The investigation guides were checked against the UI and server source. A live two-service
  trace and a full incident replay remain useful follow-up checks. Use disposable test data.
  The demo seeder clears existing projects and telemetry.

## Verify a docs change

From the repository root, with the site dependencies installed:

```bash
cd site
pnpm test
pnpm check:docs
pnpm build
pnpm preview
```

Open `/docs/` on the preview URL. Use `pnpm dev` for upcoming content while editing. Use
the built preview for search, Markdown downloads and clipboard behavior. Check desktop and
mobile in both themes. The Concepts PR passed 48 tests and both docs builds with 59 pages.
Those counts are a snapshot.

- Keep every published path and anchor. Concepts still use `/docs/learn/`. Add redirects for
  moved pages and an HTML anchor for renamed headings. Run `pnpm check:docs --update` for new
  URLs and inspect the additions to [docs-urls.txt](site/docs-urls.txt).
- Add new quick starts to the explicit sidebar and integration selector. Other sections use
  directory ordering. Each article belongs in the Markdown index once. End articles with
  `## Next` and a list of relevant links. Check the generated `dist/llms.txt` and page Markdown.
- Use `since` and `until` blocks for unreleased behavior. The site deploys independently of
  server releases. Verify both published and upcoming views before shipping.
