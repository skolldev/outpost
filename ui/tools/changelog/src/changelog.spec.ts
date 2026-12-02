import { describe, expect, it } from 'vitest';

import { latestVersion, mergeIntoChangelog, releaseNotes } from './changelog.ts';

const md = (...lines: string[]) => `${lines.join('\n')}\n`;

describe('mergeIntoChangelog', () => {
  it('creates a changelog from nothing', () => {
    const result = mergeIntoChangelog('', { version: '0.2.0', date: '2026-10-14' }, [
      { type: 'fixed', summary: 'Fix B.' },
      { type: 'added', summary: 'Add A.' },
      { type: 'fixed', summary: 'Fix C.' },
    ]);

    expect(result).toBe(
      md(
        '# Changelog',
        '',
        '## 0.2.0 — 2026-10-14',
        '',
        '### Added',
        '',
        '- Add A.',
        '',
        '### Fixed',
        '',
        '- Fix B.',
        '- Fix C.',
      ),
    );
  });

  it('puts a new version section above older ones, below the title and intro', () => {
    const existing = md(
      '# Changelog',
      '',
      'All notable changes.',
      '',
      '## 0.1.0 — 2026-10-01',
      '',
      '### Fixed',
      '',
      '- Old.',
    );

    const result = mergeIntoChangelog(existing, { version: '0.2.0', date: '2026-10-14' }, [
      { type: 'changed', summary: 'New.' },
    ]);

    expect(result).toBe(
      md(
        '# Changelog',
        '',
        'All notable changes.',
        '',
        '## 0.2.0 — 2026-10-14',
        '',
        '### Changed',
        '',
        '- New.',
        '',
        '## 0.1.0 — 2026-10-01',
        '',
        '### Fixed',
        '',
        '- Old.',
      ),
    );
  });

  it('merges into an existing section for the same version, dating it anew, keeping category order', () => {
    const existing = md(
      '# Changelog',
      '',
      '## 0.2.0 — 2026-10-10',
      '',
      '### Added',
      '',
      '- First.',
      '',
      '### Fixed',
      '',
      '- Earlier fix.',
      '',
      '## 0.1.0 — 2026-10-01',
      '',
      '### Fixed',
      '',
      '- Old.',
    );

    const result = mergeIntoChangelog(existing, { version: '0.2.0', date: '2026-10-14' }, [
      { type: 'removed', summary: 'Gone.' },
      { type: 'added', summary: 'Second.' },
    ]);

    expect(result).toBe(
      md(
        '# Changelog',
        '',
        '## 0.2.0 — 2026-10-14',
        '',
        '### Added',
        '',
        '- First.',
        '- Second.',
        '',
        '### Removed',
        '',
        '- Gone.',
        '',
        '### Fixed',
        '',
        '- Earlier fix.',
        '',
        '## 0.1.0 — 2026-10-01',
        '',
        '### Fixed',
        '',
        '- Old.',
      ),
    );
  });

  it('keeps hand-written notes and headings in the merged section', () => {
    const existing = md(
      '# Changelog',
      '',
      '## 0.2.0 — 2026-10-14',
      '',
      'Big release.',
      '',
      '### Highlights',
      '',
      '- Speed.',
    );

    const result = mergeIntoChangelog(existing, { version: '0.2.0', date: '2026-10-14' }, [
      { type: 'fixed', summary: 'Bug.' },
    ]);

    expect(result).toBe(
      md(
        '# Changelog',
        '',
        '## 0.2.0 — 2026-10-14',
        '',
        'Big release.',
        '',
        '### Highlights',
        '',
        '- Speed.',
        '',
        '### Fixed',
        '',
        '- Bug.',
      ),
    );
  });

  it('adds a title to a file that has none', () => {
    const result = mergeIntoChangelog(
      md('## 0.1.0 — 2026-10-01', '', '- Old.'),
      { version: '0.2.0', date: '2026-10-14' },
      [{ type: 'fixed', summary: 'New.' }],
    );

    expect(result).toBe(
      md(
        '# Changelog',
        '',
        '## 0.2.0 — 2026-10-14',
        '',
        '### Fixed',
        '',
        '- New.',
        '',
        '## 0.1.0 — 2026-10-01',
        '',
        '- Old.',
      ),
    );
  });
});

describe('latestVersion', () => {
  it('reads the version of the newest section', () => {
    expect(
      latestVersion(md('# Changelog', '', '## 0.3.1 — 2026-10-07', '', '## 0.3.0 — 2026-10-01')),
    ).toBe('0.3.1');
  });

  it('finds none when the newest section is not a version', () => {
    expect(
      latestVersion(md('# Changelog', '', '## Unreleased', '', '## 0.3.0 — 2026-10-01')),
    ).toBeUndefined();
    expect(latestVersion(md('# Changelog'))).toBeUndefined();
  });
});

describe('releaseNotes', () => {
  const changelog = md(
    '# Changelog',
    '',
    '## 0.4.0 — 2026-10-14',
    '',
    '### Added',
    '',
    '- A feature.',
    '',
    '## 0.3.1 — 2026-10-01',
    '',
    '### Fixed',
    '',
    '- A fix.',
  );

  it('returns the body of the newest section, without its heading', () => {
    expect(releaseNotes(changelog, '0.4.0')).toBe(md('### Added', '', '- A feature.'));
  });

  it('returns the body of the last section', () => {
    expect(releaseNotes(changelog, '0.3.1')).toBe(md('### Fixed', '', '- A fix.'));
  });

  it('fails when the changelog has no section for the version', () => {
    expect(() => releaseNotes(changelog, '0.3.0')).toThrow(
      'ui/public/CHANGELOG.md has no section for 0.3.0.',
    );
  });
});
