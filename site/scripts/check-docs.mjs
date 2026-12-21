// Builds both views of the docs, checks their links, and checks that the
// Reference pages cover the server's settings, Tools and Scopes. Once the docs are
// launched it also checks docs-urls.txt; `--update` adds new URLs to that list.
// Search metadata is checked on every page, including the landing page.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LAUNCHED } from '../src/docs/view.mjs';
import { coverageProblems } from './docs-coverage.mjs';
import { brokenLinks, docsUrls, markdownProblems, readRedirects, readSite, urlProblems } from './docs-links.mjs';
import { seoProblems } from './seo.mjs';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const URLS = at('docs-urls.txt');
const serverSource = (path) => readFileSync(at(`../server/src/${path}`), 'utf8');

function build(view) {
  const directory = at(`.check/${view}`);
  rmSync(directory, { recursive: true, force: true });
  try {
    execFileSync('pnpm', ['exec', 'astro', 'build', '--outDir', directory], {
      cwd: at('.'),
      env: { ...process.env, DOCS: view },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    console.error(`The ${view} docs do not build.\n${error.stdout}${error.stderr}`);
    process.exit(1);
  }
  return readSite(directory);
}

const redirects = readRedirects(readFileSync(at('public/_redirects'), 'utf8'));
const published = build('published');
const upcoming = build('upcoming');

const listed = readFileSync(URLS, 'utf8').split('\n').filter(Boolean);
if (LAUNCHED && process.argv.includes('--update')) {
  const all = [...new Set([...listed, ...docsUrls(published)])].sort();
  writeFileSync(URLS, all.join('\n') + '\n');
  listed.splice(0, listed.length, ...all);
}

// The code is ahead of the published docs, so the upcoming ones have to match it.
const uncovered = coverageProblems(
  {
    applicationYaml: serverSource('main/resources/application.yaml'),
    mcpSurface: serverSource('test/resources/approved-mcp-surface.json'),
    apiTokenService: serverSource('main/java/dev/outpost/auth/ApiTokenService.java'),
  },
  upcoming,
);
if (uncovered.length > 0) {
  console.error(uncovered.join('\n'));
  console.error(
    '\nEach setting, Tool and Scope needs a heading that is only its name, as inline code. Put a new\n' +
      'one in a `since` block and one that is going away in an `until` block (site/CLAUDE.md).\n',
  );
}

const problems = [
  ...[...brokenLinks(published, redirects), ...markdownProblems(published)].map((problem) => `published: ${problem}`),
  ...[...brokenLinks(upcoming, redirects), ...markdownProblems(upcoming)].map((problem) => `upcoming: ${problem}`),
  ...(LAUNCHED ? urlProblems(listed, published, redirects) : []),
];

if (problems.length > 0) {
  console.error(problems.join('\n'));
  console.error(
    '\nA page that moved needs a line in public/_redirects, and a heading that was renamed needs\n' +
      '<a id="old-name"></a> above it. `pnpm check:docs --update` lists new URLs.',
  );
}

const seo = [
  ...seoProblems(published).map((problem) => `published: ${problem}`),
  ...seoProblems(upcoming).map((problem) => `upcoming: ${problem}`),
];
if (seo.length > 0) console.error(`Search metadata:\n${seo.join('\n')}`);
if (uncovered.length + problems.length + seo.length > 0) process.exit(1);

const pages = [...published.pages.keys()].filter((path) => path.startsWith('/docs/')).length;
console.log(`Docs links, coverage and search metadata are fine (pages: ${pages}).${LAUNCHED ? '' : ' The URL list starts at launch.'}`);
