const LINES_SHOWN = 30;
const LONGEST_LINE = 300;

function cut(line: string): string {
  return line.length > LONGEST_LINE ? `${line.slice(0, LONGEST_LINE)}…` : line;
}

export function failureExcerpt(log: string): string {
  const lines = log.trimEnd().split('\n');
  const firstError = lines.findIndex((line) => / ERROR /.test(line));
  const shown =
    firstError === -1
      ? lines.slice(-LINES_SHOWN)
      : lines.slice(firstError, firstError + LINES_SHOWN);
  return shown.map(cut).join('\n');
}
