import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { consoleByTest, stripAnsi, summarise, type JsonReport } from './summarise.ts';

const UI = fileURLToPath(new URL('../../../', import.meta.url));
const REPORT = join(UI, 'tmp', 'test-report.json');
const LOG = join(UI, 'tmp', 'test.log');

mkdirSync(join(UI, 'tmp'), { recursive: true });
rmSync(REPORT, { force: true });

const args = [
  'ng',
  'test',
  '--watch=false',
  '--reporters=json',
  '--reporters=default',
  `--output-file=${REPORT}`,
];
const run = spawnSync('npx', [...args, ...process.argv.slice(2)], { cwd: UI, encoding: 'utf8' });
const output = stripAnsi(`${run.stdout ?? ''}${run.stderr ?? ''}`);
writeFileSync(LOG, output);
const status = run.status ?? 1;
const report = existsSync(REPORT) ? (JSON.parse(readFileSync(REPORT, 'utf8')) as JsonReport) : null;

if (status === 0 && report) {
  console.log(`ng test passed: ${report.numTotalTests} tests.`);
} else {
  const failures = report ? summarise(report, UI, consoleByTest(output)) : [];
  console.log(`ng test failed (exit ${status}).\n`);
  console.log(
    failures.length > 0 ? failures.join('\n') : output.trimEnd().split('\n').slice(-30).join('\n'),
  );
  console.log(`\nFull log: ui/tmp/test.log`);
  process.exitCode = status || 1;
}
