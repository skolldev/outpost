import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { type PullRequest, release } from './release.ts';

describe('release', () => {
  let dir: string;
  let origin: string;
  let root: string;
  let opened: PullRequest[];

  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const write = (path: string, content: string) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const commitAll = (message: string) => {
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', message);
  };
  const atOrigin = (ref: string, path: string) => git(origin, 'show', `${ref}:${path}`);
  const run = (options: { version?: string } = {}) =>
    release(root, {
      date: '2026-10-14',
      isPublished: () => true,
      openPullRequest: (pr) => {
        opened.push(pr);
        return 'https://example.com/pull/1';
      },
      ...options,
    });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'changelog-release-'));
    origin = join(dir, 'origin.git');
    root = join(dir, 'clone');
    opened = [];
    git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
    git(dir, 'clone', '-q', origin, root);
    git(root, 'config', 'user.name', 'Test');
    git(root, 'config', 'user.email', 'test@example.com');

    write('server/build.gradle', "group = 'dev.outpost'\nversion = '0.3.1'\n");
    write(
      'ui/public/CHANGELOG.md',
      '# Changelog\n\n## 0.3.1 — 2026-10-01\n\n### Fixed\n\n- Old.\n',
    );
    write('.changelog/README.md', '# Not an entry\n');
    write('.changelog/a-feature.md', '---\ntype: added\n---\n\nA feature.\n');
    commitAll('Initial');
    git(root, 'push', '-q', 'origin', 'main');
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('pushes a release branch with the changelog and version bump, and opens a PR for it', async () => {
    const result = await run();

    expect(result).toEqual({
      version: '0.4.0',
      branch: 'release/0.4.0',
      url: 'https://example.com/pull/1',
    });
    expect(git(origin, 'log', '-1', '--format=%s', 'release/0.4.0')).toBe('Release 0.4.0');
    expect(atOrigin('release/0.4.0', 'server/build.gradle')).toBe(
      "group = 'dev.outpost'\nversion = '0.4.0'",
    );
    expect(atOrigin('release/0.4.0', 'ui/public/CHANGELOG.md')).toMatch(
      /^# Changelog\n\n## 0\.4\.0 — 2026-10-14\n\n### Added\n\n- A feature\.\n\n## 0\.3\.1/,
    );
    expect(git(origin, 'ls-tree', '--name-only', 'release/0.4.0', '.changelog/')).toBe(
      '.changelog/README.md',
    );
    expect(opened).toEqual([
      { branch: 'release/0.4.0', title: 'Release 0.4.0', body: '### Added\n\n- A feature.\n' },
    ]);
  });

  it('refuses to start from a working tree with uncommitted changes', async () => {
    write('server/build.gradle', "group = 'dev.outpost'\nversion = '9.9.9'\n");

    await expect(run()).rejects.toThrow(/uncommitted changes/);
    expect(git(root, 'branch', '--show-current')).toBe('main');
    expect(opened).toEqual([]);
  });

  it('refuses when no pending entry is a user-facing change, and leaves the checkout as it was', async () => {
    git(root, 'rm', '-q', '.changelog/a-feature.md');
    write('.changelog/b-quiet.md', '---\n---\n');
    commitAll('Only an empty entry');
    git(root, 'push', '-q', 'origin', 'main');

    await expect(run()).rejects.toThrow(/No pending changelog entries to release/);
    expect(git(root, 'branch', '--show-current')).toBe('main');
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect(git(origin, 'branch', '--list', 'release/*')).toBe('');
    expect(opened).toEqual([]);
  });

  it('refuses a version that would leave the version line unchanged, since that commit never publishes', async () => {
    write('ui/public/CHANGELOG.md', '# Changelog\n');
    commitAll('No section yet');
    git(root, 'push', '-q', 'origin', 'main');

    await expect(
      release(root, {
        date: '2026-10-14',
        version: '0.3.1',
        isPublished: () => false,
        openPullRequest: () => 'unused',
      }),
    ).rejects.toThrow(/0\.3\.1 is already the version in server\/build\.gradle/);
    expect(git(root, 'branch', '--show-current')).toBe('main');
    expect(git(root, 'status', '--porcelain')).toBe('');
  });

  it('branches from origin/main, not from the local branch', async () => {
    git(root, 'switch', '-q', '-c', 'feature');
    write('local.txt', 'unpushed\n');
    commitAll('Local work');

    await run();

    expect(git(origin, 'rev-parse', 'release/0.4.0^')).toBe(git(origin, 'rev-parse', 'main'));
  });
});
