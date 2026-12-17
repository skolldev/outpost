# The documentation describes the latest Outpost Version

Outpost's documentation is at getoutpost.dev/docs, built with Starlight inside `site/`. It is written for the people who run an [[Installation]] and the developers who send [[Telemetry]] to it. `site/CLAUDE.md` has the writing rules.

## Decisions

- **There is one set of docs, for the latest [[Outpost Version]].** Only that version receives fixes, and any version upgrades directly to it (ADR-0042), so older docs would mostly help people who should upgrade. A newer feature says which version added it.
- **Docs for a change ship in the pull request that makes it.** The site deploys on every merge to `main`, long before the change is released, so unreleased text sits in a block marked `next` that the live site leaves out. Text being replaced sits in a block that is shown until then.
- **A block is published after the release, not by it.** The release pull request merges before its image exists. If it published the docs, they would describe a version nobody can install yet, and go on doing so if the release build failed. CI's `release-docs` job opens a pull request once the release is out. Its branch starts at the release commit, so a block added to `main` since then stays marked `next`.
- **Hidden blocks are removed while the page is rendered**, not hidden with CSS, so they are absent from the table of contents and from search.
- **CI checks the docs as they are and as they will be after the release.** A visible link can point at a page or heading that only one of the two has.
- **Reference pages are written by hand.** The descriptions of [[Tool]]s are written for models and capped in size (ADR-0056), so they read badly as documentation. CI compares the headings with the settings, Tools and [[Scope]]s in the code, so none is forgotten. It compares the docs as they will be after the release, because the code on `main` is already there. What a page says about each one is left to review.
- **A URL that was ever published keeps working.** `docs-urls.txt` lists them all and only grows. A list that was regenerated each time would drop a moved page, and with it the reason to keep the redirect.

## Considered options

- **A separate project at docs.getoutpost.dev.** Rejected because it needs a second deployment and a second copy of the design tokens.
- **Docs per version, with a switcher.** Rejected for the reason above.
- **Holding docs pull requests until release day.** Rejected because they are forgotten or go stale.
- **Deploying the site only on a release.** Rejected because it also holds back corrections and the landing page.

## Consequences

- **Every release that adds `next` blocks or a new minor version needs one more pull request**, and the docs lag behind the release until it is merged.
- **The site overrides the version of `@astrojs/markdown-satteri` that Starlight asks for**, so that Starlight and Astro use the same Markdown processor. The override goes once Starlight's range includes it.
