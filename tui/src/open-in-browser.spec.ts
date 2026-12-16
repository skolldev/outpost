import { mkdtempSync, writeFileSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { openInBrowser } from './open-in-browser.js';

const URL_TO_OPEN = 'https://outpost.test/issues/7';

function programs(script: string, name = 'xdg-open') {
  const directory = mkdtempSync(join(tmpdir(), 'outpost-tui-bin-'));
  onTestFinished(() => rm(directory, { recursive: true }));
  const log = join(directory, 'log');
  writeFileSync(join(directory, name), `#!/bin/sh\necho "$1" > '${log}'\n${script}\n`, {
    mode: 0o755,
  });
  return {
    PATH: directory,
    opened: () =>
      readFile(log, 'utf8').then(
        (url) => url.trim(),
        () => undefined,
      ),
  };
}

describe('openInBrowser', () => {
  it.each([
    ['linux', 'xdg-open', { DISPLAY: ':0' }],
    ['linux', 'xdg-open', { WAYLAND_DISPLAY: 'wayland-0' }],
    ['linux', 'xdg-open', { SSH_CONNECTION: '::1', BROWSER: 'forwards-to-my-laptop' }],
    ['darwin', 'open', {}],
  ] as const)('hands the URL to %s with %s and %o', async (platform, program, env) => {
    const { PATH, opened } = programs('exit 0', program);

    expect(await openInBrowser(URL_TO_OPEN, { PATH, ...env }, platform)).toBe(true);
    expect(await opened()).toBe(URL_TO_OPEN);
  });

  it.each([
    ['linux', 'xdg-open', {}],
    ['linux', 'xdg-open', { DISPLAY: ':0', SSH_CONNECTION: '::1' }],
    ['darwin', 'open', { SSH_TTY: '/dev/ttys1' }],
  ] as const)('does not try on %s with %s and %o', async (platform, program, env) => {
    const { PATH, opened } = programs('exit 0', program);

    expect(await openInBrowser(URL_TO_OPEN, { PATH, ...env }, platform)).toBe(false);
    expect(await opened()).toBeUndefined();
  });

  it('says when the program fails or is missing', async () => {
    const env = { DISPLAY: ':0' };

    expect(
      await openInBrowser(URL_TO_OPEN, { ...env, PATH: programs('exit 3').PATH }, 'linux'),
    ).toBe(false);
    expect(await openInBrowser(URL_TO_OPEN, { ...env, PATH: '/nowhere' }, 'linux')).toBe(false);
  });

  it('does not wait for a program that stays open with the browser', async () => {
    const { PATH } = programs('exec /bin/sleep 3');

    expect(await openInBrowser(URL_TO_OPEN, { PATH, DISPLAY: ':0' }, 'linux', 100)).toBe(true);
  });
});
