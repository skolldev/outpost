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

import { CHANGELOG_SAMPLE } from '../fixtures/changelog-sample.ts';
import { generate, today } from './generate.ts';

describe('generate', () => {
  let root: string;

  const CHANGELOG = 'ui/public/CHANGELOG.md';
  const writeEntry = (name: string, content: string) =>
    writeFileSync(join(root, '.changelog', name), content);
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  const setVersion = (version: string) =>
    writeFileSync(
      join(root, 'server', 'build.gradle'),
      `plugins {\n\tid 'java'\n}\n\ngroup = 'dev.outpost'\nversion = '${version}'\n`,
    );
  const options = { date: '2026-10-14', dryRun: false, isPublished: () => true };
  const pending = () => readdirSync(join(root, '.changelog')).sort();

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'changelog-generate-'));
    mkdirSync(join(root, '.changelog'));
    mkdirSync(join(root, 'ui', 'public'), { recursive: true });
    writeEntry('README.md', '# Not an entry\n');
    mkdirSync(join(root, 'server'));
    setVersion('0.3.1');
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('merges entries into the changelog and removes the consumed entries', async () => {
    writeEntry('a-fix.md', '---\ntype: fixed\n---\n\nA fix.\n');
    writeEntry('b-feature.md', '---\ntype: added\n---\n\nA feature.\n');
    writeEntry('c-empty.md', '---\n---\n');
    writeFileSync(
      join(root, CHANGELOG),
      '# Changelog\n\n## 0.3.1 — 2026-10-01\n\n### Fixed\n\n- Old.\n',
    );

    const result = await generate(root, options);

    expect(read(CHANGELOG)).toBe(
      '# Changelog\n\n## 0.4.0 — 2026-10-14\n\n### Added\n\n- A feature.\n\n### Fixed\n\n- A fix.\n\n' +
        '## 0.3.1 — 2026-10-01\n\n### Fixed\n\n- Old.\n',
    );
    expect(result.version).toBe('0.4.0');
    expect(result.consumed).toEqual([
      '.changelog/a-fix.md',
      '.changelog/b-feature.md',
      '.changelog/c-empty.md',
    ]);
    expect(pending()).toEqual(['README.md']);
  });

  it('writes the sample changelog the app specs read', async () => {
    setVersion('0.1.0');
    writeFileSync(
      join(root, CHANGELOG),
      '# Changelog\n\n## 0.1.0 — 2026-10-01\n\n### Added\n\n- First public release.\n',
    );
    writeEntry('a.md', '---\ntype: added\n---\n\nUptime monitors can check TCP ports.\n');
    writeEntry('b.md', '---\ntype: fixed\n---\n\nUptime retries a failed check before alerting.\n');

    await generate(root, options);

    expect(read(CHANGELOG)).toBe(CHANGELOG_SAMPLE);
  });

  it('bumps the patch when only fixes and security changes are pending', async () => {
    writeEntry('a.md', '---\ntype: fixed\n---\n\nA fix.\n');
    writeEntry('b.md', '---\ntype: security\n---\n\nA patch.\n');

    const result = await generate(root, options);

    expect(result.version).toBe('0.3.2');
    expect(read(CHANGELOG)).toMatch(/^## 0\.3\.2 — 2026-10-14$/m);
  });

  it.each(['changed', 'deprecated', 'removed'])('bumps the minor for a %s entry', async (type) => {
    setVersion('0.9.4');
    writeEntry('a.md', '---\ntype: fixed\n---\n\nA fix.\n');
    writeEntry('b.md', `---\ntype: ${type}\n---\n\nA change.\n`);

    const result = await generate(root, options);

    expect(result.version).toBe('0.10.0');
  });

  it('uses an explicit version instead of the computed one', async () => {
    writeEntry('a.md', '---\ntype: fixed\n---\n\nA fix.\n');

    const result = await generate(root, { ...options, version: '1.0.0' });

    expect(result.version).toBe('1.0.0');
    expect(read(CHANGELOG)).toBe('# Changelog\n\n## 1.0.0 — 2026-10-14\n\n### Fixed\n\n- A fix.\n');
  });

  it('accepts the current version as the override while it is unpublished', async () => {
    setVersion('0.1.0');
    writeEntry('a.md', '---\ntype: added\n---\n\nFirst public release.\n');

    const result = await generate(root, { ...options, version: '0.1.0', isPublished: () => false });

    expect(result.version).toBe('0.1.0');
    expect(read(CHANGELOG)).toMatch(/^## 0\.1\.0 — 2026-10-14$/m);
  });

  it.each([
    ['0.3.0', /must be newer than 0\.3\.1, the version in server\/build\.gradle\./],
    ['0.3.1', /must be newer than 0\.3\.1.*already published/],
  ])('refuses %s as an override and writes nothing', async (version, message) => {
    writeEntry('a.md', '---\ntype: fixed\n---\n\nA fix.\n');

    await expect(generate(root, { ...options, version })).rejects.toThrow(message);
    expect(existsSync(join(root, CHANGELOG))).toBe(false);
    expect(pending()).toEqual(['README.md', 'a.md']);
  });

  it('refuses to reuse a version whose release never published', async () => {
    writeFileSync(
      join(root, CHANGELOG),
      '# Changelog\n\n## 0.3.1 — 2026-10-07\n\n### Fixed\n\n- Broken.\n',
    );
    writeEntry('a.md', '---\ntype: fixed\n---\n\nA fix.\n');

    await expect(
      generate(root, { ...options, version: '0.3.1', isPublished: () => false }),
    ).rejects.toThrow(/must be newer than 0\.3\.1.*never published/);
  });

  it('refuses a version with leading zeros', async () => {
    writeEntry('a.md', '---\ntype: fixed\n---\n\nA fix.\n');

    await expect(generate(root, { ...options, version: '01.0.0' })).rejects.toThrow(
      /"01\.0\.0" is not a version/,
    );
  });

  it('folds an unpublished previous version into the new one', async () => {
    setVersion('0.4.0');
    writeFileSync(
      join(root, CHANGELOG),
      '# Changelog\n\n## 0.4.0 — 2026-10-07\n\n### Added\n\n- Never shipped.\n\n' +
        '## 0.3.0 — 2026-10-01\n\n### Fixed\n\n- Old.\n',
    );
    writeEntry('a.md', '---\ntype: fixed\n---\n\nThe fix for it.\n');
    const asked: string[] = [];

    const result = await generate(root, {
      ...options,
      isPublished: (version) => (asked.push(version), version !== '0.4.0'),
    });

    expect(result).toMatchObject({ version: '0.4.1', folded: '0.4.0' });
    expect(asked).toEqual(['0.4.0']);
    expect(read(CHANGELOG)).toBe(
      '# Changelog\n\n## 0.4.1 — 2026-10-14\n\n### Added\n\n- Never shipped.\n\n' +
        '### Fixed\n\n- The fix for it.\n\n## 0.3.0 — 2026-10-01\n\n### Fixed\n\n- Old.\n',
    );
  });

  it('keeps a published previous version as its own section', async () => {
    writeFileSync(
      join(root, CHANGELOG),
      '# Changelog\n\n## 0.3.1 — 2026-10-07\n\n### Added\n\n- Shipped.\n',
    );
    writeEntry('a.md', '---\ntype: fixed\n---\n\nA fix.\n');

    const result = await generate(root, options);

    expect(result.folded).toBeUndefined();
    expect(read(CHANGELOG)).toBe(
      '# Changelog\n\n## 0.3.2 — 2026-10-14\n\n### Fixed\n\n- A fix.\n\n' +
        '## 0.3.1 — 2026-10-07\n\n### Added\n\n- Shipped.\n',
    );
  });

  it('only removes empty entries when there is nothing to publish', async () => {
    writeEntry('only-empty.md', '---\n---\n');

    const result = await generate(root, options);

    expect(result.changelog).toBeUndefined();
    expect(existsSync(join(root, CHANGELOG))).toBe(false);
    expect(pending()).toEqual(['README.md']);
  });

  it('changes nothing on a dry run', async () => {
    writeEntry('a.md', '---\ntype: changed\n---\n\nTweak.\n');

    const result = await generate(root, { ...options, dryRun: true });

    expect(result.changelog?.path).toBe(CHANGELOG);
    expect(existsSync(join(root, CHANGELOG))).toBe(false);
    expect(pending()).toEqual(['README.md', 'a.md']);
  });

  it('writes nothing if any entry is invalid', async () => {
    writeEntry('good.md', '---\ntype: changed\n---\n\nTweak.\n');
    writeEntry('bad.md', '---\ntype: tweaked\n---\n\nTweak.\n');

    await expect(generate(root, options)).rejects.toThrow(/\.changelog\/bad\.md: Unknown type/);
    expect(existsSync(join(root, CHANGELOG))).toBe(false);
    expect(pending()).toEqual(['README.md', 'bad.md', 'good.md']);
  });
});

describe('today', () => {
  it('formats the local date as YYYY-MM-DD', () => {
    expect(today(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});
