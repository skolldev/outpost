import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { add, entryFromFlags, writeEntry } from './add.ts';
import { type ChangeEntry, parseEntry } from './entry.ts';
import { type PendingEntry, sortByAdded } from './pending.ts';

describe('entryFromFlags', () => {
  it('builds an entry when every flag is given', () => {
    expect(entryFromFlags({ type: 'Fixed', message: ' Better. ', empty: false })).toEqual({
      kind: 'change',
      type: 'fixed',
      summary: 'Better.',
    });
  });

  it('builds an empty entry for --empty', () => {
    expect(entryFromFlags({ empty: true })).toEqual({ kind: 'empty' });
  });

  it('asks for prompting when a flag is missing', () => {
    expect(entryFromFlags({ type: 'fixed', empty: false })).toBeUndefined();
  });

  it('rejects invalid flags before prompting', () => {
    expect(() => entryFromFlags({ type: 'tweaked', empty: false })).toThrow(/Unknown type/);
    expect(() => entryFromFlags({ message: '  ', empty: false })).toThrow(/must not be empty/);
    expect(() =>
      entryFromFlags({ type: 'fixed', message: 'Logs load faster; so do traces.', empty: false }),
    ).toThrow(/semicolon/);
  });
});

describe('writeEntry', () => {
  let root: string;

  beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'changelog-add-'))));
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('writes a parseable entry under a random name, never overwriting', async () => {
    const entry: ChangeEntry = { kind: 'change', type: 'added', summary: 'New thing.' };
    const values = [0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5];
    const random = () => values.shift() ?? 0.9;

    const first = await writeEntry(root, entry, random);
    const second = await writeEntry(root, { kind: 'empty' }, random);

    expect(first).toBe('.changelog/brave-badgers-bake.md');
    expect(second).not.toBe(first);
    expect(parseEntry(readFileSync(join(root, first), 'utf8'))).toEqual(entry);
    expect(parseEntry(readFileSync(join(root, second), 'utf8'))).toEqual({ kind: 'empty' });
  });
});

describe('sortByAdded', () => {
  const pending = (name: string): PendingEntry => ({ name, path: name, entry: { kind: 'empty' } });

  it('orders committed entries oldest first, then uncommitted ones by name', () => {
    const sorted = sortByAdded(
      [pending('d.md'), pending('c.md'), pending('b.md'), pending('a.md')],
      new Map([
        ['c.md', 200],
        ['b.md', 100],
      ]),
    );

    expect(sorted.map(({ name }) => name)).toEqual(['b.md', 'c.md', 'a.md', 'd.md']);
  });
});

describe('add', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'changelog-add-'));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it('writes the entry and warns when its summary may announce two changes', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const path = await add(
      root,
      {
        type: 'added',
        message: 'Releases now shows the project, and keeps the release.',
        empty: false,
      },
      false,
    );

    expect(path).toMatch(/^\.changelog\//);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/one entry per change/));
  });

  it('writes a single change and an empty entry without a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await add(
      root,
      { type: 'added', message: 'Releases now keeps the release.', empty: false },
      false,
    );
    await add(root, { empty: true }, false);

    expect(warn).not.toHaveBeenCalled();
  });
});
