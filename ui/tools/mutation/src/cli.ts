import { copyFileSync, existsSync, globSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, posix } from 'node:path';

import { acquire, Busy } from './lock.ts';
import { failureExcerpt, initialRunFailed, initialRunFailures, sourcesMatched } from './log.ts';
import { type LineRange, labelAt, type Outline, outline } from './outline.ts';
import { type Mutant, type Report, summarise } from './report.ts';
import {
  changedAgainst,
  namedFiles,
  Refused,
  repositoryRoot,
  type Target,
  UnknownBase,
} from './scope.ts';
import { outputs, runStryker } from './stryker.ts';
import { survivorsOfTheLastRun } from './survivors.ts';

const UI = 'ui';
const USAGE = [
  'Usage: pnpm mutate [base-ref] [--only <path>[,<path>...]] [--every-killer]',
  '       pnpm mutate --file <path>[,<path>...] [--every-killer]',
  '       pnpm mutate --survivors [--every-killer]',
].join('\n');

type Scope = { base: string; only?: string[] } | { files: string[] } | { survivors: true };

interface Arguments {
  scope: Scope;
  everyKiller: boolean;
}

function parse(argv: string[]): Arguments {
  let base: string | undefined;
  let only: string[] | undefined;
  let files: string[] | undefined;
  let survivors = false;
  let everyKiller = false;
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index] as string;
    const value = argv[index + 1];
    if (argument === '--every-killer') everyKiller = true;
    else if (argument === '--survivors') survivors = true;
    else if ((argument === '--file' || argument === '--only') && value !== undefined) {
      if (argument === '--file') files = value.split(',');
      else only = value.split(',');
      index++;
    } else if (argument.startsWith('-') || base !== undefined) throw new Refused(USAGE);
    else base = argument;
  }
  const scopes = [files !== undefined, survivors, base !== undefined || only !== undefined];
  if (scopes.filter(Boolean).length > 1) throw new Refused(USAGE);
  const scope: Scope =
    files !== undefined
      ? { files }
      : survivors
        ? { survivors: true }
        : { base: base ?? 'origin/main', ...(only === undefined ? {} : { only }) };
  return { scope, everyKiller };
}

function onlyThose(
  root: string,
  targets: Target[],
  names: readonly string[],
  base: string,
): Target[] {
  const wanted = new Set(namedFiles(root, process.cwd(), names).map(({ path }) => path));
  const unchanged = [...wanted].filter((path) => !targets.some((target) => target.path === path));
  if (unchanged.length > 0) {
    throw new Refused(
      `--only names ${unchanged.join(', ')}, which has nothing to mutate against ${base}.`,
    );
  }
  return targets.filter(({ path }) => wanted.has(path));
}

function changed(root: string, base: string): Target[] {
  const { targets, sourcesChanged, specsChanged, specsNamedAfterNoSource } = changedAgainst(
    root,
    base,
  );
  const unnamed = specsNamedAfterNoSource.join(', ');
  if (!specsChanged) {
    if (targets.length === 0) {
      console.log(
        sourcesChanged
          ? `Nothing to mutate against ${base}: the diff changed only imports, types, class decorators and blank lines, moved code, or removed whole declarations.`
          : `No app sources changed against ${base}.`,
      );
    }
  } else if (targets.length === 0) {
    console.log(
      `Only specs changed against ${base}, and they (${unnamed}) are named after no source: pass the file they pin with --file.`,
    );
  } else {
    console.log(`Only specs changed against ${base}: mutating the sources they are named after.`);
    if (unnamed !== '') {
      console.log(
        `Changed specs named after no source: ${unnamed}. Pass the file they pin with --file.`,
      );
    }
  }
  return targets;
}

function mutatePatterns(targets: readonly Target[]): string[] {
  return targets.flatMap(({ path, lines }) => {
    const underUi = path.slice(UI.length + 1);
    return lines.length === 0
      ? [underUi]
      : lines.map(({ first, last }) => `${underUi}:${first}-${last}`);
  });
}

function firstMutantOutsideScope(report: Report, targets: readonly Target[]): string | undefined {
  for (const { path, lines } of targets) {
    if (lines.length === 0) continue;
    const stray = report.files[path.slice(UI.length + 1)]?.mutants.find(
      ({ location: { start } }) =>
        !lines.some(({ first, last }) => first <= start.line && start.line <= last),
    );
    if (stray) return `${path}:${stray.location.start.line}`;
  }
  return undefined;
}

function specsByBuiltName(directory: string): Map<string, string> {
  return new Map(
    globSync('src/**/*.spec.ts', { cwd: directory }).map((spec) => {
      const underSrc = spec.split('\\').join('/').slice('src/'.length, -'.spec.ts'.length);
      return [`spec-${underSrc.split('/').join('-')}.js`, `${UI}/src/${underSrc}.spec.ts`];
    }),
  );
}

interface Plan {
  targets: readonly Target[];
  patterns: string[];
  rerunOf?: (path: string, mutant: Mutant) => boolean;
}

function plan(root: string, directory: string, scope: Scope): Plan | undefined {
  if ('survivors' in scope) {
    const { targets, patterns, isOne } = survivorsOfTheLastRun(directory, outputs().json, UI);
    if (targets.length === 0) {
      console.log('The last run left no mutant unkilled: nothing to run again.');
      return undefined;
    }
    return { targets, patterns, rerunOf: isOne };
  }
  const found =
    'files' in scope ? namedFiles(root, process.cwd(), scope.files) : changed(root, scope.base);
  const targets =
    'base' in scope && scope.only !== undefined && found.length > 0
      ? onlyThose(root, found, scope.only, scope.base)
      : found;
  if (targets.length === 0) return undefined;
  return { targets, patterns: mutatePatterns(targets) };
}

function main(argv: string[]): void {
  const { scope, everyKiller } = parse(argv);
  const root = repositoryRoot(process.cwd());
  const directory = join(root, UI);
  const release = acquire(join(directory, posix.dirname(outputs().json), 'run.lock'));
  try {
    rmSync(join(directory, reportText()), { force: true });
    const planned = plan(root, directory, scope);
    if (planned !== undefined) {
      try {
        run(root, directory, planned, everyKiller);
      } finally {
        writeFileSync(join(directory, reportText()), transcript.join(''));
      }
    }
  } finally {
    release();
  }
}

const transcript: string[] = [];

function say(text: string): void {
  console.log(text);
  transcript.push(`${text}\n`);
}

function complain(text: string): void {
  console.error(text);
  transcript.push(`${text}\n`);
}

function reportText(): string {
  return posix.join(posix.dirname(outputs().json), 'report.txt');
}

function runStrykerRetryingABusyStart(
  directory: string,
  patterns: readonly string[],
  log: string,
  everyKiller: boolean,
): { succeeded: boolean; logged: string } {
  const attempt = () => {
    const succeeded = runStryker(directory, patterns, join(directory, log), everyKiller);
    return { succeeded, logged: readFileSync(join(directory, log), 'utf8') };
  };
  const first = attempt();
  if (first.succeeded || !initialRunFailed(first.logged)) return first;
  const firstLog = log.replace(/\.log$/, '.first-attempt.log');
  copyFileSync(join(directory, log), join(directory, firstLog));
  const failures = initialRunFailures(first.logged);
  say(
    `Stryker's initial test run failed${failures.length === 0 ? '' : `: ${failures.join('; ')}`}. ` +
      `Running it once more, since a busy machine can fail a slow spec. First log: ${UI}/${firstLog}\n`,
  );
  return attempt();
}

function run(root: string, directory: string, planned: Plan, everyKiller: boolean): void {
  const { targets, patterns, rerunOf } = planned;
  say(`Mutating: ${targets.map(({ path, scope }) => `${path} (${scope})`).join(', ')}\n`);

  const { json, html, log } = outputs();
  const report = join(directory, json);
  rmSync(report, { force: true });
  const { succeeded, logged } = runStrykerRetryingABusyStart(directory, patterns, log, everyKiller);
  if (!succeeded) {
    complain(`Stryker failed. Full log: ${UI}/${log}`);
    complain(failureExcerpt(logged));
    process.exitCode = 1;
    return;
  }

  const matched = sourcesMatched(logged);
  if (matched !== targets.length) {
    complain(
      `Stryker matched ${matched} of the ${targets.length} sources in scope. Full log: ${UI}/${log}`,
    );
    process.exitCode = 1;
    return;
  }

  if (!existsSync(report)) {
    complain(`Stryker wrote no report. Full log: ${UI}/${log}`);
    process.exitCode = 1;
    return;
  }

  const written = JSON.parse(readFileSync(report, 'utf8')) as Report;
  const mutated: Report =
    rerunOf === undefined
      ? written
      : {
          ...written,
          files: Object.fromEntries(
            Object.entries(written.files).map(([path, file]) => [
              path,
              { ...file, mutants: file.mutants.filter((mutant) => rerunOf(path, mutant)) },
            ]),
          ),
        };
  const rerunFound = Object.values(mutated.files).reduce(
    (count, file) => count + file.mutants.length,
    0,
  );
  if (rerunOf !== undefined && rerunFound !== patterns.length) {
    complain(
      `Stryker ran ${rerunFound} of the ${patterns.length} mutants the last run left. Full log: ${UI}/${log}`,
    );
    process.exitCode = 1;
    return;
  }
  const stray = firstMutantOutsideScope(mutated, targets);
  if (stray !== undefined) {
    complain(`Stryker mutated ${stray}, outside the scope it was given. Full log: ${UI}/${log}`);
    process.exitCode = 1;
    return;
  }

  const outlines = new Map<string, Outline>();
  const outlineOf = (path: string): Outline => {
    const known = outlines.get(path) ?? outline(path, readFileSync(join(root, path), 'utf8'));
    outlines.set(path, known);
    return known;
  };
  const changedLines = new Map<string, readonly LineRange[]>(
    targets.flatMap(({ path, changed: lines }) => (lines === undefined ? [] : [[path, lines]])),
  );
  const specs = specsByBuiltName(directory);
  const summary = summarise(mutated, UI, {
    rerun: rerunOf !== undefined,
    declarationAt: (path, line) => labelAt(outlineOf(path), line),
    hasChangedLines: changedLines.size > 0,
    onAChangedLine: (path, line) =>
      (changedLines.get(path) ?? []).some(({ first, last }) => first <= line && line <= last),
    specBuiltAs: (testFile) => specs.get(basename(testFile)),
  });
  if (summary.length === 0) {
    say('Stryker found nothing to mutate in the code in scope.');
    return;
  }
  for (const line of summary) say(line);
  say(`\nHTML report: ${UI}/${html}`);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  if (error instanceof Refused || error instanceof Busy) {
    console.error(error.message);
    process.exitCode = 2;
  } else if (error instanceof UnknownBase) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
