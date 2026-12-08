import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type Mutant, notPlainlyKilled, type Report } from './report.ts';
import { Refused, type Target } from './scope.ts';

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
    if (
      !existsSync(current) ||
      (source !== undefined && readFileSync(current, 'utf8') !== source)
    ) {
      throw new Refused(
        `${ui}/${path} changed since the last run, so its mutants have moved: run the full pnpm mutate command again.`,
      );
    }
    targets.push({
      path: `${ui}/${path}`,
      scope: `${unkilled.length} not killed in the last run`,
      lines: [],
    });
    for (const mutant of unkilled) {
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
