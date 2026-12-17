// Builds both views of the docs and checks their links. Once the docs are
// launched it also checks docs-urls.txt; `--update` adds new URLs to that list.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LAUNCHED } from '../src/docs/view.mjs';
import { brokenLinks, docsUrls, readRedirects, readSite, urlProblems } from './docs-links.mjs';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const URLS = at('docs-urls.txt');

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

const problems = [
  ...brokenLinks(published, redirects).map((problem) => `published: ${problem}`),
  ...brokenLinks(upcoming, redirects).map((problem) => `upcoming: ${problem}`),
  ...(LAUNCHED ? urlProblems(listed, published, redirects) : []),
];

if (problems.length > 0) {
  console.error(problems.join('\n'));
  console.error(
    '\nA page that moved needs a line in public/_redirects, and a heading that was renamed needs\n' +
      '<a id="old-name"></a> above it. `pnpm check:docs --update` lists new URLs.',
  );
  process.exit(1);
}
const pages = [...published.pages.keys()].filter((path) => path.startsWith('/docs/')).length;
console.log(`Docs links are fine (pages: ${pages}).${LAUNCHED ? '' : ' The URL list starts at launch.'}`);
