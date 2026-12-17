import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSatteriMarkdownProcessor } from '@astrojs/markdown-satteri';
import { versionBlocks } from '../src/docs/version-blocks.mjs';
import { pinExamples, publishNext } from './publish-next.mjs';

test('a release labels what is new with its version and drops what it replaces', () => {
  const page = `Outpost keeps telemetry.

:::until{version="next"}
Until you delete it.
:::

:::since{version="next"}
For 90 days.
:::

Set the number of days in **Settings**.
`;
  assert.equal(
    publishNext(page, '0.6.0'),
    `Outpost keeps telemetry.

:::since{version="0.6"}
For 90 days.
:::

Set the number of days in **Settings**.
`,
  );
});

test('a page that is new as a whole gets its version as a quoted string', () => {
  const page = (since) => `---\ntitle: Retention\nsince: ${since}\n---\n\nKeep since: next here.\n`;
  for (const next of ['next', '"next"', "'next'"]) {
    assert.equal(publishNext(page(next), '0.10.0'), page('"0.10"'));
  }
});

test('a patch release is named in full', () => {
  assert.equal(
    publishNext(':::since{version="next"}\nFaster.\n:::\n', '0.6.1'),
    ':::since{version="0.6.1"}\nFaster.\n:::\n',
  );
});

test('examples of the syntax and text about the next version stay as they are', () => {
  const page = 'The next version is next.\n\n```md\n:::since{version="next"}\nNew\n:::\n```\n';
  assert.equal(publishNext(page, '0.6.0'), page);
});

test('blocks are found in lists, inside each other, next to text and after an emoji', () => {
  const page = `---
title: 🚀 Über
---
🚀 One
:::until{version="next"}
gone
:::
Two

- item

  ::::until{version=next}
  :::note
  gone
  :::
  ::::

  kept

::::since{version='next'}
Outer

:::until{version="next"}
gone
:::

:::since{version="next"}
Inner
:::
::::

:::until{version="next"}
gone
:::
`;
  assert.equal(
    publishNext(page, '0.6.0'),
    `---
title: 🚀 Über
---
🚀 One

Two

- item

  kept

::::since{version="0.6"}
Outer

:::since{version="0.6"}
Inner
:::
::::
`,
  );
});

test('an MDX page is released too', () => {
  const page = `import { Tabs } from '@astrojs/starlight/components';

<Tabs>
:::until{version="next"}
gone
:::

:::since{version="next"}
New {1 + 1}
:::
</Tabs>
`;
  const released = publishNext(page, '0.6.0', { mdx: true });
  assert.doesNotMatch(released, /gone|next/);
  assert.match(released, /:::since\{version="0\.6"\}\nNew \{1 \+ 1\}\n:::/);
});

test('examples move to the new minor version, and never back', () => {
  const example = (minor) => `image: ghcr.io/skolldev/outpost:${minor} # follows ${minor}.x patch releases\n`;
  assert.equal(pinExamples(example('0.9'), '0.10.0'), example('0.10'));
  assert.equal(pinExamples(example('0.9'), '0.9.3'), example('0.9'));
  assert.equal(pinExamples(example('0.10'), '0.9.3'), example('0.10'));
});

test('other images, full versions and named tags stay as they are', () => {
  const page = `image: postgres:17.2
ghcr.io/skolldev/outpost:0.5.1 ghcr.io/skolldev/outpost:latest
`;
  assert.equal(pinExamples(page, '0.6.0'), page);
  assert.equal(
    pinExamples('Pin ghcr.io/skolldev/outpost:0.5.', '0.6.0'),
    'Pin ghcr.io/skolldev/outpost:0.6.',
  );
});

async function render(view, markdown) {
  const processor = await createSatteriMarkdownProcessor({
    syntaxHighlight: false,
    features: { directive: true },
    mdastPlugins: [versionBlocks(view)],
  });
  const { code } = await processor.render(markdown);
  // Removing a block can remove the blank line that gave list items paragraphs,
  // and the box of a block is one too.
  return code.replace(/<\/?p>|<div class="since">|<\/div>|\n/g, '');
}

test('a released page renders as the preview of the next version did', async () => {
  const pages = {
    'first in a list step': `1. First
2. :::until{version="next"}
   Old step.
   :::

   :::since{version="next"}
   New step.
   :::
3. Third
`,
    'in a quote': `> Before
>
> :::until{version="next"}
> Old.
> :::
>
> :::since{version="next"}
> New.
> :::

After
`,
    'first in a quote': `> :::until{version="next"}
> Old.
> :::
> New.
`,
    'between two paragraphs without blank lines': `Before
:::until{version="next"}
Old.
:::
After
`,
    'last in a list step': `- Step

  :::until{version="next"}
  Old.
  :::

- Next
`,
  };
  for (const [place, page] of Object.entries(pages)) {
    const preview = (await render('upcoming', page)).replace('In the next version', 'Since 0.6');
    assert.doesNotMatch(preview, /Old/);
    assert.equal(await render('published', publishNext(page, '0.6.0')), preview, place);
  }
});
