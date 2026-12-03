import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { failureExcerpt, sourcesMatched } from './log.ts';
import { labelAt, type Outline, outline } from './outline.ts';
import { type Report, summarise } from './report.ts';
import {
  changedAgainst,
  namedFiles,
  Refused,
  repositoryRoot,
  type Target,
  UnknownBase,
} from './scope.ts';
import { outputs, runStryker } from './stryker.ts';

const UI = 'ui';
const USAGE = 'Usage: pnpm mutate [base-ref]\n       pnpm mutate --file <path>[,<path>...]';

type Arguments = { base: string } | { files: string[] };

function parse(argv: string[]): Arguments {
  const [first, second, ...rest] = argv;
  if (first === '--file' && second !== undefined && rest.length === 0) {
    return { files: second.split(',') };
  }
  if (first?.startsWith('-') || second !== undefined) throw new Refused(USAGE);
  return { base: first ?? 'origin/main' };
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
          ? `Nothing to mutate against ${base}: the diff changed only imports, types, class decorators and blank lines, or removed whole declarations.`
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

function main(argv: string[]): void {
  const args = parse(argv);
  const root = repositoryRoot(process.cwd());
  const targets =
    'files' in args ? namedFiles(root, process.cwd(), args.files) : changed(root, args.base);
  if (targets.length === 0) return;
  console.log(`Mutating: ${targets.map(({ path, scope }) => `${path} (${scope})`).join(', ')}\n`);

  const directory = join(root, UI);
  const { json, html, log } = outputs();
  const report = join(directory, json);
  rmSync(report, { force: true });
  const succeeded = runStryker(directory, mutatePatterns(targets), join(directory, log));
  const logged = readFileSync(join(directory, log), 'utf8');
  if (!succeeded) {
    console.error(`Stryker failed. Full log: ${UI}/${log}`);
    console.error(failureExcerpt(logged));
    process.exitCode = 1;
    return;
  }

  const matched = sourcesMatched(logged);
  if (matched !== targets.length) {
    console.error(
      `Stryker matched ${matched} of the ${targets.length} sources in scope. Full log: ${UI}/${log}`,
    );
    process.exitCode = 1;
    return;
  }

  if (!existsSync(report)) {
    console.error(`Stryker wrote no report. Full log: ${UI}/${log}`);
    process.exitCode = 1;
    return;
  }

  const mutated = JSON.parse(readFileSync(report, 'utf8')) as Report;
  const stray = firstMutantOutsideScope(mutated, targets);
  if (stray !== undefined) {
    console.error(
      `Stryker mutated ${stray}, outside the scope it was given. Full log: ${UI}/${log}`,
    );
    process.exitCode = 1;
    return;
  }

  const outlines = new Map<string, Outline>();
  const outlineOf = (path: string): Outline => {
    const known = outlines.get(path) ?? outline(path, readFileSync(join(root, path), 'utf8'));
    outlines.set(path, known);
    return known;
  };
  const summary = summarise(mutated, UI, (path, line) => labelAt(outlineOf(path), line));
  if (summary.length === 0) {
    console.log('Stryker found nothing to mutate in the code in scope.');
    return;
  }
  for (const line of summary) console.log(line);
  console.log(`\nHTML report: ${UI}/${html}`);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  if (error instanceof Refused) {
    console.error(error.message);
    process.exitCode = 2;
  } else if (error instanceof UnknownBase) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
