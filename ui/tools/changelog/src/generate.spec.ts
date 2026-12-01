import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { generate, today } from './generate.ts';

describe('generate', () => {
  let root: string;

  const CHANGELOG = 'ui/public/CHANGELOG.md';
  const writeEntry = (name: string, content: string) =>
    writeFileSync(join(root, '.changelog', name), content);
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  const pending = () => readdirSync(join(root, '.changelog')).sort();

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'changelog-generate-'));
    mkdirSync(join(root, '.changelog'));
    mkdirSync(join(root, 'ui', 'public'), { recursive: true });
    writeEntry('README.md', '# Not an entry\n');
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('merges entries into the changelog and removes the consumed entries', async () => {
    writeEntry('a-fix.md', '---\ntype: fixed\n---\n\nA fix.\n');
    writeEntry('b-feature.md', '---\ntype: added\n---\n\nA feature.\n');
    writeEntry('c-empty.md', '---\n---\n');
    writeFileSync(join(root, CHANGELOG), '# Changelog\n\n## 2026-10-01\n\n### Fixed\n\n- Old.\n');

    const result = await generate(root, { date: '2026-10-14', dryRun: false });

    expect(read(CHANGELOG)).toBe(
      '# Changelog\n\n## 2026-10-14\n\n### Added\n\n- A feature.\n\n### Fixed\n\n- A fix.\n\n' +
        '## 2026-10-01\n\n### Fixed\n\n- Old.\n',
    );
    expect(result.consumed).toEqual([
      '.changelog/a-fix.md',
      '.changelog/b-feature.md',
      '.changelog/c-empty.md',
    ]);
    expect(pending()).toEqual(['README.md']);
  });

  it('only removes empty entries when there is nothing to publish', async () => {
    writeEntry('only-empty.md', '---\n---\n');

    const result = await generate(root, { date: '2026-10-14', dryRun: false });

    expect(result.changelog).toBeUndefined();
    expect(existsSync(join(root, CHANGELOG))).toBe(false);
    expect(pending()).toEqual(['README.md']);
  });

  it('changes nothing on a dry run', async () => {
    writeEntry('a.md', '---\ntype: changed\n---\n\nTweak.\n');

    const result = await generate(root, { date: '2026-10-14', dryRun: true });

    expect(result.changelog?.path).toBe(CHANGELOG);
    expect(existsSync(join(root, CHANGELOG))).toBe(false);
    expect(pending()).toEqual(['README.md', 'a.md']);
  });

  it('writes nothing if any entry is invalid', async () => {
    writeEntry('good.md', '---\ntype: changed\n---\n\nTweak.\n');
    writeEntry('bad.md', '---\ntype: tweaked\n---\n\nTweak.\n');

    await expect(generate(root, { date: '2026-10-14', dryRun: false })).rejects.toThrow(
      /\.changelog\/bad\.md: Unknown type/,
    );
    expect(existsSync(join(root, CHANGELOG))).toBe(false);
    expect(pending()).toEqual(['README.md', 'bad.md', 'good.md']);
  });
});

describe('today', () => {
  it('formats the local date as YYYY-MM-DD', () => {
    expect(today(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});
