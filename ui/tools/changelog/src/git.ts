import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';

function git(root: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Maps each file name under `dir` to the author time of the commit that last added it.
 * Files that were never committed are absent. Returns an empty map outside a git repository.
 */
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
    // `git log` lists newest first, so the first time we see a file is its most recent addition.
    else if (line.trim() !== '' && !timestamps.has(posix.basename(line)))
      timestamps.set(posix.basename(line), current);
  }
  return timestamps;
}

export type FileChange = { status: string; path: string };

/** Files under `paths` changed between the merge base of `base` and HEAD, with their `git diff` status letter. */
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
