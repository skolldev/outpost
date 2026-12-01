import { describe, expect, it } from 'vitest';

import { mergeIntoChangelog } from './changelog.ts';

const md = (...lines: string[]) => `${lines.join('\n')}\n`;

describe('mergeIntoChangelog', () => {
  it('creates a changelog from nothing', () => {
    const result = mergeIntoChangelog('', '2026-10-14', [
      { type: 'fixed', summary: 'Fix B.' },
      { type: 'added', summary: 'Add A.' },
      { type: 'fixed', summary: 'Fix C.' },
    ]);

    expect(result).toBe(
      md(
        '# Changelog',
        '',
        '## 2026-10-14',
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

  it('puts a new date section above older ones, below the title and intro', () => {
    const existing = md(
      '# Changelog',
      '',
      'All notable changes.',
      '',
      '## 2026-10-01',
      '',
      '### Fixed',
      '',
      '- Old.',
    );

    const result = mergeIntoChangelog(existing, '2026-10-14', [
      { type: 'changed', summary: 'New.' },
    ]);

    expect(result).toBe(
      md(
        '# Changelog',
        '',
        'All notable changes.',
        '',
        '## 2026-10-14',
        '',
        '### Changed',
        '',
        '- New.',
        '',
        '## 2026-10-01',
        '',
        '### Fixed',
        '',
        '- Old.',
      ),
    );
  });

  it('merges into an existing section for the same date, keeping category order', () => {
    const existing = md(
      '# Changelog',
      '',
      '## 2026-10-14',
      '',
      '### Added',
      '',
      '- First.',
      '',
      '### Fixed',
      '',
      '- Earlier fix.',
      '',
      '## 2026-10-01',
      '',
      '### Fixed',
      '',
      '- Old.',
    );

    const result = mergeIntoChangelog(existing, '2026-10-14', [
      { type: 'removed', summary: 'Gone.' },
      { type: 'added', summary: 'Second.' },
    ]);

    expect(result).toBe(
      md(
        '# Changelog',
        '',
        '## 2026-10-14',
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
        '## 2026-10-01',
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
      '## 2026-10-14',
      '',
      'Big release.',
      '',
      '### Highlights',
      '',
      '- Speed.',
    );

    const result = mergeIntoChangelog(existing, '2026-10-14', [{ type: 'fixed', summary: 'Bug.' }]);

    expect(result).toBe(
      md(
        '# Changelog',
        '',
        '## 2026-10-14',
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
    const result = mergeIntoChangelog(md('## 2026-10-01', '', '- Old.'), '2026-10-14', [
      { type: 'fixed', summary: 'New.' },
    ]);

    expect(result).toBe(
      md(
        '# Changelog',
        '',
        '## 2026-10-14',
        '',
        '### Fixed',
        '',
        '- New.',
        '',
        '## 2026-10-01',
        '',
        '- Old.',
      ),
    );
  });
});
