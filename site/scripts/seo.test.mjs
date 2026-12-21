import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPage } from './docs-links.mjs';
import { ORIGIN, seoProblems } from './seo.mjs';

const structuredData = (...types) =>
  `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': types.map((type) => ({ '@type': type })),
  })}</script>`;

function html(path, { title = path, description = `About ${path}`, canonical = ORIGIN + path, head, body = '' } = {}) {
  const data = head ?? structuredData('BreadcrumbList', 'TechArticle');
  return `<html><head><title>${title}</title><meta name="description" content="${description}">
    <link rel="canonical" href="${canonical}">${data}</head><body><h1>x</h1>${body}</body></html>`;
}

const site = (pages, overrides = {}) => ({
  pages: new Map(Object.entries(pages).map(([path, options]) => [path, readPage(html(path, options))])),
  files: new Set(),
  sitemap: Object.keys(pages)
    .filter((path) => path !== '/404/')
    .map((path) => ORIGIN + path),
  robots: `Sitemap: ${ORIGIN}/sitemap-index.xml\n`,
  ...overrides,
});

test('a complete site has no problems, and the 404 page is left out', () => {
  const built = site({
    '/': { head: structuredData('WebSite', 'SoftwareApplication', 'SoftwareSourceCode') },
    '/docs/': { head: structuredData('BreadcrumbList') },
    '/docs/a/': { body: '<img src="/a.png" alt="" width="1" height="1">' },
    '/404/': { canonical: '', head: '' },
  });
  assert.deepEqual(seoProblems(built), []);
});

test('missing metadata is reported', () => {
  assert.deepEqual(seoProblems(site({ '/docs/a/': { title: '', description: '', canonical: `${ORIGIN}/docs/b/` } })), [
    '/docs/a/ has no title',
    '/docs/a/ has no meta description',
    '/docs/a/ has the canonical URL "https://getoutpost.dev/docs/b/"',
  ]);
});

test('a page kept out of search is reported', () => {
  const head = `<meta name="robots" content="noindex">${structuredData('BreadcrumbList', 'TechArticle')}`;
  assert.deepEqual(seoProblems(site({ '/docs/a/': { head } })), [
    '/docs/a/ is kept out of search by its robots meta tag',
  ]);
});

test('a second h1 and an image without its size are reported', () => {
  const body = '<h1>y</h1><img src="/a.png" alt="">';
  assert.deepEqual(seoProblems(site({ '/docs/a/': { body } })), [
    '/docs/a/ has 2 h1 headings instead of one',
    '/docs/a/ has an image without alt, width or height: /a.png',
  ]);
});

test('pages that share a title or description are reported', () => {
  const same = { title: 'Same', description: 'Also the same' };
  assert.deepEqual(seoProblems(site({ '/docs/a/': same, '/docs/b/': same })), [
    '/docs/a/ and /docs/b/ share the title "Same"',
    '/docs/a/ and /docs/b/ share the description "Also the same"',
  ]);
});

test('broken or missing structured data is reported', () => {
  const broken = '<script type="application/ld+json">{</script>';
  assert.deepEqual(seoProblems(site({ '/docs/a/': { head: broken } })), [
    '/docs/a/ has structured data that is not valid JSON',
  ]);
  assert.deepEqual(seoProblems(site({ '/docs/a/': { head: structuredData('BreadcrumbList') } })), [
    '/docs/a/ has no TechArticle structured data',
  ]);
});

test('the sitemap has to match the pages, and robots.txt has to name it', () => {
  const built = site({ '/docs/a/': {} }, { sitemap: [`${ORIGIN}/docs/gone/`], robots: '' });
  assert.deepEqual(seoProblems(built), [
    'https://getoutpost.dev/docs/a/ is missing from the sitemap',
    'the sitemap lists https://getoutpost.dev/docs/gone/, which is not a page',
    'robots.txt does not declare the sitemap',
  ]);
});
