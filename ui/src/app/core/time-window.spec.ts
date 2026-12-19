import { shortestRangeSince, WINDOW_PARAM } from './time-window';

const NOW = Date.parse('2026-12-19T12:00:00Z');

describe('WINDOW_PARAM', () => {
  it('reads and writes a window with both ends', () => {
    const raw = '2026-12-01T10:00:00Z..2026-12-01T10:30:00Z';
    const window = { from: '2026-12-01T10:00:00Z', to: '2026-12-01T10:30:00Z' };

    expect(WINDOW_PARAM.parse([raw])).toEqual(window);
    expect(WINDOW_PARAM.format(window)).toBe(raw);
  });

  it('reads and writes a window with an open end', () => {
    const window = { from: '2026-12-01T10:00:00Z', to: null };

    expect(WINDOW_PARAM.parse(['2026-12-01T10:00:00Z..'])).toEqual(window);
    expect(WINDOW_PARAM.format(window)).toBe('2026-12-01T10:00:00Z..');
  });

  it.each([
    '',
    '2026-12-01T10:00:00Z',
    'yesterday..',
    '..2026-12-01T10:00:00Z',
    '2026-12-01T10:00:00Z..today',
    '2026-12-01T10:00:00Z..2026-12-01T10:00:00Z',
    '2026-12-01T10:30:00Z..2026-12-01T10:00:00Z',
  ])('reads %j as no window', (raw) => {
    expect(WINDOW_PARAM.parse([raw])).toBeNull();
  });

  it('leaves no window out of the URL', () => {
    expect(WINDOW_PARAM.parse([])).toBeNull();
    expect(WINDOW_PARAM.format(null)).toBeNull();
  });
});

describe('shortestRangeSince', () => {
  it.each([
    ['2026-12-19T11:30:00Z', '1h'],
    ['2026-12-19T11:00:00Z', '1h'],
    ['2026-12-19T10:59:59Z', '24h'],
    ['2026-12-18T11:00:00Z', '7d'],
    ['2026-12-06T12:00:00Z', '14d'],
    ['2026-11-20T12:00:00Z', '30d'],
    ['2026-10-01T12:00:00Z', 'all'],
  ])('covers %s with %s', (from, range) => {
    expect(shortestRangeSince(from, NOW)).toBe(range);
  });
});
