import type { TouchedLines } from './changed-sources.ts';
import { shorten } from './shorten.ts';

export interface Mutant {
  status: string;
  mutatorName: string;
  replacement?: string;
  static?: boolean;
  coveredBy?: string[];
  location: { start: { line: number; column: number } };
}

export interface Report {
  files: Record<string, { mutants: Mutant[] }>;
  testFiles?: Record<string, { tests: { id: string; name: string }[] }>;
}

interface Located extends Mutant {
  path: string;
}

const LONGEST_REPLACEMENT = 80;

function label(status: string): string {
  return status.replace(/(?<=[a-z])(?=[A-Z])/g, '_').toUpperCase();
}

function tally(mutants: readonly Mutant[]): string {
  const counts = new Map<string, number>();
  for (const mutant of mutants) {
    counts.set(label(mutant.status), (counts.get(label(mutant.status)) ?? 0) + 1);
  }
  return [...counts]
    .sort(([one], [other]) => one.localeCompare(other))
    .map(([status, count]) => `${count} ${status}`)
    .join(', ');
}

function mutation(mutant: Mutant): string {
  if (mutant.replacement === undefined) return mutant.mutatorName;
  const oneLine = mutant.replacement.replace(/\s+/g, ' ');
  return `${mutant.mutatorName} → ${shorten(oneLine, LONGEST_REPLACEMENT)}`;
}

function reach(mutant: Mutant, testNames: ReadonlyMap<string, string>): string {
  if (mutant.static) return ' (static: every test ran)';
  const [first] = mutant.coveredBy ?? [];
  if (first === undefined) return '';
  return ` (tests reaching it: ${mutant.coveredBy?.length}, e.g. ${testNames.get(first) ?? first})`;
}

function byPosition(one: Located, other: Located): number {
  return (
    one.path.localeCompare(other.path) ||
    one.location.start.line - other.location.start.line ||
    one.location.start.column - other.location.start.column
  );
}

function onTouchedLine(mutant: Located, touched: TouchedLines): boolean {
  const lines = touched.get(mutant.path);
  return lines === 'all' || (lines?.has(mutant.location.start.line) ?? false);
}

export function summarise(report: Report, directory: string, touched: TouchedLines): string[] {
  const mutants = Object.entries(report.files).flatMap(([path, file]) =>
    file.mutants
      .filter((mutant) => mutant.status !== 'Ignored')
      .map((mutant): Located => ({ ...mutant, path: `${directory}/${path}` })),
  );
  const testNames = new Map(
    Object.values(report.testFiles ?? {}).flatMap((file) =>
      file.tests.map((test) => [test.id, test.name] as const),
    ),
  );

  if (mutants.length === 0) return [];

  const unkilled = mutants.filter((mutant) => mutant.status !== 'Killed').sort(byPosition);
  if (unkilled.length === 0) return [tally(mutants), '', 'Every mutant was killed.'];

  const describe = (mutant: Located) =>
    `${label(mutant.status)} ${mutant.path}:${mutant.location.start.line}:${mutant.location.start.column} ${mutation(mutant)}${reach(mutant, testNames)}`;
  const onTouched = unkilled.filter((mutant) => onTouchedLine(mutant, touched));
  const elsewhere = unkilled.filter((mutant) => !onTouchedLine(mutant, touched));

  return [
    tally(mutants),
    '',
    ...(onTouched.length === 0
      ? ['Every mutant on a line the diff touched was killed.']
      : ['On lines the diff touched:', ...onTouched.map(describe)]),
    ...(elsewhere.length === 0
      ? []
      : ['', 'On lines the diff did not touch:', ...elsewhere.map(describe)]),
  ];
}
