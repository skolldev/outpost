import { expect, it } from 'vitest';
import { ago, compactCount, linesNeeded, firstVisible } from './format.js';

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

it('leaves room for wide characters when it counts lines', () => {
  expect(linesNeeded('', 80)).toBe(0);
  expect(linesNeeded('a'.repeat(70), 80)).toBe(1);
  expect(linesNeeded('a'.repeat(71), 80)).toBe(2);
  expect(linesNeeded('丁'.repeat(36), 80)).toBe(2);
});

it('scrolls only as far as it has to', () => {
  expect(firstVisible(0, 50, 10)).toBe(0);
  expect(firstVisible(25, 50, 10)).toBe(20);
  expect(firstVisible(49, 50, 10)).toBe(40);
  expect(firstVisible(2, 3, 10)).toBe(0);
});
