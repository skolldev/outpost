import { spawn } from 'node:child_process';
import type { ProcessEnv } from './net/route.js';

const STAYS_OPEN_AFTER_MS = 2_000;

export function openInBrowser(
  url: string,
  env: ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  staysOpenAfterMs = STAYS_OPEN_AFTER_MS,
): Promise<boolean> {
  if (!hasBrowser(env, platform)) {
    return Promise.resolve(false);
  }
  const [command, ...args] =
    platform === 'darwin'
      ? ['open', url]
      : platform === 'win32'
        ? ['rundll32', 'url.dll,FileProtocolHandler', url]
        : ['xdg-open', url];
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(true), staysOpenAfterMs);
    const finish = (opened: boolean) => {
      clearTimeout(timer);
      resolve(opened);
    };
    spawn(command as string, args, { stdio: 'ignore', detached: true, env })
      .on('error', () => finish(false))
      .on('exit', (code) => finish(code === 0))
      .unref();
  });
}

function hasBrowser(env: ProcessEnv, platform: NodeJS.Platform): boolean {
  const desktop = platform === 'darwin' || platform === 'win32';
  if (!desktop && env['BROWSER']) {
    return true;
  }
  if (env['SSH_CONNECTION'] || env['SSH_TTY']) {
    return false;
  }
  return desktop || !!env['DISPLAY'] || !!env['WAYLAND_DISPLAY'];
}
