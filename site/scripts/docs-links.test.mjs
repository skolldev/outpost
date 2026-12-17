import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brokenLinks, docsUrls, readPage, readRedirects, urlProblems } from './docs-links.mjs';

const page = (content) => readPage(`<main><div class="sl-markdown-content">${content}</div></main>`);
const site = (pages, files = []) => ({
  pages: new Map(Object.entries(pages).map(([path, content]) => [path, page(content)])),
  files: new Set(files),
});
const none = new Map();

test('links to pages, anchors, files and other sites work', () => {
  const built = site(
    {
      '/docs/a/': '<a href="/docs/b/#setup">b</a><a href="../b">b</a><a href="#top">up</a>',
      '/docs/b/': '<h2 id="setup">Setup</h2><a href="/logo.png">x</a><a href="https://example.com/no">y</a>',
    },
    ['/logo.png'],
  );
  assert.deepEqual(brokenLinks(built, none), []);
});

test('a link to a missing page is broken', () => {
  assert.deepEqual(brokenLinks(site({ '/docs/a/': '<a href="/docs/gone/">x</a>' }), none), [
    '/docs/a/ links to /docs/gone/: there is no page /docs/gone/',
  ]);
});

test('a link to a missing anchor is broken', () => {
  const built = site({ '/docs/a/': '<a href="#gone">x</a>' });
  assert.deepEqual(brokenLinks(built, none), ['/docs/a/ links to #gone: /docs/a/ has no anchor #gone']);
});

test('the URL list covers docs pages, headings and aliases only', () => {
  const built = site({ '/': '<h2 id="x">X</h2>', '/docs/a/': '<a id="old"></a><h2 id="new">N</h2>' });
  assert.deepEqual(docsUrls(built), ['/docs/a/', '/docs/a/#new', '/docs/a/#old']);
});

test('a published page that disappears needs a redirect', () => {
  const built = site({ '/docs/new/': '' });
  const listed = ['/docs/new/', '/docs/old/'];
  assert.deepEqual(urlProblems(listed, built, none), [
    '/docs/old/ was published and no longer works: there is no page /docs/old/',
  ]);
  assert.deepEqual(urlProblems(listed, built, readRedirects('# moved\n/docs/old /docs/new/ 301\n')), []);
});

test('a published anchor that disappears needs an alias, also after its page moved', () => {
  const listed = ['/docs/new/', '/docs/new/#setup', '/docs/old/#setup'];
  const redirects = readRedirects('/docs/old/ /docs/new/ 301');
  assert.equal(urlProblems(listed, site({ '/docs/new/': '' }), redirects).length, 2);

  const aliased = site({ '/docs/new/': '<a id="setup"></a>' });
  assert.deepEqual(urlProblems(listed, aliased, redirects), []);
});

test('redirects that loop are reported', () => {
  const redirects = readRedirects('/docs/a/ /docs/b/ 301\n/docs/b/ /docs/a/ 301');
  assert.match(urlProblems(['/docs/a/'], site({}), redirects)[0], /redirects to itself/);
});

test('a new URL has to be listed', () => {
  assert.deepEqual(urlProblems([], site({ '/docs/a/': '' }), none), ['/docs/a/ is missing from docs-urls.txt']);
});
