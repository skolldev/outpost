import { spawn } from 'node:child_process';
import { readJsonObject } from './json-file.js';
import type { ProcessEnv } from './net/route.js';

export interface AlertSettings {
  readonly bell: boolean;
  readonly notification: boolean;
}

export interface Attention {
  readonly showUnseen: (newIssues: number) => void;
  readonly alert: (newIssues: number) => void;
  readonly restoreTitle: () => void;
}

export const QUIET: AlertSettings = { bell: false, notification: false };

const BELL = '\x07';
const KEEP_OLD_TITLE = '\x1b[22;2t';
const BRING_OLD_TITLE_BACK = '\x1b[23;2t';

export async function alertSettings(configFile: string): Promise<AlertSettings> {
  const config = await readJsonObject(configFile);
  return {
    bell: config['bell'] === true,
    notification: config['desktop_notification'] === true,
  };
}

export function attention(
  write: (text: string) => void,
  settings: AlertSettings,
  env: ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): Attention {
  let titleChanged = false;
  return {
    showUnseen: (newIssues) => {
      const title = newIssues ? `(${newIssues}) Outpost` : 'Outpost';
      write(`${titleChanged ? '' : KEEP_OLD_TITLE}${titled(title)}`);
      titleChanged = true;
    },
    alert: (newIssues) => {
      if (settings.bell) {
        write(BELL);
      }
      if (settings.notification) {
        const text = `${newIssues} new ${newIssues === 1 ? 'Issue' : 'Issues'}`;
        notify(text, env, platform, () => write(`\x1b]9;Outpost: ${text}${BELL}`));
      }
    },
    restoreTitle: () => {
      if (titleChanged) {
        write(`${titled('')}${BRING_OLD_TITLE_BACK}`);
        titleChanged = false;
      }
    },
  };
}

function titled(title: string): string {
  return `\x1b]2;${title}${BELL}`;
}

function notify(
  text: string,
  env: ProcessEnv,
  platform: NodeJS.Platform,
  askTerminal: () => void,
): void {
  const [program, ...args] = notifier(text, env, platform);
  if (!program) {
    askTerminal();
    return;
  }
  spawn(program, args, { stdio: 'ignore', detached: true, env }).on('error', askTerminal).unref();
}

function notifier(text: string, env: ProcessEnv, platform: NodeJS.Platform): readonly string[] {
  if (env['SSH_CONNECTION'] || env['SSH_TTY']) {
    return [];
  }
  if (platform === 'darwin') {
    return ['osascript', '-e', `display notification "${text}" with title "Outpost"`];
  }
  const desktop = platform === 'linux' && (env['DISPLAY'] || env['WAYLAND_DISPLAY']);
  return desktop ? ['notify-send', '--app-name=Outpost', 'Outpost', text] : [];
}
