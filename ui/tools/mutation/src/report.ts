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

function mutation(mutant: Pick<Mutant, 'mutatorName' | 'replacement'>): string {
  if (mutant.replacement === undefined) return mutant.mutatorName;
  const oneLine = mutant.replacement.replace(/\s+/g, ' ');
  return `${mutant.mutatorName} → ${shorten(oneLine, LONGEST_REPLACEMENT)}`;
}

function reach(
  mutant: Pick<Mutant, 'static' | 'coveredBy'>,
  testNames: ReadonlyMap<string, string>,
): string {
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

export function summarise(
  report: Report,
  directory: string,
  declarationAt: (path: string, line: number) => string,
): string[] {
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
  const describe = ({ path, location: { start }, ...mutant }: Located) =>
    `${label(mutant.status)} ${path}:${start.line}:${start.column} ${declarationAt(path, start.line)}: ${mutation(mutant)}${reach(mutant, testNames)}`;

  return [
    tally(mutants),
    '',
    ...(unkilled.length === 0 ? ['Every mutant was killed.'] : unkilled.map(describe)),
  ];
}
