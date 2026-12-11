import { shorten } from './shorten.ts';

export interface Mutant {
  status: string;
  mutatorName: string;
  replacement?: string;
  static?: boolean;
  coveredBy?: string[];
  killedBy?: string[];
  statusReason?: string;
  location: { start: Position; end?: Position };
}

export interface Position {
  line: number;
  column: number;
}

export interface Report {
  files: Record<string, { mutants: Mutant[]; source?: string }>;
  testFiles?: Record<string, { tests: { id: string; name: string }[] }>;
}

interface Located extends Mutant {
  path: string;
}

const LONGEST_REPLACEMENT = 80;
const LONGEST_REASON = 160;

export function notPlainlyKilled(mutant: Pick<Mutant, 'status' | 'killedBy'>): boolean {
  if (mutant.status === 'Ignored') return false;
  return mutant.status !== 'Killed' || (mutant.killedBy ?? []).length === 0;
}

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

interface Test {
  name: string;
  spec?: string;
}

function reach(
  mutant: Pick<Mutant, 'static' | 'coveredBy'>,
  tests: ReadonlyMap<string, Test>,
): string {
  if (mutant.static) return ' (static: every test ran)';
  const [first] = mutant.coveredBy ?? [];
  if (first === undefined) return '';
  return ` (tests reaching it: ${mutant.coveredBy?.length}, e.g. ${tests.get(first)?.name ?? first})`;
}

function reason(mutant: Pick<Mutant, 'statusReason'>): string | undefined {
  const oneLine = mutant.statusReason?.replace(/\s+/g, ' ').trim();
  return oneLine ? shorten(oneLine, LONGEST_REASON) : undefined;
}

function killer(
  mutant: Pick<Mutant, 'killedBy' | 'statusReason'>,
  tests: ReadonlyMap<string, Test>,
): string {
  const killers = mutant.killedBy ?? [];
  if (killers.length === 0) {
    const why = reason(mutant);
    return ` (no test failed on it${why === undefined ? '' : `: ${why}`})`;
  }
  const names = killers.map((id) => {
    const test = tests.get(id);
    if (test === undefined) return id;
    return `${test.spec === undefined ? '' : `${test.spec}: `}${test.name}`;
  });
  return names.length === 1
    ? ` (killed by ${names[0]})`
    : ` (killed by ${names.length} tests: ${names.join('; ')})`;
}

function verdict(mutant: Located, tests: ReadonlyMap<string, Test>): string {
  if (mutant.status === 'Killed') return killer(mutant, tests);
  const why = mutant.status === 'RuntimeError' ? reason(mutant) : undefined;
  return `${reach(mutant, tests)}${why === undefined ? '' : ` (${why})`}`;
}

function byPosition(one: Located, other: Located): number {
  return (
    one.path.localeCompare(other.path) ||
    one.location.start.line - other.location.start.line ||
    one.location.start.column - other.location.start.column
  );
}

export interface Source {
  rerun?: boolean;
  declarationAt: (path: string, line: number) => string;
  hasChangedLines: boolean;
  onAChangedLine: (path: string, line: number) => boolean;
  specBuiltAs: (testFile: string) => string | undefined;
}

export function summarise(report: Report, directory: string, source: Source): string[] {
  const mutants = Object.entries(report.files)
    .flatMap(([path, file]) =>
      file.mutants
        .filter((mutant) => mutant.status !== 'Ignored')
        .map((mutant): Located => ({ ...mutant, path: `${directory}/${path}` })),
    )
    .sort(byPosition);
  const tests = new Map(
    Object.entries(report.testFiles ?? {}).flatMap(([testFile, file]) =>
      file.tests.map(
        (test) => [test.id, { name: test.name, spec: source.specBuiltAs(testFile) }] as const,
      ),
    ),
  );

  if (mutants.length === 0) return [];

  const describe = ({ path, location: { start }, ...mutant }: Located) =>
    `${label(mutant.status)} ${path}:${start.line}:${start.column} ${source.declarationAt(path, start.line)}: ${mutation(mutant)}${verdict({ path, location: { start }, ...mutant }, tests)}`;
  const onAChangedLine = (mutant: Located) =>
    source.onAChangedLine(mutant.path, mutant.location.start.line);
  const changed = mutants.filter(onAChangedLine);
  const rest = mutants.filter((mutant) => !onAChangedLine(mutant));
  const restUnkilled = rest.filter(notPlainlyKilled);

  if (source.rerun) {
    return [
      `Not killed in the last run, run again: ${tally(mutants)}`,
      '',
      ...mutants.map(describe),
    ];
  }

  const groups: string[][] = [];
  if (source.hasChangedLines) {
    groups.push(
      changed.length === 0
        ? ['Changed lines, must be killed: no mutants.']
        : [`Changed lines, must be killed: ${tally(changed)}`, '', ...changed.map(describe)],
    );
  }
  if (rest.length > 0) {
    groups.push([
      `Outside changed lines, a baseline question: ${tally(rest)}`,
      '',
      ...(restUnkilled.length === 0 ? ['Every mutant was killed.'] : restUnkilled.map(describe)),
    ]);
  }
  return groups.flatMap((group, index) => (index === 0 ? group : ['', ...group]));
}
