import { describe, expect, it } from 'vitest';

import { type ChangeEntry, parseEntry, serializeEntry, summaryWarning } from './entry.ts';

describe('parseEntry', () => {
  it('parses a change entry', () => {
    const text = '---\ntype: fixed\n---\n\nFailed uptime checks show why they failed.\n';

    expect(parseEntry(text)).toEqual({
      kind: 'change',
      type: 'fixed',
      summary: 'Failed uptime checks show why they failed.',
    });
  });

  it('accepts quoted and upper-case types and CRLF line endings', () => {
    const text = '---\r\ntype: "Added"\r\n---\r\n\r\nNew release view.\r\n';

    expect(parseEntry(text)).toEqual({
      kind: 'change',
      type: 'added',
      summary: 'New release view.',
    });
  });

  it('accepts a second sentence for what the user must know, and full stops inside a sentence', () => {
    const text =
      '---\ntype: added\n---\n\nAPI tokens can now expire, e.g. after 90 days. Outpost 1.2.0 sets that as the default.\n';

    expect(parseEntry(text)).toMatchObject({ kind: 'change', type: 'added' });
  });

  it('parses an empty entry', () => {
    expect(parseEntry('---\n---\n')).toEqual({ kind: 'empty' });
  });

  it('round-trips through serializeEntry', () => {
    const entry: ChangeEntry = { kind: 'change', type: 'security', summary: 'Tighter sessions.' };

    expect(parseEntry(serializeEntry(entry))).toEqual(entry);
    expect(parseEntry(serializeEntry({ kind: 'empty' }))).toEqual({ kind: 'empty' });
  });

  it.each([
    ['no frontmatter', 'Just text.', /frontmatter/],
    ['an unknown type', '---\ntype: tweaked\n---\n\nX.', /Unknown type "tweaked"/],
    ['a missing type', '---\n---\n\nX.', /Missing "type"/],
    ['an unknown field', '---\ntype: fixed\napps: [ui]\n---\n\nX.', /Unknown frontmatter field/],
    ['a missing summary', '---\ntype: fixed\n---\n', /must not be empty/],
    ['a multi-line summary', '---\ntype: fixed\n---\n\nOne.\n\nTwo.', /single line/],
    [
      'clauses joined by a semicolon',
      '---\ntype: added\n---\n\nAPI tokens can now expire; new tokens default to 90 days.',
      /semicolon/,
    ],
    [
      'three sentences',
      '---\ntype: fixed\n---\n\nIssues now load faster. Logs do too. So do traces.',
      /3 sentences/,
    ],
  ])('rejects %s', (_, text, message) => {
    expect(() => parseEntry(text)).toThrow(message);
  });
});

describe('summaryWarning', () => {
  it('flags a summary that joins two clauses with ", and"', () => {
    expect(
      summaryWarning(
        "An issue's page now links the event to its Release, and to its Logs even without a trace.",
      ),
    ).toMatch(/one entry per change/);
  });

  it('leaves a single change, and lists joined by a plain "and", alone', () => {
    expect(summaryWarning('Releases now keeps the open release in its URL.')).toBeUndefined();
    expect(summaryWarning('Issues and Logs now load faster.')).toBeUndefined();
  });
});
