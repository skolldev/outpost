import { expect, it } from 'vitest';
import { ago, compactCount } from './format.js';

it.each([
  ['2026-03-04T12:00:30Z', 'just now'],
  ['2026-03-04T11:59:01Z', 'just now'],
  ['2026-03-04T11:59:00Z', '1m ago'],
  ['2026-03-04T11:00:01Z', '59m ago'],
  ['2026-03-04T11:00:00Z', '1h ago'],
  ['2026-03-03T12:00:00Z', '1d ago'],
])('writes %s as %s', (instant, text) => {
  expect(ago(instant, Date.parse('2026-03-04T12:00:00Z'))).toBe(text);
});

it('shortens large counts', () => {
  expect([7, 999, 1_234, 2_000_000].map(compactCount)).toEqual(['7', '999', '1.2K', '2M']);
});
