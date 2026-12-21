import { markdownPath } from './markdown-path.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { llmsFullTxt, llmsTxt, pageToMarkdown, sidebarSections } from './markdown-pages.mjs';

const SITE = 'https://getoutpost.dev';

// Shaped like the HTML Starlight builds, trimmed to what the conversion reads.
const page = (content) => `<!doctype html><html><head>
<meta name="description" content="Run it on one server.">
</head><body>
<h1 id="_top">Deploy with Docker Compose</h1>
<div class="sl-markdown-content">${content}</div>
<footer><a href="/docs/edit">Edit page</a></footer>
</body></html>`;

test('a page keeps its title, description and prose, without anchor links', () => {
  const { title, description, markdown } = pageToMarkdown(
    page(
      `<p>Serve it from a host root.</p>
<div class="sl-heading-wrapper level-h2"><h2 id="start-it">Start it</h2><a class="sl-anchor-link" href="#start-it"><span class="sr-only">Section titled “Start it”</span></a></div>
<a id="old-section"></a><ul><li>One instance.</li></ul>
<button data-copy-markdown>Copy as Markdown</button>`,
    ),
    SITE,
  );
  assert.equal(title, 'Deploy with Docker Compose');
  assert.equal(description, 'Run it on one server.');
  assert.equal(
    markdown,
    '# Deploy with Docker Compose\n\n> Run it on one server.\n\nServe it from a host root.\n\n## Start it\n\n- One instance.\n',
  );
});

test('a code block keeps its language, title and line breaks', () => {
  const { markdown } = pageToMarkdown(
    page(`<div class="expressive-code"><link rel="stylesheet" href="/_astro/ec.css"><script src="/_astro/ec.js"></script>
<figure class="frame has-title"><figcaption class="header"><span class="title">compose.yml</span></figcaption>
<pre data-language="yaml"><code><div class="ec-line"><div class="code"><span>services:</span></div></div></code></pre>
<div class="copy"><button data-code="services:\u007f  outpost: {}">Copy</button></div></figure></div>`),
    SITE,
  );
  assert.match(markdown, /```yaml title="compose\.yml"\nservices:\n {2}outpost: \{\}\n```/);
  assert.doesNotMatch(markdown, /_astro/);
});

test('an aside becomes a quote that starts with its title', () => {
  const { markdown } = pageToMarkdown(
    page(`<aside class="starlight-aside starlight-aside--caution"><p class="starlight-aside__title"><svg></svg>Caution</p>
<div class="starlight-aside__content"><p>Not a stable API.</p></div></aside>`),
    SITE,
  );
  assert.match(markdown, /> \*\*Caution\*\*\n>\n> Not a stable API\./);
});

test('a version label stays, in bold', () => {
  const { markdown } = pageToMarkdown(
    page('<div class="since"><p class="since-label">Since 0.6</p><p>Outpost deletes old telemetry.</p></div>'),
    SITE,
  );
  assert.match(markdown, /\*\*Since 0\.6\*\*\n\nOutpost deletes old telemetry\./);
});

test('links and images on the site become absolute, others stay as they are', () => {
  const { markdown } = pageToMarkdown(
    page(
      '<p><a href="/docs/reference/configuration/#outpost_public_url">setting</a> <a href="https://sentry.io/">Sentry</a> <img src="/_astro/screen.png" alt="Issues"></p>',
    ),
    SITE,
  );
  assert.match(markdown, /\[setting\]\(https:\/\/getoutpost\.dev\/docs\/reference\/configuration\/#outpost_public_url\)/);
  assert.match(markdown, /\[Sentry\]\(https:\/\/sentry\.io\/\)/);
  assert.match(markdown, /!\[Issues\]\(https:\/\/getoutpost\.dev\/_astro\/screen\.png\)/);
});

test('the installation guide exports the manual steps without interactive controls', () => {
  const { markdown } = pageToMarkdown(page(`<section class="installer" hidden>
    <button>Copy YAML</button></section><div class="manual"><p>Save the file.</p></div>`), SITE);
  assert.ok(markdown.includes('Save the file.'));
  assert.ok(!markdown.includes('Copy YAML'));
});

test('a guide exports one screenshot with its caption', () => {
  const { markdown } = pageToMarkdown(page(`<figure>
    <a data-screenshot="light" href="/light.png"><img src="/light.png" alt="Trace"></a>
    <a data-screenshot="dark" href="/dark.png"><img src="/dark.png" alt="Trace"></a>
    <figcaption>Follow the spans.</figcaption></figure>`), SITE);
  assert.ok(markdown.includes('![Trace](https://getoutpost.dev/light.png)'));
  assert.ok(markdown.includes('Follow the spans.'));
  assert.ok(!markdown.includes('dark.png'));
});

test('a page is served as Markdown at its path with .md', () => {
  assert.equal(markdownPath('/docs/learn/issues/'), '/docs/learn/issues.md');
  assert.equal(markdownPath('/docs/'), '/docs.md');
});

const sidebar = `<nav class="sidebar"><ul class="top-level">
<li><details open><summary><span class="group-label"><span>Quick starts</span></span></summary>
  <ul><li><a href="/docs/quick-starts/run-outpost/">Run Outpost</a></li></ul></details></li>
<li><details open><summary><span class="group-label"><span>Guides</span></span></summary>
  <ul><li><details open><summary><span class="group-label"><span>Running Outpost</span></span></summary>
    <ul><li><a href="/docs/guides/running/upgrade/">Upgrade</a></li><li><a href="/docs/guides/running/back-up/">Back up</a></li></ul>
  </details></li></ul></details></li>
</ul></nav>`;

const sections = [
  { label: 'Quick starts', pages: ['/docs/quick-starts/run-outpost/'] },
  { label: 'Guides: Running Outpost', pages: ['/docs/guides/running/upgrade/', '/docs/guides/running/back-up/'] },
];

test('the sidebar gives the sections and their pages in order, nested groups named after both', () => {
  assert.deepEqual(sidebarSections(sidebar), sections);
});

test('sidebar shortcuts to headings do not duplicate pages in the Markdown index', () => {
  const withShortcut = sidebar.replace('Run Outpost</a></li>',
    'Run Outpost</a></li><li><a href="/docs/quick-starts/run-outpost/#start-it">Start it</a></li>');
  assert.deepEqual(sidebarSections(withShortcut), sections);
});

const pages = new Map([
  ['/docs/', { title: 'Outpost documentation', description: 'Start here.', markdown: '# Home\n' }],
  ['/docs/quick-starts/run-outpost/', { title: 'Run Outpost', description: 'Start it.', markdown: '# Run\n' }],
  ['/docs/guides/running/upgrade/', { title: 'Upgrade', description: undefined, markdown: '# Upgrade\n' }],
  ['/docs/guides/running/back-up/', { title: 'Back up', description: 'Save it.', markdown: '# Back up\n' }],
]);

test('llms.txt links each page as Markdown, by section in sidebar order', () => {
  assert.equal(
    llmsTxt({
      summary: 'Error tracking.',
      details: ['One container.', 'License: AGPL-3.0'],
      evaluate: [
        '/docs/quick-starts/run-outpost/',
        { title: 'Source code', url: 'https://example.com/code', description: 'The repository.' },
      ],
      sections,
      pages,
      site: SITE,
    }),
    `# Outpost

> Error tracking.

One container.

License: AGPL-3.0

The docs pages below link to the Markdown of the pages at https://getoutpost.dev/docs/. https://getoutpost.dev/llms-full.txt has all of them in one file.

## Evaluate Outpost

- [Run Outpost](https://getoutpost.dev/docs/quick-starts/run-outpost.md): Start it.
- [Source code](https://example.com/code): The repository.

## Overview

- [Outpost documentation](https://getoutpost.dev/docs.md): Start here.

## Quick starts

- [Run Outpost](https://getoutpost.dev/docs/quick-starts/run-outpost.md): Start it.

## Guides: Running Outpost

- [Upgrade](https://getoutpost.dev/docs/guides/running/upgrade.md)
- [Back up](https://getoutpost.dev/docs/guides/running/back-up.md): Save it.
`,
  );
});

test('the Markdown index requires exactly one sidebar entry per article', () => {
  const index = (groups) => llmsTxt({ summary: '', details: [], evaluate: [], sections: groups, pages, site: SITE });
  assert.throws(() => index(sections.slice(1)), /Missing docs pages in sidebar: .*run-outpost/);
  assert.throws(() => index([...sections, sections[0]]), /Duplicate docs page in sidebar: .*run-outpost/);
  assert.throws(() => index([{ label: 'Old', pages: ['/docs/gone/'] }]), /Unknown docs page in sidebar/);
});

test('a page to evaluate Outpost with has to exist', () => {
  assert.throws(
    () => llmsTxt({ summary: '', details: [], evaluate: ['/docs/gone/'], sections, pages, site: SITE }),
    /Unknown docs page: \/docs\/gone\//,
  );
});

test('llms-full.txt has every page in reading order', () => {
  assert.equal(llmsFullTxt(sections, pages), '# Home\n\n# Run\n\n# Upgrade\n\n# Back up\n');
});
