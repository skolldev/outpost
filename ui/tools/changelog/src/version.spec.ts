import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setVersion } from './version.ts';

describe('setVersion', () => {
  let root: string;
  const buildFile = () => join(root, 'server', 'build.gradle');

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'changelog-version-'));
    mkdirSync(join(root, 'server'));
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('rewrites only the version line of build.gradle', () => {
    writeFileSync(
      buildFile(),
      "plugins {\n\tid 'org.springframework.boot' version '4.2.0'\n}\n\nversion = '0.3.1'\n",
    );

    setVersion(root, '0.4.0');

    expect(readFileSync(buildFile(), 'utf8')).toBe(
      "plugins {\n\tid 'org.springframework.boot' version '4.2.0'\n}\n\nversion = '0.4.0'\n",
    );
  });

  it('fails when build.gradle has no version line', () => {
    writeFileSync(buildFile(), "group = 'dev.outpost'\n");

    expect(() => setVersion(root, '0.4.0')).toThrow(/No "version = 'X.Y.Z'" line/);
  });
});
