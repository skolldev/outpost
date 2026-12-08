import { shorten } from './shorten.ts';

const LINES_SHOWN = 30;
const LONGEST_LINE = 300;

export function failureExcerpt(log: string): string {
  const lines = log.trimEnd().split('\n');
  const firstError = lines.findIndex((line) => / ERROR /.test(line));
  const shown =
    firstError === -1
      ? lines.slice(-LINES_SHOWN)
      : lines.slice(firstError, firstError + LINES_SHOWN);
  return shown.map((line) => shorten(line, LONGEST_LINE)).join('\n');
}

export function sourcesMatched(log: string): number {
  return Number(/ Found (\d+) of \d+ file\(s\) to be mutated/.exec(log)?.[1]);
}

const INITIAL_RUN_FAILED =
  / ERROR DryRunExecutor (One or more tests failed in the initial test run|Initial test run timed out)/;

export function initialRunFailed(log: string): boolean {
  return INITIAL_RUN_FAILED.test(log);
}

export function initialRunFailures(log: string): string[] {
  const lines = log.split('\n');
  const start = lines.findIndex((line) => / failed in the initial test run:/.test(line));
  if (start === -1) return [];
  const failures: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith('\t')) break;
    if (!line.startsWith('\t\t')) failures.push(line.trim());
  }
  return failures;
}
