import { mkdtempSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { configFile, parseInstallationUrl, saveSignIn, startingPoint } from './sign-in.js';

let file: string;

beforeEach(() => {
  const directory = mkdtempSync(join(tmpdir(), 'outpost-tui-'));
  file = join(directory, 'outpost', 'tui.json');
  onTestFinished(() => rm(directory, { recursive: true }));
});

const SAVED = { url: 'https://saved.test', token: 'outpost_saved' };

describe('the config file', () => {
  it('lives in the config directory of the platform', () => {
    expect(configFile({}, 'linux', '/home/ana')).toBe('/home/ana/.config/outpost/tui.json');
    expect(configFile({ XDG_CONFIG_HOME: '/cfg' }, 'darwin', '/home/ana')).toBe(
      '/cfg/outpost/tui.json',
    );
    expect(configFile({ APPDATA: '/roaming' }, 'win32', '/home/ana')).toBe(
      '/roaming/outpost/tui.json',
    );
  });

  it('is readable only by its owner, also when an older one was not', async () => {
    await mkdir(dirname(file));
    await writeFile(file, '{}');
    await chmod(file, 0o644);

    await saveSignIn(file, SAVED);

    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await startingPoint({}, file)).toEqual(SAVED);
    expect(await readdir(dirname(file))).toEqual(['tui.json']);
  });

  it('holds no token when only the URL is saved', async () => {
    await saveSignIn(file, SAVED);
    await saveSignIn(file, { url: 'https://other.test' });

    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ url: 'https://other.test' });
  });

  it('keeps what else is in it', async () => {
    await mkdir(dirname(file));
    await writeFile(file, '{"bell": true}');

    await saveSignIn(file, SAVED);

    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ bell: true, ...SAVED });
  });
});

describe('startingPoint', () => {
  it('knows nothing on the first run or when the file is damaged', async () => {
    expect(await startingPoint({}, file)).toEqual({});

    await mkdir(dirname(file));
    await writeFile(file, '{"url": ');

    expect(await startingPoint({}, file)).toEqual({});
  });

  it('lets OUTPOST_URL and OUTPOST_TOKEN override the file', async () => {
    await saveSignIn(file, SAVED);

    expect(
      await startingPoint({ OUTPOST_URL: 'https://env.test/', OUTPOST_TOKEN: 'outpost_env' }, file),
    ).toEqual({ url: 'https://env.test', token: 'outpost_env' });
    expect(await startingPoint({ OUTPOST_TOKEN: 'outpost_env' }, file)).toEqual({
      url: SAVED.url,
      token: 'outpost_env',
    });
    expect(await startingPoint({ OUTPOST_URL: `${SAVED.url}/` }, file)).toEqual(SAVED);
  });

  it('keeps OUTPOST_TOKEN when no URL is known yet', async () => {
    expect(await startingPoint({ OUTPOST_TOKEN: 'outpost_env' }, file)).toEqual({
      token: 'outpost_env',
    });
  });

  it('does not hand the saved token to another Installation', async () => {
    await saveSignIn(file, SAVED);

    expect(await startingPoint({ OUTPOST_URL: 'https://env.test' }, file)).toEqual({
      url: 'https://env.test',
      token: undefined,
    });
  });

  it('says when OUTPOST_URL cannot be used', async () => {
    expect(await startingPoint({ OUTPOST_URL: 'ftp://env.test' }, file)).toEqual({
      problem: 'OUTPOST_URL is not a valid URL.',
    });
  });
});

describe('parseInstallationUrl', () => {
  it.each([
    ['outpost.test', 'https://outpost.test'],
    [' http://localhost:8080/ ', 'http://localhost:8080'],
    ['https://apps.test/outpost//', 'https://apps.test/outpost'],
    ['https://ana:pw@outpost.test/?a=b#c', 'https://outpost.test'],
  ])('reads %s', (typed, url) => {
    expect(parseInstallationUrl(typed)).toBe(url);
  });

  it.each(['', 'ftp://outpost.test', 'not a url'])('refuses "%s"', (typed) => {
    expect(parseInstallationUrl(typed)).toBeUndefined();
  });
});
