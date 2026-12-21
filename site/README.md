# Outpost site

Landing page and documentation for Outpost, at https://getoutpost.dev. Not part
of the product: the image build leaves this directory out.

Astro 7 + Tailwind v4, with Starlight for the documentation.

```bash
pnpm install
pnpm dev
pnpm build
pnpm preview
pnpm test
pnpm check:docs
```

## Documentation

Pages live in `src/content/docs/docs/` and are served at `/docs/`. `CLAUDE.md`
has the rules for writing them, and ADR-0059 the reasons.

`pnpm dev` shows the docs with what the next version adds. To see them as
readers will:

```bash
DOCS=published pnpm exec astro dev
```

`pnpm check:docs` fails on a broken link or anchor, and when the Reference pages
and the server disagree on which settings, Tools and Scopes exist. CI also runs it
on a PR that only changes `server/`. It also fails when a URL in `docs-urls.txt`
stops working, or when a new one is missing from it; `pnpm check:docs --update`
adds the new ones.

It checks search metadata too, on the landing page as well as the docs. Each page needs a
unique title and description, its own canonical URL, one `h1`, sized images with `alt`, and
the structured data from `src/structured-data.ts`. The sitemap has to list every page, and
`public/robots.txt` has to name the sitemap. Cloudflare puts its managed crawler rules above
that file on the live site, so change those in the dashboard.

The sidebar in `astro.config.mjs` groups quick starts by task and platform. Add new quick starts to
that list. Feature pages, concepts, guides and reference pages use their directory and
`sidebar.order`. Concepts keep their published `/docs/learn/` paths. The Markdown index follows
the sidebar, with one entry per page. Links to headings are shortcuts and do not add another entry.

`title` is a page's heading. Add `seoTitle` when search results need more words than that, such as
"Self-Hosted Uptime Monitoring" for **Uptime**. It gets ` | Outpost Docs` unless it names Outpost.

End an article with `## Next` and a list of links to related tasks. Use one link per item,
with the whole label inside the link. The site styles these as cards and the Markdown export
keeps the list.

The build also writes each page as Markdown, at its URL with `.md` instead of the
trailing slash (`/docs/learn/issues.md`), and lists them in `/llms.txt`, with all
of them in `/llms-full.txt`. `src/docs/llms-intro.mjs` has the text and links that `/llms.txt` starts with.
`src/docs/markdown-pages.mjs` converts the built
pages, so they match what readers see. Only `pnpm build` writes them, not `pnpm dev`.
Use `pnpm build && pnpm preview` to try the Markdown links and copy button locally.

## Examples

`src/examples/compose.yml` is the Compose file for the landing page and the docs.
Import it with `?raw` instead of copying it. CI starts each build of `main` with it before a
release, and starts the image it pins on a PR that changes the file or `scripts/check-compose.sh`.
To do the same locally, with the image it pins or another one:

```bash
scripts/check-compose.sh [image]
```

`OUTPOST_PORT` picks another port if 8080 is taken.

`src/examples/kubernetes.yaml` is the manifest for the Kubernetes guide. CI checks it
against the Kubernetes schema, and that it sets the same environment variables for
Outpost as `compose.yml`. Nothing applies it to a cluster, so apply it to one by hand
when it changes. To run the check locally (it needs Docker):

```bash
scripts/check-kubernetes.sh
```

After a release, CI runs `scripts/release-docs.mjs` and opens a PR with the
result: `next` blocks get the version, and the examples pin the new image.

## Design tokens

`src/styles/tokens.css` copies the product UI's tokens verbatim from
`ui/src/styles.css`, so screenshots of the app sit natively in the page
instead of looking pasted in. If you change a token there, change it here.

## Screenshots

`src/assets/screens/` holds light and dark captures of a local Outpost filled
by the demo seeder. To refresh them, run `docker compose up -d` and
`python3 demo/seed/seed.py --live` (leave it running) in the repo root, then
`pnpm capture` here. `scripts/capture.mjs` lists the shots and how each entity
is picked.

`src/assets/tui/` holds screens of the Outpost TUI as coloured text, at a desktop
and a phone width. With the same Outpost running, build the TUI (`cd tui &&
pnpm install && pnpm build`) and run `pnpm capture:tui` here.

## Reviewing a change

`scripts/review.mjs` renders the built page at 1440 / 768 / 375px in both
themes into `.review/`, reporting page height and any console errors:

```bash
pnpm preview --port 4321 &
node scripts/review.mjs
```

## Deployment

Cloudflare Workers Builds deploys `main` to https://getoutpost.dev whenever a
commit changes `site/`. Outpost's image and releases are not involved. The build
is fully static (`astro build` into `dist/`), so no Astro adapter is needed.

`wrangler.jsonc` holds the Worker's name and the output directory. The rest lives
in the Cloudflare dashboard, on the `outpost-site` Worker:

| Setting           | Value                 |
| ----------------- | --------------------- |
| Git repository    | `skolldev/outpost`    |
| Production branch | `main`                |
| Root directory    | `site`                |
| Build command     | `pnpm run build`      |
| Deploy command    | `npx wrangler deploy` |
| Build watch paths | include `site/*`      |
| Custom domain     | `getoutpost.dev`      |

To roll back, open the Worker's Deployments tab, find the last good version and
choose Rollback from its three-dot menu. Then revert the change on `main`, or the
next deploy brings it back.

`site:` in `astro.config.mjs` sets the canonical link and the absolute OG image
URL. Change it there if the domain changes.

The site is live as soon as a change merges, but people running `:latest` only
get a feature with the next Outpost Version. Merge copy about a new feature once
the version that contains it is published.
