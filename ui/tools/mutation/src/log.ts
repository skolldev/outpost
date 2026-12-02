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
