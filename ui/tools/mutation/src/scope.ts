import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

import {
  type Declaration,
  declarationAt,
  inAClassHeader,
  type LineRange,
  type Outline,
  outline,
} from './outline.ts';

const APP = 'ui/src/app';
const SPEC = '.spec.ts';

export interface Target {
  path: string;
  scope: string;
  lines: readonly LineRange[];
  changed?: readonly LineRange[];
}

const EVERY_LINE: readonly LineRange[] = [{ first: 1, last: Number.MAX_SAFE_INTEGER }];

export class UnknownBase extends Error {}

export class Refused extends Error {}

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function gitLines(root: string, args: string[]): string[] {
  return git(root, args)
    .split('\n')
    .filter((line) => line !== '');
}

export function repositoryRoot(cwd: string): string {
  return git(cwd, ['rev-parse', '--show-toplevel']).trim();
}

function isAppSource(path: string): boolean {
  return path.endsWith('.ts') && !path.endsWith(SPEC) && !path.endsWith('.d.ts');
}

function wholeFile(path: string, why?: string): Target {
  return { path, scope: why === undefined ? 'whole file' : `whole file: ${why}`, lines: [] };
}

function mergeBaseWith(root: string, base: string): string {
  try {
    return git(root, ['merge-base', base, 'HEAD']).trim();
  } catch {
    throw new UnknownBase(`Cannot find a merge base of ${base} and HEAD.`);
  }
}

interface ChangedLines {
  removedFromTheOldSource: number[];
  addedInTheNewSource: number[];
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function span(start: string | undefined, count: string | undefined): number[] {
  const length = count === undefined ? 1 : Number(count);
  return Array.from({ length }, (_, index) => Number(start) + index);
}

function changedLines(diff: string): ChangedLines {
  const changed: ChangedLines = { removedFromTheOldSource: [], addedInTheNewSource: [] };
  for (const line of diff.split('\n')) {
    const hunk = HUNK.exec(line);
    if (!hunk) continue;
    changed.removedFromTheOldSource.push(...span(hunk[1], hunk[2]));
    changed.addedInTheNewSource.push(...span(hunk[3], hunk[4]));
  }
  return changed;
}

interface Source {
  outline: Outline;
  isBlank: (line: number) => boolean;
}

function source(path: string, text: string): Source {
  const lines = text.split('\n');
  return { outline: outline(path, text), isBlank: (line) => (lines[line - 1] ?? '').trim() === '' };
}

function declarationsLeftByRemovals(now: Source, before: Source, changed: ChangedLines) {
  return changed.removedFromTheOldSource.flatMap((line) => {
    const removedFrom = before.isBlank(line) ? undefined : declarationAt(before.outline, line);
    if (!removedFrom || removedFrom.kind === 'inert') return [];
    return now.outline.declarations.filter(
      (declaration) => declaration.kind !== 'inert' && declaration.label === removedFrom.label,
    );
  });
}

function linesChanged(now: Source, before: Source, changed: ChangedLines): LineRange[] {
  const added = changed.addedInTheNewSource.filter((line) => !now.isBlank(line));
  const changedOnlyByRemovals = new Set(declarationsLeftByRemovals(now, before, changed));
  for (const line of added) {
    const declaration = declarationAt(now.outline, line);
    if (declaration) changedOnlyByRemovals.delete(declaration);
  }
  return [
    ...added.map((line) => ({ first: line, last: line })),
    ...[...changedOnlyByRemovals].map((declaration) => declaration.lines),
  ];
}

function touched(path: string, now: Source, before: Source, changed: ChangedLines): Target[] {
  const inScope = new Set<Declaration>();
  const read = new Set<string>();
  let headerChange: string | undefined;
  const touch = (declaration: Declaration) => {
    if (declaration.kind === 'inert') return;
    inScope.add(declaration);
    if (declaration.kind === 'data') declaration.keys.forEach((key) => read.add(key));
  };

  for (const line of changed.addedInTheNewSource) {
    if (now.isBlank(line)) continue;
    const declaration = declarationAt(now.outline, line);
    if (declaration) touch(declaration);
    else if (inAClassHeader(now.outline, line))
      headerChange ??= `line ${line} is in a class header`;
  }
  for (const line of changed.removedFromTheOldSource) {
    if (before.isBlank(line)) continue;
    const removedFrom = declarationAt(before.outline, line);
    if (!removedFrom) {
      if (inAClassHeader(before.outline, line)) headerChange ??= 'a class header line was removed';
      continue;
    }
    if (removedFrom.kind === 'inert') continue;
    const stillThere = now.outline.declarations.filter(
      (declaration) => declaration.kind !== 'inert' && declaration.label === removedFrom.label,
    );
    stillThere.forEach(touch);
    if (stillThere.length === 0) removedFrom.keys.forEach((key) => read.add(key));
  }

  const lines = linesChanged(now, before, changed);
  if (headerChange !== undefined) return [{ ...wholeFile(path, headerChange), changed: lines }];
  const readersOutOfScope = () =>
    now.outline.declarations.filter(
      (declaration) =>
        declaration.kind !== 'inert' &&
        !inScope.has(declaration) &&
        [...read].some((key) => declaration.reads.has(key)),
    );
  for (let readers = readersOutOfScope(); readers.length > 0; readers = readersOutOfScope()) {
    readers.forEach(touch);
  }
  const scope = now.outline.declarations.filter((declaration) => inScope.has(declaration));
  if (scope.length === 0) return [];
  return [
    {
      path,
      scope: [...new Set(scope.map((declaration) => declaration.label))].join(', '),
      lines: scope.map((declaration) => declaration.lines),
      changed: lines,
    },
  ];
}

export interface Changed {
  targets: Target[];
  sourcesChanged: boolean;
  specsChanged: boolean;
  specsNamedAfterNoSource: string[];
}

export function changedAgainst(root: string, base: string): Changed {
  const mergeBase = mergeBaseWith(root, base);
  const untracked = gitLines(root, ['ls-files', '--others', '--exclude-standard', '--', APP]);
  const status = new Map<string, string>(untracked.map((path) => [path, 'A']));
  const renamedFrom = new Map<string, string>();
  for (const line of gitLines(root, [
    'diff',
    '--name-status',
    '--diff-filter=AMR',
    mergeBase,
    '--',
    APP,
  ])) {
    const fields = line.split('\t');
    const path = fields.at(-1) ?? '';
    status.set(path, (fields[0] ?? '').charAt(0));
    if (fields.length === 3) renamedFrom.set(path, fields[1] ?? '');
  }
  const sources = [...status.keys()].filter(isAppSource).sort();

  const targets = sources.flatMap((path) => {
    if (status.get(path) === 'A') return [{ ...wholeFile(path, 'new file'), changed: EVERY_LINE }];
    const before = renamedFrom.get(path) ?? path;
    const now = source(path, readFileSync(join(root, path), 'utf8'));
    const old = source(before, git(root, ['show', `${mergeBase}:${before}`]));
    const changed = changedLines(
      git(root, ['diff', '-U0', '-M', '--no-color', mergeBase, '--', before, path]),
    );
    if (status.get(path) === 'R') {
      return [{ ...wholeFile(path, 'renamed file'), changed: linesChanged(now, old, changed) }];
    }
    return touched(path, now, old, changed);
  });
  if (targets.length > 0) {
    return { targets, sourcesChanged: true, specsChanged: false, specsNamedAfterNoSource: [] };
  }

  const specs = [
    ...new Set([
      ...gitLines(root, ['diff', '--name-only', '--diff-filter=AMRD', mergeBase, '--', APP]),
      ...untracked,
    ]),
  ]
    .filter((path) => path.endsWith(SPEC))
    .sort();
  const pinned = (spec: string) => `${spec.slice(0, -SPEC.length)}.ts`;
  const namedAfterASource = (spec: string) => existsSync(join(root, pinned(spec)));
  return {
    targets: [...new Set(specs.filter(namedAfterASource).map(pinned))].map((path) =>
      wholeFile(path, 'its spec changed'),
    ),
    sourcesChanged: sources.length > 0,
    specsChanged: specs.length > 0,
    specsNamedAfterNoSource: specs.filter((spec) => !namedAfterASource(spec)),
  };
}

export function namedFiles(root: string, cwd: string, names: readonly string[]): Target[] {
  const paths = names.map((name) => {
    const path = [cwd, root]
      .map((from) => relative(root, resolve(from, name)).split(sep).join('/'))
      .find(
        (candidate) =>
          candidate.startsWith(`${APP}/`) &&
          isAppSource(candidate) &&
          statSync(join(root, candidate), { throwIfNoEntry: false })?.isFile(),
      );
    if (path === undefined) {
      throw new Refused(`No app source at ${name}: --file takes non-spec .ts files under ${APP}.`);
    }
    return path;
  });
  return [...new Set(paths)].map((path) => wholeFile(path));
}
