import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { changedAppSources, repositoryRoot, UnknownBase } from './changed-sources.ts';
import { failureExcerpt } from './log.ts';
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

  const ui = join(root, UI);
  const { json, html, log } = outputs();
  rmSync(join(ui, json), { force: true });
  const succeeded = runStryker(
    ui,
    sources.map((source) => source.slice(UI.length + 1)),
    log,
  );
  if (!succeeded) {
    console.error(`Stryker failed. Full log: ${UI}/${log}`);
    console.error(failureExcerpt(readFileSync(join(ui, log), 'utf8')));
    process.exitCode = 1;
    return;
  }

  if (!existsSync(join(ui, json))) {
    console.error(`Stryker wrote no report. Full log: ${UI}/${log}`);
    process.exitCode = 1;
    return;
  }

  const report = JSON.parse(readFileSync(join(ui, json), 'utf8')) as Report;
  const summary = summarise(report, UI);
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
