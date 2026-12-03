import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { changedAppSources, repositoryRoot, touchedLines, UnknownBase } from './changed-sources.ts';
import { failureExcerpt, sourcesMatched } from './log.ts';
import { type Report, summarise } from './report.ts';
import { outputs, runStryker } from './stryker.ts';

const UI = 'ui';

function main(argv: string[]): void {
  if (argv.length > 1 || argv[0]?.startsWith('-')) {
    console.error('Usage: pnpm mutate [base-ref]');
    process.exitCode = 2;
    return;
  }
  const base = argv[0] ?? 'origin/main';
  const root = repositoryRoot(process.cwd());

  const sources = changedAppSources(root, base);
  if (sources.length === 0) {
    console.log(`No app sources changed against ${base}.`);
    return;
  }
  console.log(`Mutating: ${sources.join(' ')}\n`);

  const directory = join(root, UI);
  const { json, html, log } = outputs();
  const report = join(directory, json);
  rmSync(report, { force: true });
  const succeeded = runStryker(
    directory,
    sources.map((source) => source.slice(UI.length + 1)),
    join(directory, log),
  );
  const logged = readFileSync(join(directory, log), 'utf8');
  if (!succeeded) {
    console.error(`Stryker failed. Full log: ${UI}/${log}`);
    console.error(failureExcerpt(logged));
    process.exitCode = 1;
    return;
  }

  const matched = sourcesMatched(logged);
  if (matched !== sources.length) {
    console.error(
      `Stryker matched ${matched} of the ${sources.length} changed sources. Full log: ${UI}/${log}`,
    );
    process.exitCode = 1;
    return;
  }

  if (!existsSync(report)) {
    console.error(`Stryker wrote no report. Full log: ${UI}/${log}`);
    process.exitCode = 1;
    return;
  }

  const summary = summarise(
    JSON.parse(readFileSync(report, 'utf8')) as Report,
    UI,
    touchedLines(root, base),
  );
  if (summary.length === 0) {
    console.log('Stryker found nothing to mutate in the changed sources.');
    return;
  }
  for (const line of summary) console.log(line);
  console.log(`\nHTML report: ${UI}/${html}`);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UnknownBase)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
