import { mkdtempSync } from 'node:fs';
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, onTestFinished } from 'vitest';
import { EVERYTHING } from './filter.js';
import { rememberedFilters } from './remembered-filters.js';

const OUTPOST = 'https://outpost.test';
const SHOP = { projects: [{ id: 1, name: 'Shop API' }], environmentNames: ['production'] };
const BLOG = { projects: [{ id: 2, name: 'Blog' }], environmentNames: [] };

let file: string;

beforeEach(() => {
  const directory = mkdtempSync(join(tmpdir(), 'outpost-tui-'));
  file = join(directory, 'outpost', 'tui-filters.json');
  onTestFinished(() => rm(directory, { recursive: true }));
});

it('remembers one filter per directory and Installation', async () => {
  await rememberedFilters(file, '/src/shop-api').save(OUTPOST, SHOP);
  await rememberedFilters(file, '/src/blog').save(OUTPOST, BLOG);

  expect(await rememberedFilters(file, '/src/shop-api').read()).toEqual({ [OUTPOST]: SHOP });
  expect(await rememberedFilters(file, '/src/blog').read()).toEqual({ [OUTPOST]: BLOG });
  expect(await rememberedFilters(file, '/src/new').read()).toEqual({});
  expect((await stat(file)).mode & 0o777).toBe(0o600);
});

it('keeps the last of several filters saved at once, and can wait for it', async () => {
  const filters = rememberedFilters(file, '/src');

  void filters.save(OUTPOST, SHOP);
  void filters.save(OUTPOST, BLOG);
  await filters.settled();

  expect(await filters.read()).toEqual({ [OUTPOST]: BLOG });
});

it('forgets a directory that shows everything again', async () => {
  const filters = rememberedFilters(file, '/src');
  await filters.save(OUTPOST, SHOP);

  await filters.save(OUTPOST, EVERYTHING);

  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ [OUTPOST]: {} });
});

it.each([
  ['nonsense', '{'],
  ['another shape', JSON.stringify({ [OUTPOST]: { '/src': { projects: 'all' } }, x: 1 })],
  [
    'broken entries',
    JSON.stringify({
      [OUTPOST]: { '/src': { projects: [{ id: '1' }, null], environmentNames: [7] } },
    }),
  ],
])('shows everything when the file holds %s', async (_, content) => {
  const filters = rememberedFilters(file, '/src');
  await filters.save(OUTPOST, SHOP);
  await writeFile(file, content);

  expect((await filters.read())[OUTPOST] ?? EVERYTHING).toEqual(EVERYTHING);
});
