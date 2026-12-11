import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type Mutant, notPlainlyKilled, type Position, type Report } from './report.ts';
import { Refused, type Target } from './scope.ts';

const CONTEXT = 200;

export interface Survivors {
  targets: Target[];
  patterns: string[];
  isOne: (path: string, mutant: Mutant) => boolean;
}

function identity(path: string, { mutatorName, replacement, location }: Mutant): string {
  const { start, end } = location;
  return JSON.stringify([
    path,
    start.line,
    start.column,
    end?.line,
    end?.column,
    mutatorName,
    replacement,
  ]);
}

function pattern(path: string, { location: { start, end } }: Mutant): string {
  if (end === undefined) return `${path}:${start.line}-${start.line}`;
  return `${path}:${start.line}:${start.column - 1}-${end.line}:${end.column - 1}`;
}

function offsetOf(text: string, { line, column }: Position): number {
  let offset = 0;
  for (let row = 1; row < line; row++) offset = text.indexOf('\n', offset) + 1;
  return offset + column - 1;
}

function positionOf(text: string, offset: number): Position {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  return { line, column: offset - before.lastIndexOf('\n') };
}

function sharedSuffix(one: string, other: string): number {
  let length = 0;
  while (length < CONTEXT && length < one.length && length < other.length) {
    if (one[one.length - 1 - length] !== other[other.length - 1 - length]) break;
    length++;
  }
  return length;
}

function sharedPrefix(one: string, other: string): number {
  let length = 0;
  while (length < CONTEXT && length < one.length && one[length] === other[length]) length++;
  return length;
}

function relocated(
  mutant: Mutant,
  was: string | undefined,
  now: string | undefined,
): Mutant | undefined {
  const { start, end } = mutant.location;
  if (was === undefined || now === undefined || end === undefined) return undefined;
  const from = offsetOf(was, start);
  const to = offsetOf(was, end);
  const planted = was.slice(from, to);
  if (planted === '') return undefined;
  const before = was.slice(0, from);
  const after = was.slice(to);
  let best: number | undefined;
  let bestScore = -1;
  let tied = false;
  for (let at = now.indexOf(planted); at !== -1; at = now.indexOf(planted, at + 1)) {
    const score =
      sharedSuffix(before, now.slice(0, at)) + sharedPrefix(after, now.slice(at + planted.length));
    if (score > bestScore) [best, bestScore, tied] = [at, score, false];
    else if (score === bestScore) tied = true;
  }
  if (best === undefined || tied) return undefined;
  return {
    ...mutant,
    location: { start: positionOf(now, best), end: positionOf(now, best + planted.length) },
  };
}

export function survivorsOfTheLastRun(directory: string, report: string, ui: string): Survivors {
  const file = join(directory, report);
  if (!existsSync(file)) {
    throw new Refused(
      `No earlier run to take survivors from at ${ui}/${report}: run pnpm mutate first.`,
    );
  }
  const last = JSON.parse(readFileSync(file, 'utf8')) as Report;
  const targets: Target[] = [];
  const patterns: string[] = [];
  const identities = new Set<string>();
  for (const [path, { mutants, source }] of Object.entries(last.files)) {
    const unkilled = mutants.filter(notPlainlyKilled);
    if (unkilled.length === 0) continue;
    const current = join(directory, path);
    const now = existsSync(current) ? readFileSync(current, 'utf8') : undefined;
    const unchanged = now !== undefined && (source === undefined || now === source);
    const found = unkilled.map((mutant) => (unchanged ? mutant : relocated(mutant, source, now)));
    const lost = found.filter((mutant) => mutant === undefined).length;
    if (lost > 0) {
      throw new Refused(
        `${ui}/${path} changed since the last run, and ${lost} of the mutants it left are no longer in it: run the full pnpm mutate command again.`,
      );
    }
    targets.push({
      path: `${ui}/${path}`,
      scope: `${unkilled.length} not killed in the last run`,
      lines: [],
    });
    for (const mutant of found as Mutant[]) {
      patterns.push(pattern(path, mutant));
      identities.add(identity(path, mutant));
    }
  }
  return {
    targets,
    patterns,
    isOne: (path, mutant) => identities.has(identity(path, mutant)),
  };
}
