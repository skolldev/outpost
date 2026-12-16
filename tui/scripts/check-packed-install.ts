import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { spawn } from '@lydell/node-pty';

const ON_WINDOWS = process.platform === 'win32';
const FIRST_SCREEN = 'Which Outpost do you want to watch?';
const CTRL_C = '\x03';
const UNTIL_KEYS_ARE_READ_MS = 2_000;
const PATIENCE_MS = 30_000;

const [tarball] = process.argv.slice(2);
if (!tarball) {
  throw new Error('Usage: check-packed-install.ts <tarball>');
}
const prefix = mkdtempSync(join(tmpdir(), 'outpost-tui-packed-'));
try {
  install(resolve(tarball));
  checkNothingElseIsInstalled();
  await startAndQuit();
  console.log(`The installed outpost command starts on ${process.platform}.`);
} finally {
  removePrefix();
}
endDespiteTerminalWorker();

function endDespiteTerminalWorker(): never {
  process.exit(0);
}

function install(file: string): void {
  execFileSync('npm', ['install', '--global', '--offline', '--prefix', prefix, file], {
    shell: ON_WINDOWS,
    stdio: 'inherit',
  });
}

function checkNothingElseIsInstalled(): void {
  const modules = ON_WINDOWS ? join(prefix, 'node_modules') : join(prefix, 'lib', 'node_modules');
  const installed = join(modules, '@skolldev', 'outpost');
  const manifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')) as {
    dependencies?: object;
    scripts?: Record<string, string>;
  };
  if (manifest.dependencies || existsSync(join(installed, 'node_modules'))) {
    throw new Error('The package has dependencies. Bundle them into dist/cli.js.');
  }
  for (const script of ['preinstall', 'install', 'postinstall', 'prepare']) {
    if (manifest.scripts?.[script]) {
      throw new Error(`The package has an install script, ${script}.`);
    }
  }
}

function removePrefix(): void {
  try {
    rmSync(prefix, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (error) {
    console.warn(`Could not remove ${prefix}.`, error);
  }
}

async function startAndQuit(): Promise<void> {
  const [command, args] = ON_WINDOWS
    ? ['cmd.exe', ['/c', join(prefix, 'outpost.cmd')]]
    : [join(prefix, 'bin', 'outpost'), []];
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    APPDATA: prefix,
    XDG_CONFIG_HOME: prefix,
    CI: 'false',
  };
  delete env['OUTPOST_URL'];
  delete env['OUTPOST_TOKEN'];
  const terminal = spawn(command, args, { cols: 100, rows: 24, cwd: tmpdir(), env });

  let shown = '';
  let asked = false;
  await new Promise<void>((done, failed) => {
    const fail = (what: string) =>
      failed(new Error(`${what} It showed:\n${stripVTControlCharacters(shown)}`));
    const timer = setTimeout(() => {
      terminal.kill();
      fail(asked ? 'outpost did not quit on Ctrl+C.' : 'outpost did not ask for a URL.');
    }, PATIENCE_MS);
    terminal.onData((text) => {
      shown += text;
      if (!asked && stripVTControlCharacters(shown).includes(FIRST_SCREEN)) {
        asked = true;
        setTimeout(() => terminal.write(CTRL_C), UNTIL_KEYS_ARE_READ_MS).unref();
      }
    });
    terminal.onExit(({ exitCode }) => {
      clearTimeout(timer);
      if (asked && exitCode === 0) {
        done();
      } else {
        fail(`outpost ended by itself with exit code ${exitCode}.`);
      }
    });
  });
}
