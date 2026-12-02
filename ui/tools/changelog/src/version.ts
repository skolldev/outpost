import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ChangeType } from './config.ts';
import { CliError } from './errors.ts';

export const BUILD_FILE = 'server/build.gradle';

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const VERSION_LINE = /^version = '([^']+)'$/m;
const PATCH_TYPES: readonly ChangeType[] = ['fixed', 'security'];

export const isVersion = (value: string): boolean => VERSION.test(value);

export function currentVersion(root: string): string {
  return readBuildFile(root).version;
}

export function setVersion(root: string, version: string): void {
  const { content } = readBuildFile(root);
  writeFileSync(join(root, BUILD_FILE), content.replace(VERSION_LINE, `version = '${version}'`));
}

function readBuildFile(root: string): { content: string; version: string } {
  const content = readFileSync(join(root, BUILD_FILE), 'utf8');
  const version = VERSION_LINE.exec(content)?.[1];
  if (version === undefined || !isVersion(version)) {
    throw new CliError(`No "version = 'X.Y.Z'" line in ${BUILD_FILE}.`);
  }
  return { content, version };
}

export function nextVersion(current: string, types: readonly ChangeType[]): string {
  const [major, minor, patch] = parts(current);
  return types.every((type) => PATCH_TYPES.includes(type))
    ? `${major}.${minor}.${patch + 1}`
    : `${major}.${minor + 1}.0`;
}

export function compareVersions(a: string, b: string): number {
  const left = parts(a);
  const right = parts(b);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

function parts(version: string): [number, number, number] {
  const match = VERSION.exec(version);
  if (!match) throw new CliError(`"${version}" is not a version (X.Y.Z).`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}
