import { homedir } from 'node:os';
import { join } from 'node:path';
import { readJsonObject, writeJsonForOwnerOnly } from './json-file.js';
import type { ProcessEnv } from './net/route.js';

export interface SignIn {
  readonly url: string;
  readonly token?: string;
}

export interface StartingPoint {
  readonly url?: string;
  readonly token?: string;
  readonly problem?: string;
}

export function configFile(
  env: ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const base =
    platform === 'win32'
      ? env['APPDATA'] || join(home, 'AppData', 'Roaming')
      : env['XDG_CONFIG_HOME'] || join(home, '.config');
  return join(base, 'outpost', 'tui.json');
}

export function parseInstallationUrl(input: string): string | undefined {
  const typed = input.trim();
  const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  if (!typed || !URL.canParse(address)) {
    return undefined;
  }
  const url = new URL(address);
  return url.protocol === 'https:' || url.protocol === 'http:'
    ? `${url.origin}${url.pathname.replace(/\/+$/, '')}`
    : undefined;
}

export async function startingPoint(env: ProcessEnv, file: string): Promise<StartingPoint> {
  const saved = await readJsonObject(file);
  const savedUrl =
    typeof saved['url'] === 'string' ? parseInstallationUrl(saved['url']) : undefined;
  const savedToken = typeof saved['token'] === 'string' ? saved['token'] : undefined;
  const url = env['OUTPOST_URL'] ? parseInstallationUrl(env['OUTPOST_URL']) : savedUrl;
  const token = env['OUTPOST_TOKEN']?.trim() || undefined;
  if (!url) {
    return {
      ...(token ? { token } : {}),
      ...(env['OUTPOST_URL'] ? { problem: 'OUTPOST_URL is not a valid URL.' } : {}),
    };
  }
  const tokenForThisInstallation = url === savedUrl ? savedToken : undefined;
  return { url, token: token ?? tokenForThisInstallation };
}

export async function saveSignIn(file: string, { url, token }: SignIn): Promise<void> {
  await writeJsonForOwnerOnly(file, { ...(await readJsonObject(file)), url, token });
}
