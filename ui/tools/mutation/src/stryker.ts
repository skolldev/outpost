import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIG = fileURLToPath(new URL('../../../stryker.config.json', import.meta.url));

interface Config {
  jsonReporter: { fileName: string };
  htmlReporter: { fileName: string };
}

export interface Outputs {
  json: string;
  html: string;
  log: string;
}

export function outputs(): Outputs {
  const config = JSON.parse(readFileSync(CONFIG, 'utf8')) as Config;
  const json = config.jsonReporter.fileName;
  return {
    json,
    html: config.htmlReporter.fileName,
    log: posix.join(posix.dirname(json), 'stryker.log'),
  };
}

export function runStryker(
  directory: string,
  mutate: readonly string[],
  log: string,
  everyKiller = false,
): boolean {
  mkdirSync(dirname(log), { recursive: true });
  const logFile = openSync(log, 'w');
  try {
    const { status, error } = spawnSync(
      join(directory, 'node_modules/.bin/stryker'),
      ['run', CONFIG, ...(everyKiller ? ['--disableBail'] : []), '--mutate', mutate.join(',')],
      { cwd: directory, stdio: ['ignore', logFile, logFile] },
    );
    if (error) writeSync(logFile, `${String(error)}\n`);
    return status === 0;
  } finally {
    closeSync(logFile);
  }
}
