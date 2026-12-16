import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function thirdPartyLicenses(root: string, bundledFiles: readonly string[]): string {
  const packages = new Set(
    bundledFiles.flatMap(
      (file) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(file)?.[0] ?? [],
    ),
  );
  return [...packages]
    .map((folder) => licenseOf(join(root, folder)))
    .sort()
    .join(`\n${'-'.repeat(80)}\n\n`);
}

function licenseOf(folder: string): string {
  const { name, version, license } = JSON.parse(
    readFileSync(join(folder, 'package.json'), 'utf8'),
  ) as { name: string; version: string; license?: string };
  const file = readdirSync(folder).find((entry) => /^licen[cs]e/i.test(entry));
  if (!file && !license) {
    throw new Error(`${name} is bundled but names no license.`);
  }
  const text = file ? readFileSync(join(folder, file), 'utf8').trim() : `License: ${license}`;
  return `${name} ${version}\n\n${text}\n`;
}
