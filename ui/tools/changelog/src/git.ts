import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';

import { CliError } from './errors.ts';

export function git(root: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function addedTimestamps(root: string, dir: string): Map<string, number> {
  let output: string;
  try {
    output = git(root, [
      'log',
      '--diff-filter=A',
      '--no-renames',
      '--format=@%at',
      '--name-only',
      '--',
      dir,
    ]);
  } catch {
    return new Map();
  }

  const timestamps = new Map<string, number>();
  let current = 0;
  for (const line of output.split('\n')) {
    if (line.startsWith('@')) current = Number(line.slice(1));
    else if (line.trim() !== '' && !timestamps.has(posix.basename(line)))
      timestamps.set(posix.basename(line), current);
  }
  return timestamps;
}

export interface FileChange {
  status: string;
  path: string;
}

export function changesSince(root: string, base: string, paths: readonly string[]): FileChange[] {
  const output = git(root, [
    'diff',
    '--name-status',
    '--no-renames',
    `${base}...HEAD`,
    '--',
    ...paths,
  ]);
  return output
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [status = '', path = ''] = line.split('\t');
      return { status, path };
    });
}

export function isPublished(root: string, version: string): boolean {
  try {
    return git(root, ['ls-remote', '--tags', 'origin', `refs/tags/v${version}`]).trim() !== '';
  } catch (error) {
    throw new CliError(
      `Cannot tell whether ${version} was published: git ls-remote origin failed.\n${String(error)}`,
    );
  }
}

export function changesVersionLine(root: string, base: string, buildFile: string): boolean {
  const output = git(root, ['diff', '-U0', `${base}...HEAD`, '--', buildFile]);
  return /^\+version = '/m.test(output);
}
