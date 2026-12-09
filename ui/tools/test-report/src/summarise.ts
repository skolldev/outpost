export interface AssertionResult {
  readonly fullName: string;
  readonly status: string;
  readonly failureMessages: readonly string[];
}

export interface FileResult {
  readonly name: string;
  readonly status: string;
  readonly message: string;
  readonly assertionResults: readonly AssertionResult[];
}

export interface JsonReport {
  readonly numTotalTests: number;
  readonly numFailedTests: number;
  readonly testResults: readonly FileResult[];
}

const ANSI = new RegExp(String.raw`\u001b\[[0-9;]*m`, 'g');
const MESSAGE_LINES = 8;
const LINE_WIDTH = 200;
const CONSOLE_LINES = 200;
const CONSOLE_HEADER = /^(?:stdout|stderr) \| [^>]+ > (.+)$/;
const REPORTER_LINE = /^\s*(?:[❯✓×↓]\s|⎯|Test Files|Tests\s)/;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}

function relative(path: string, root: string): string {
  return path.startsWith(root) ? path.slice(root.length) : path;
}

function headline(failure: string): string[] {
  const kept: string[] = [];
  for (const line of stripAnsi(failure).split('\n')) {
    if (/^\s+at /.test(line) || line.startsWith('Ignored nodes:') || /^\s*</.test(line)) break;
    if (line.trim() === '') continue;
    kept.push(line.slice(0, LINE_WIDTH));
    if (kept.length === MESSAGE_LINES) break;
  }
  return kept;
}

function appFrame(failure: string, root: string): string | null {
  for (const line of failure.split('\n')) {
    const at = /^\s+at (?:.*\()?(?:file:\/\/)?([^()\s]+:\d+:\d+)\)?$/.exec(line);
    const location = at?.[1];
    if (location?.startsWith(`${root}src/`) || location?.startsWith(`${root}libs/`)) {
      return relative(location, root);
    }
  }
  return null;
}

export function consoleByTest(output: string): Map<string, string[]> {
  const written = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of stripAnsi(output).split('\n')) {
    const header = CONSOLE_HEADER.exec(line);
    if (header || REPORTER_LINE.test(line)) {
      if (current) dropTrailingBlanks(current);
      current = null;
    }
    const titles = header?.[1];
    if (titles) {
      const name = titles.split(' > ').join(' ');
      current = written.get(name) ?? [];
      written.set(name, current);
    } else {
      current?.push(line);
    }
  }
  for (const [name, lines] of written) written.set(name, capped(dropTrailingBlanks(lines)));
  return written;
}

function dropTrailingBlanks(lines: string[]): string[] {
  while (lines.length > 0 && lines.at(-1)?.trim() === '') lines.pop();
  return lines;
}

function capped(lines: string[]): string[] {
  if (lines.length <= CONSOLE_LINES) return lines;
  const shown = lines.slice(0, CONSOLE_LINES - 1);
  return [...shown, `… ${lines.length - shown.length} more console lines in ui/tmp/test.log`];
}

export function summarise(
  report: JsonReport,
  root: string,
  written: ReadonlyMap<string, readonly string[]> = new Map(),
): string[] {
  const out: string[] = [];
  for (const file of report.testResults) {
    const path = relative(file.name, root);
    const failed = file.assertionResults.filter((test) => test.status === 'failed');
    if (file.status === 'failed' && failed.length === 0 && file.message) {
      out.push(path, ...headline(file.message).map((line) => `  ${line}`), '');
    }
    for (const test of failed) {
      const failure = test.failureMessages[0] ?? '';
      out.push(`${path} > ${test.fullName}`, ...headline(failure).map((line) => `  ${line}`));
      const frame = appFrame(failure, root);
      if (frame) out.push(`  at ${frame}`);
      const logged = written.get(test.fullName) ?? [];
      if (logged.length > 0) out.push('  console:', ...logged.map((line) => `    ${line}`));
      out.push('');
    }
  }
  return out;
}
