// Updates the docs and the examples once an Outpost Version is out:
//   node scripts/release-docs.mjs 0.6.0
// CI's release-docs job runs it and opens a pull request with the result.
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pinExamples, publishNext } from './docs-release.mjs';

const version = process.argv[2] ?? '';
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('Pass the released Outpost Version, such as 0.6.0.');
  process.exit(1);
}

const cwd = fileURLToPath(new URL('../..', import.meta.url));
const pages = globSync('site/src/content/docs/**/*.{md,mdx}', { cwd });
const examples = ['README.md', ...globSync('site/src/{components,examples}/**/*.*', { cwd })];

const update = (path, change) => {
  const file = cwd + path;
  const before = readFileSync(file, 'utf8');
  const after = change(before);
  if (after === before) return;
  writeFileSync(file, after);
  console.log(`Updated ${path}`);
};

for (const path of pages) {
  update(path, (page) =>
    pinExamples(publishNext(page, version, { mdx: path.endsWith('.mdx') }), version),
  );
}
for (const path of examples) update(path, (text) => pinExamples(text, version));
