import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSatteriMarkdownProcessor } from '@astrojs/markdown-satteri';
import { versionBlocks } from './version-blocks.mjs';
import { docsView } from './view.mjs';

async function render(view, markdown) {
  const processor = await createSatteriMarkdownProcessor({
    syntaxHighlight: false,
    features: { directive: true },
    mdastPlugins: [versionBlocks(view)],
  });
  const { code, metadata } = await processor.render(markdown);
  return { html: code, headings: metadata.headings.map((heading) => heading.text) };
}

const change = `
:::until{version="next"}
## Old way
:::

:::since{version="next"}
## New way
:::
`;

test('published docs show what is being replaced, not what is coming', async () => {
  const { html, headings } = await render('published', change);
  assert.deepEqual(headings, ['Old way']);
  assert.doesNotMatch(html, /New way/);
});

test('upcoming docs show what is coming, labelled, without what it replaces', async () => {
  const { html, headings } = await render('upcoming', change);
  assert.deepEqual(headings, ['New way']);
  assert.match(html, /In the next version/);
  assert.doesNotMatch(html, /Old way/);
});

test('a released block is shown in both views with its version', async () => {
  for (const view of ['published', 'upcoming']) {
    const { html } = await render(view, ':::since{version="0.6"}\nFaster.\n:::');
    assert.match(html, /Since 0\.6/);
    assert.match(html, /Faster\./);
  }
});

test('a block can name the patch release that added it', async () => {
  const { html } = await render('published', ':::since{version="0.6.1"}\nFaster.\n:::');
  assert.match(html, /Since 0\.6\.1/);
});

test('a wrong version fails the build', async () => {
  await assert.rejects(render('published', ':::since{version="soon"}\nx\n:::'), /needs version=/);
  await assert.rejects(render('published', ':::since\nx\n:::'), /needs version=/);
  await assert.rejects(render('published', ':::until{version="0.6"}\nx\n:::'), /needs version="next"/);
});

test('a build has docs only when launched or asked for', () => {
  assert.equal(docsView(undefined, false), null);
  assert.equal(docsView(undefined, true), 'published');
  assert.equal(docsView('upcoming', false), 'upcoming');
  assert.throws(() => docsView('next', false), /DOCS is "next"/);
});
