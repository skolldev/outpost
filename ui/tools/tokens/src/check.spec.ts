import { describe, expect, it } from 'vitest';

import { checkTokens } from './check.ts';

const STYLESHEET = [
  ':root {',
  '  --radius: 0.5rem;',
  '  --level-warn: oklch(0.52 0.12 70);',
  '  --level-warn-bg: oklch(0.94 0.06 80);',
  '}',
  '',
  ':root.dark {',
  '  --level-warn: oklch(0.8 0.1 70);',
  '  --level-warn-bg: oklch(0.4 0.1 80 / 20%);',
  '}',
].join('\n');

const sheet = { path: 'src/styles.css', source: STYLESHEET };

describe('checkTokens', () => {
  it('reports a reference to a custom property nothing defines, with its line', () => {
    const page = {
      path: 'src/app/shell.html',
      source: '<div>\n  <p [style.background-color]="\'var(--level-warning-bg)\'"></p>\n</div>',
    };

    expect(checkTokens([sheet, page])).toEqual([
      'src/app/shell.html:2: var(--level-warning-bg) is not defined in any stylesheet or binding',
    ]);
  });

  it('accepts properties defined in a stylesheet, a style binding or setProperty', () => {
    const files = [
      sheet,
      {
        path: 'src/app/a.html',
        source: '<p [style.--bar-width]="w" class="w-[var(--bar-width)]"></p>',
      },
      {
        path: 'src/app/b.ts',
        source: "el.style.setProperty('--offset', x);\nconst c = 'var(--offset)';",
      },
      { path: 'src/app/c.css', source: ':host { --gap: 4px; padding: var(--gap); }' },
      {
        path: 'src/app/d.html',
        source: '<p class="bg-(--level-warn-bg) text-[var(--level-warn)]"></p>',
      },
    ];

    expect(checkTokens(files)).toEqual([]);
  });

  it('accepts a property defined only by a vendored component', () => {
    const page = { path: 'src/app/a.html', source: '<div class="p-[var(--card-spacing)]"></div>' };
    const vendored = {
      path: 'libs/ui/card/hlm-card.ts',
      source: "class: '[--card-spacing:--spacing(6)]'",
    };

    expect(checkTokens([sheet, page], [vendored])).toEqual([]);
  });

  it('reports a Tailwind shorthand reference to an undefined property', () => {
    const page = { path: 'src/app/a.html', source: '<p class="bg-(--level-warning)"></p>' };

    expect(checkTokens([sheet, page])).toEqual([
      'src/app/a.html:1: var(--level-warning) is not defined in any stylesheet or binding',
    ]);
  });

  it('reports a colour token defined for only one theme', () => {
    const unpaired = {
      path: 'src/styles.css',
      source: STYLESHEET.replace(
        '  --level-warn-bg: oklch(0.94 0.06 80);',
        '  --level-warn-bg: oklch(0.94 0.06 80);\n  --level-ok: oklch(0.5 0.1 150);',
      ).replace(
        '  --level-warn: oklch(0.8 0.1 70);',
        '  --level-warn: oklch(0.8 0.1 70);\n  --level-dim: #333;',
      ),
    };

    expect(checkTokens([unpaired])).toEqual([
      'src/styles.css: --level-ok is a colour in :root but missing from :root.dark',
      'src/styles.css: --level-dim is in :root.dark but missing from :root',
    ]);
  });

  it('leaves non-colour tokens such as --radius to :root alone', () => {
    expect(checkTokens([sheet])).toEqual([]);
  });
});
