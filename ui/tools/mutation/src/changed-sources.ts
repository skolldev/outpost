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
