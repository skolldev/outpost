import { mkdtempSync, writeFileSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { alertSettings, attention, QUIET, type AlertSettings } from './attention.js';
import type { ProcessEnv } from './net/route.js';

const BELL = '\x07';
const OVER_SSH = { SSH_CONNECTION: '::1' };

function directory(): string {
  const path = mkdtempSync(join(tmpdir(), 'outpost-tui-'));
  onTestFinished(() => rm(path, { recursive: true }));
  return path;
}

function terminal(
  settings: Partial<AlertSettings> = {},
  env: ProcessEnv = OVER_SSH,
  platform: NodeJS.Platform = 'linux',
) {
  const written: string[] = [];
  return {
    written,
    ...attention((text) => written.push(text), { ...QUIET, ...settings }, env, platform),
  };
}

describe('the terminal title', () => {
  it('counts the Issues not looked at and gives the old title back', () => {
    const { written, showUnseen, restoreTitle } = terminal();

    showUnseen(0);
    showUnseen(2);
    restoreTitle();

    expect(written.join('|')).toBe(
      `\x1b[22;2t\x1b]2;Outpost${BELL}|\x1b]2;(2) Outpost${BELL}|\x1b]2;${BELL}\x1b[23;2t`,
    );
  });

  it('is left alone when it was never changed', () => {
    const { written, restoreTitle } = terminal();

    restoreTitle();

    expect(written).toEqual([]);
  });
});

describe('an alert', () => {
  it('is off until it is turned on', () => {
    const { written, alert } = terminal();

    alert(1);

    expect(written).toEqual([]);
  });

  it('can be a bell', () => {
    const { written, alert } = terminal({ bell: true });

    alert(3);

    expect(written).toEqual([BELL]);
  });

  it('asks the terminal for a notification over SSH', () => {
    const { written, alert } = terminal({ notification: true });

    alert(1);
    alert(3);

    expect(written).toEqual([
      `\x1b]9;Outpost: 1 new Issue${BELL}`,
      `\x1b]9;Outpost: 3 new Issues${BELL}`,
    ]);
  });

  it.each([
    ['linux', 'notify-send', { DISPLAY: ':0' }],
    ['darwin', 'osascript', {}],
  ] as const)('notifies on a %s desktop through %s', async (platform, program, env) => {
    const PATH = directory();
    const log = join(PATH, 'log');
    writeFileSync(join(PATH, program), `#!/bin/sh\necho "$@" > '${log}'\n`, { mode: 0o755 });
    const { written, alert } = terminal({ notification: true }, { PATH, ...env }, platform);

    alert(3);

    await expect.poll(() => readFile(log, 'utf8').catch(() => '')).toContain('3 new Issues');
    expect(written).toEqual([]);
  });

  it('asks the terminal when the desktop has no such program', async () => {
    const env = { PATH: directory(), DISPLAY: ':0' };
    const { written, alert } = terminal({ notification: true }, env);

    alert(3);

    await expect.poll(() => written).toEqual([`\x1b]9;Outpost: 3 new Issues${BELL}`]);
  });
});

describe('the config file', () => {
  it.each([
    ['{}', QUIET],
    ['{"bell": true}', { bell: true, notification: false }],
    ['{"desktop_notification": true}', { bell: false, notification: true }],
    ['{"bell": "no", "desktop_notification": 1}', QUIET],
  ])('%s', async (content, settings) => {
    const file = join(directory(), 'tui.json');
    await writeFile(file, content);

    expect(await alertSettings(file)).toEqual(settings);
  });
});
