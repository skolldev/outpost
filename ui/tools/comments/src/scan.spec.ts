import { describe, expect, it } from 'vitest';

import { scan, strip } from './scan.ts';

const stripAll = (file: string, source: string) => strip(source, scan(file, source));

describe('scan', () => {
  it('finds line, block and doc comments with their lines', () => {
    const source = '/** Doc. */\nconst a = 1; // trailing\n/*\n block\n*/\nconst b = 2;\n';
    expect(scan('a.ts', source).map((c) => [c.startLine, c.endLine])).toEqual([
      [1, 1],
      [2, 2],
      [3, 5],
    ]);
  });

  it('ignores comment-like text inside strings, templates and regexes', () => {
    const source = "const a = '// no';\nconst b = `/* no */`;\nconst c = /\\/\\/ no/;\n";
    expect(scan('a.ts', source)).toEqual([]);
  });

  it('treats tool directives as code, not comments', () => {
    const source = [
      '// @ts-check',
      '/// <reference types="node" />',
      '// eslint-disable-next-line no-console',
      '/* eslint-disable */',
      '// prettier-ignore',
      '// @ts-expect-error wrong on purpose',
    ].join('\n');
    expect(scan('a.ts', source)).toEqual([]);
  });

  it('finds HTML and CSS comments', () => {
    expect(scan('a.html', '<p>x</p>\n<!-- why -->\n<!-- prettier-ignore -->\n')).toHaveLength(1);
    expect(scan('a.css', 'a { color: red; } /* why */\n')).toHaveLength(1);
  });
});

describe('strip', () => {
  it('removes whole-line comments with their lines', () => {
    expect(stripAll('a.ts', 'const a = 1;\n// why\n/**\n * doc\n */\nconst b = 2;\n')).toBe(
      'const a = 1;\nconst b = 2;\n',
    );
  });

  it('trims a trailing comment and keeps the code', () => {
    expect(stripAll('a.ts', 'const a = 1; // why\n')).toBe('const a = 1;\n');
  });

  it('cuts an inline block comment out of the middle of a line', () => {
    expect(stripAll('a.ts', 'call(/* why */ 1);\n')).toBe('call(1);\n');
    expect(stripAll('a.ts', 'call(1, /* why */ 2);\n')).toBe('call(1, 2);\n');
  });

  it('collapses the blank line a removed comment leaves behind', () => {
    expect(stripAll('a.ts', 'const a = 1;\n\n// why\n\nconst b = 2;\n')).toBe(
      'const a = 1;\n\nconst b = 2;\n',
    );
  });

  it('leaves directives in place', () => {
    const source = '// eslint-disable-next-line no-console\nconsole.log(1); // why\n';
    expect(stripAll('a.ts', source)).toBe(
      '// eslint-disable-next-line no-console\nconsole.log(1);\n',
    );
  });
});
