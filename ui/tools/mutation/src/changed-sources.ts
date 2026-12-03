import { execFileSync } from 'node:child_process';

const APP = 'ui/src/app';

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function repositoryRoot(cwd: string): string {
  return git(cwd, ['rev-parse', '--show-toplevel']).trim();
}

function isAppSource(path: string): boolean {
  return path.endsWith('.ts') && !path.endsWith('.spec.ts') && !path.endsWith('.d.ts');
}

export class UnknownBase extends Error {}

function mergeBaseWith(root: string, base: string): string {
  try {
    return git(root, ['merge-base', base, 'HEAD']).trim();
  } catch {
    throw new UnknownBase(`Cannot find a merge base of ${base} and HEAD.`);
  }
}

export function changedAppSources(root: string, base: string): string[] {
  const mergeBase = mergeBaseWith(root, base);
  const changed = git(root, ['diff', '--name-only', '--diff-filter=AMR', mergeBase, '--', APP]);
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '--', APP]);
  return [...new Set(`${changed}\n${untracked}`.split('\n'))].filter(isAppSource).sort();
}

export type TouchedLines = ReadonlyMap<string, ReadonlySet<number> | 'all'>;

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

export function touchedLines(root: string, base: string): TouchedLines {
  const mergeBase = mergeBaseWith(root, base);
  const touched = new Map<string, Set<number> | 'all'>();
  let current: Set<number> | undefined;
  for (const line of git(root, ['diff', '-U0', mergeBase, '--', APP]).split('\n')) {
    if (line.startsWith('+++ ')) {
      current = new Set();
      touched.set(line.slice('+++ b/'.length), current);
      continue;
    }
    const hunk = HUNK.exec(line);
    if (hunk && current) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      for (let number = start; number < start + count; number++) current.add(number);
    }
  }
  for (const path of git(root, ['ls-files', '--others', '--exclude-standard', '--', APP]).split(
    '\n',
  )) {
    if (path) touched.set(path, 'all');
  }
  return touched;
}
