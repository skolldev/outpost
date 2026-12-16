import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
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
  const saved = await readConfig(file);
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
  const config = { ...(await readConfig(file)), url, token };
  const draft = `${file}.${randomUUID()}`;
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  try {
    await writeFile(draft, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    await rename(draft, file);
  } finally {
    await rm(draft, { force: true });
  }
}

async function readConfig(file: string): Promise<Record<string, unknown>> {
  try {
    const config: unknown = JSON.parse(await readFile(file, 'utf8'));
    return config && typeof config === 'object' ? { ...config } : {};
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {};
    }
    throw error;
  }
}
