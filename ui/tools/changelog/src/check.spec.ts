import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { check } from './check.ts';
import { addedTimestamps } from './git.ts';

describe('check', () => {
  let root: string;

  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd: root,
      stdio: 'pipe',
    });
  const commit = (name: string, content: string, date: string) => {
    writeFileSync(join(root, name), content);
    git('add', '.');
    git('commit', '-q', '-m', name, '--date', date);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'changelog-check-'));
    git('init', '-q', '-b', 'main');
    mkdirSync(join(root, '.changelog'));
    commit('.changelog/README.md', '# Readme\n', '2026-10-01T10:00:00Z');
    git('switch', '-q', '-c', 'feature');
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('fails when the branch adds no entry', () => {
    commit('code.ts', 'export {};\n', '2026-10-02T10:00:00Z');

    expect(check(root, 'main')).toEqual([
      expect.stringMatching(/No changelog entry added since main/),
    ]);
  });

  it('does not count edits to the README as an entry', () => {
    commit('.changelog/README.md', '# Edited\n', '2026-10-02T10:00:00Z');

    expect(check(root, 'main')).toHaveLength(1);
  });

  it('passes when the branch adds an entry, including an empty one', () => {
    commit('.changelog/quiet-owls-nap.md', '---\n---\n', '2026-10-02T10:00:00Z');

    expect(check(root, 'main')).toEqual([]);
  });

  describe('when pending entries are deleted', () => {
    const branchFromMainWithPendingEntries = () => {
      git('switch', '-q', 'main');
      mkdirSync(join(root, 'ui/public'), { recursive: true });
      mkdirSync(join(root, 'server'), { recursive: true });
      commit('ui/public/CHANGELOG.md', '# Changelog\n', '2026-10-02T10:00:00Z');
      commit('server/build.gradle', "group = 'dev'\nversion = '0.1.0'\n", '2026-10-02T10:00:00Z');
      commit('.changelog/quiet-owls-nap.md', '---\n---\n', '2026-10-02T11:00:00Z');
      commit('.changelog/loud-cats-run.md', '---\n---\n', '2026-10-02T11:00:00Z');
      git('switch', '-q', '-c', 'release');
    };
    const consumeEntries = () => {
      rmSync(join(root, '.changelog/quiet-owls-nap.md'));
      rmSync(join(root, '.changelog/loud-cats-run.md'));
      commit('ui/public/CHANGELOG.md', '# Changelog\n\n## 0.2.0\n', '2026-10-03T10:00:00Z');
    };

    it('passes a release, which changes the version line', () => {
      branchFromMainWithPendingEntries();
      consumeEntries();
      commit('server/build.gradle', "group = 'dev'\nversion = '0.2.0'\n", '2026-10-03T11:00:00Z');

      expect(check(root, 'main')).toEqual([]);
    });

    it('fails when entries are consumed into the changelog without a version change', () => {
      branchFromMainWithPendingEntries();
      consumeEntries();

      expect(check(root, 'main')).toEqual([
        expect.stringMatching(/^2 changelog entries deleted since main, .* not a release/),
      ]);
    });

    it('fails when build.gradle changes but its version line does not', () => {
      branchFromMainWithPendingEntries();
      consumeEntries();
      commit(
        'server/build.gradle',
        "group = 'dev.outpost'\nversion = '0.1.0'\n",
        '2026-10-03T11:00:00Z',
      );

      expect(check(root, 'main')).toEqual([expect.stringMatching(/deleted since main/)]);
    });

    it('passes when entries are merged into others that it edits', () => {
      branchFromMainWithPendingEntries();
      rmSync(join(root, '.changelog/loud-cats-run.md'));
      commit(
        '.changelog/quiet-owls-nap.md',
        '---\ntype: fixed\n---\n\nBoth.\n',
        '2026-10-03T10:00:00Z',
      );

      expect(check(root, 'main')).toEqual([]);
    });
  });

  it('fails when only the published changelog is edited', () => {
    mkdirSync(join(root, 'ui/public'), { recursive: true });
    commit('ui/public/CHANGELOG.md', '# Changelog\n\nEdited.\n', '2026-10-02T10:00:00Z');

    expect(check(root, 'main')).toEqual([
      expect.stringMatching(/No changelog entry added since main/),
    ]);
  });

  it('reports invalid entries', () => {
    commit(
      '.changelog/odd-crabs-hum.md',
      '---\ntype: tweaked\n---\n\nX.\n',
      '2026-10-02T10:00:00Z',
    );

    expect(check(root, 'main')).toEqual([
      expect.stringMatching(/^\.changelog\/odd-crabs-hum\.md: Unknown type "tweaked"/),
    ]);
  });

  it('throws a readable error for an unknown base', () => {
    expect(() => check(root, 'does-not-exist')).toThrow(/Could not diff against "does-not-exist"/);
  });

  it('knows when each entry was committed', () => {
    commit('.changelog/b.md', '---\n---\n', '2026-10-03T10:00:00Z');
    commit('.changelog/a.md', '---\n---\n', '2026-10-04T10:00:00Z');

    const timestamps = addedTimestamps(root, '.changelog');

    expect(timestamps.get('b.md')).toBeLessThan(timestamps.get('a.md') ?? 0);
  });
});
