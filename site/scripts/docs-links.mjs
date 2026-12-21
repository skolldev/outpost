import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { parse } from 'node-html-parser';
import { markdownPath } from '../src/docs/markdown-path.mjs';
import { ORIGIN, readSeo } from './seo.mjs';

/** A built site: its HTML pages by URL path, the paths of its other files, and what crawlers read. */
export function readSite(directory) {
  const read = (file) => (existsSync(join(directory, file)) ? readFileSync(join(directory, file), 'utf8') : '');
  const site = {
    pages: new Map(),
    files: new Set(),
    robots: read('robots.txt'),
    sitemap: [...read('sitemap-0.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map(([, url]) => url),
  };
  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const path = '/' + relative(directory, file).split(sep).join('/');
    if (path.endsWith('.html')) site.pages.set(pagePath(path), readPage(readFileSync(file, 'utf8')));
    else site.files.add(path);
  }
  return site;
}

const pagePath = (file) =>
  file.endsWith('/index.html') ? file.slice(0, -'index.html'.length) : file.slice(0, -'.html'.length) + '/';

export function readPage(html) {
  const root = parse(html);
  const content = root.querySelector('.sl-markdown-content');
  return {
    seo: readSeo(root),
    markdown: root.querySelector('head link[rel="alternate"][type="text/markdown"]')?.getAttribute('href'),
    index: root.querySelector('head link[rel="describedby"]')?.getAttribute('href'),
    markdownLink: root.querySelector('footer a[type="text/markdown"]')?.getAttribute('href'),
    ids: new Set(root.querySelectorAll('[id]').map((element) => element.getAttribute('id'))),
    links: root.querySelectorAll('a[href]').map((element) => element.getAttribute('href')),
    headings: (content?.querySelectorAll('h2[id], h3[id], h4[id], h5[id], h6[id], a[id]') ?? []).map(
      (element) => element.getAttribute('id'),
    ),
    codeHeadings: (content?.querySelectorAll('h2, h3, h4') ?? [])
      .filter((heading) => heading.querySelector('code')?.text.trim() === heading.text.trim())
      .map((heading) => heading.text.trim()),
  };
}

/** Parses Cloudflare's `_redirects` file into a map from old path to new URL. */
export function readRedirects(text) {
  const redirects = new Map();
  for (const line of text.split('\n')) {
    const [from, to] = line.trim().split(/\s+/);
    if (from && !from.startsWith('#')) redirects.set(withSlash(from), to);
  }
  return redirects;
}

const withSlash = (path) => (path.endsWith('/') ? path : `${path}/`);

/** Why `url` leads nowhere, or `undefined` when it works. */
function problemWith(url, site, redirects, from = '/', seen = new Set()) {
  const target = new URL(url, ORIGIN + from);
  if (target.origin !== ORIGIN) return;
  const path = decodeURIComponent(target.pathname);
  if (site.files.has(path)) return;

  const redirect = redirects.get(withSlash(path));
  if (redirect) {
    if (seen.has(path)) return `${path} redirects to itself`;
    const next = redirect.includes('#') ? redirect : redirect + target.hash;
    return problemWith(next, site, redirects, '/', new Set([...seen, path]));
  }

  const page = site.pages.get(withSlash(path));
  if (!page) return `there is no page ${path}`;
  const anchor = decodeURIComponent(target.hash.slice(1));
  if (anchor && anchor !== 'top' && !page.ids.has(anchor)) return `${path} has no anchor #${anchor}`;
}

export function brokenLinks(site, redirects) {
  const problems = [];
  for (const [path, page] of site.pages) {
    for (const href of new Set(page.links)) {
      const problem = problemWith(href, site, redirects, path);
      if (problem) problems.push(`${path} links to ${href}: ${problem}`);
    }
  }
  return problems;
}

/** Check discovery on the rendered pages, including the docs home at /docs.md. */
export function markdownProblems(site) {
  const problems = [];
  if (!site.files.has('/llms.txt')) problems.push('Missing /llms.txt');
  if (site.pages.get('/')?.index !== '/llms.txt') problems.push('/ should advertise /llms.txt');
  for (const [path, page] of site.pages) {
    if (!path.startsWith('/docs/')) continue;
    const expected = markdownPath(path);
    if (page.markdown !== expected || page.markdownLink !== expected || page.index !== '/llms.txt') {
      problems.push(`${path} should advertise ${expected} and /llms.txt and link to ${expected} in the footer`);
    }
  }
  return problems;
}

/** Every docs page and heading anchor. */
export function docsUrls(site) {
  return [...site.pages]
    .filter(([path]) => path.startsWith('/docs/'))
    .flatMap(([path, page]) => [path, ...page.headings.map((id) => `${path}#${id}`)])
    .sort();
}

/** Every URL ever published has to keep working, and every current one has to be listed. */
export function urlProblems(listed, site, redirects) {
  const known = new Set(listed);
  return [
    ...listed.flatMap((url) => {
      const problem = problemWith(url, site, redirects);
      return problem ? [`${url} was published and no longer works: ${problem}`] : [];
    }),
    ...docsUrls(site)
      .filter((url) => !known.has(url))
      .map((url) => `${url} is missing from docs-urls.txt`),
  ];
}
