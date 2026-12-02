import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { releaseNotes } from './changelog.ts';
import { CHANGELOG_PATH, ENTRY_DIR } from './config.ts';
import { CliError } from './errors.ts';
import { generate, type GenerateOptions } from './generate.ts';
import { git } from './git.ts';
import { BUILD_FILE, currentVersion, setVersion } from './version.ts';

export interface PullRequest {
  branch: string;
  title: string;
  body: string;
}

export type ReleaseOptions = Omit<GenerateOptions, 'dryRun'> & {
  openPullRequest: (pr: PullRequest) => string;
};

export interface ReleaseResult {
  version: string;
  branch: string;
  url: string;
}

export async function release(root: string, options: ReleaseOptions): Promise<ReleaseResult> {
  if (git(root, ['status', '--porcelain']).trim() !== '') {
    throw new CliError('The working tree has uncommitted changes. Commit or stash them first.');
  }
  git(root, ['fetch', '-q', 'origin', 'main']);
  git(root, ['switch', '-q', '--detach', 'origin/main']);

  const { openPullRequest, ...generateOptions } = options;
  let version: string;
  try {
    version = await nextOutpostVersion(root, generateOptions);
  } catch (error) {
    git(root, ['switch', '-q', '-']);
    throw error;
  }
  await generate(root, { ...generateOptions, version, dryRun: false });
  setVersion(root, version);

  const branch = `release/${version}`;
  const title = `Release ${version}`;
  git(root, ['switch', '-q', '-c', branch]);
  git(root, ['add', '-A', '--', ENTRY_DIR, CHANGELOG_PATH, BUILD_FILE]);
  git(root, ['commit', '-q', '-m', title]);
  git(root, ['push', '-q', '-u', 'origin', branch]);

  const body = releaseNotes(readFileSync(join(root, CHANGELOG_PATH), 'utf8'), version);
  return { version, branch, url: openPullRequest({ branch, title, body }) };
}

async function nextOutpostVersion(
  root: string,
  options: Omit<GenerateOptions, 'dryRun'>,
): Promise<string> {
  const { version } = await generate(root, { ...options, dryRun: true });
  if (version === undefined) {
    throw new CliError(
      'No pending changelog entries to release: every entry in .changelog/ is empty.',
    );
  }
  if (version === currentVersion(root)) {
    throw new CliError(
      `${version} is already the version in ${BUILD_FILE}. A release must change that line, ` +
        'or its build is not a release build and never publishes (ADR-0042).',
    );
  }
  return version;
}
