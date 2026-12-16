import { expect, it } from 'vitest';
import { eventData } from './server-sent-events.js';

async function read(...chunks: string[]): Promise<string[]> {
  const seen: string[] = [];
  for await (const data of eventData(chunks)) {
    seen.push(...data);
  }
  return seen;
}

it('reads the data of each event, however the chunks are cut', async () => {
  expect(await read('data:one\n\nda', 'ta: two\r', '\n\r\n', 'data:three\n\n')).toEqual([
    'one',
    'two',
    'three',
  ]);
});

it('joins an event of several data lines', async () => {
  expect(await read('data:{\ndata:}\n\n')).toEqual(['{\n}']);
});

it('ignores comments, other fields and an event that was cut off', async () => {
  expect(await read(':connected\n\nid:1\nevent:x\ndata:one\n\n:keepalive\n\ndata:cut')).toEqual([
    'one',
  ]);
});
