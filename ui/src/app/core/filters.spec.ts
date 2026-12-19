import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import {
  GlobalFilters,
  RANGES,
  environmentPhrase,
  rangePhrase,
  shortestRangeSince,
  widerRange,
} from './filters';

const DAY = 24 * 3600_000;
const T0 = new Date('2026-11-01T12:00:00Z');

async function at(url: string): Promise<{ router: Router; filters: GlobalFilters }> {
  TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', children: [] }])] });
  const router = TestBed.inject(Router);
  await router.navigateByUrl(url);
  return { router, filters: TestBed.inject(GlobalFilters) };
}

const isoAgo = (now: Date, ms: number) => new Date(now.getTime() - ms).toISOString();

describe('GlobalFilters.from', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
  });

  afterEach(() => vi.useRealTimers());

  it('reaches back the default range from now', async () => {
    const { filters } = await at('/issues');

    expect(filters.from()).toBe(isoAgo(T0, 14 * DAY));
  });

  it('has no lower bound for "all"', async () => {
    const { filters } = await at('/issues?range=all');

    expect(filters.from()).toBeUndefined();
  });

  it('slides forward when the route path changes', async () => {
    const { router, filters } = await at('/issues');
    expect(filters.from()).toBe(isoAgo(T0, 14 * DAY));
    const later = new Date(T0.getTime() + 3600_000);
    vi.setSystemTime(later);

    await router.navigateByUrl('/logs');

    expect(filters.from()).toBe(isoAgo(later, 14 * DAY));
  });

  it('stays put when only the query changes', async () => {
    const { router, filters } = await at('/logs');
    const before = filters.from();
    vi.setSystemTime(new Date(T0.getTime() + 3600_000));

    await router.navigateByUrl('/logs?window=2026-10-30T00:00:00Z..2026-10-31T00:00:00Z');
    await router.navigateByUrl('/logs?level=error');

    expect(filters.from()).toBe(before);
  });

  it('re-reads now when the range changes', async () => {
    const { router, filters } = await at('/issues');
    const later = new Date(T0.getTime() + 3600_000);
    vi.setSystemTime(later);

    await router.navigateByUrl('/issues?range=7d');

    expect(filters.from()).toBe(isoAgo(later, 7 * DAY));
  });
});

describe('rangePhrase', () => {
  it.each([
    ['1h', 'in the last hour'],
    ['24h', 'in the last 24 hours'],
    ['14d', 'in the last 14 days'],
  ] as const)('reads %s as “%s”', (range, phrase) => {
    expect(rangePhrase(range)).toBe(phrase);
  });

  it('has no phrase for all time', () => {
    expect(rangePhrase('all')).toBeNull();
  });

  it('follows the selected range', async () => {
    const { router, filters } = await at('/issues?range=7d');
    expect(filters.rangePhrase()).toBe('in the last 7 days');

    await router.navigateByUrl('/issues?range=all');

    expect(filters.rangePhrase()).toBeNull();
    expect(RANGES.map((r) => rangePhrase(r.value)).filter(Boolean)).toHaveLength(RANGES.length - 1);
  });
});

describe('environmentPhrase', () => {
  it('lists the environments after “in”', () => {
    expect(environmentPhrase(['prod'])).toBe('in prod');
    expect(environmentPhrase(['prod', 'staging'])).toBe('in prod, staging');
  });

  it('has no phrase when no environment is selected', () => {
    expect(environmentPhrase([])).toBeNull();
  });
});

describe('widerRange', () => {
  it.each([
    ['1h', '24h'],
    ['24h', '7d'],
    ['7d', '14d'],
    ['14d', '30d'],
    ['30d', 'all'],
  ] as const)('widens %s to %s', (range, wider) => {
    expect(widerRange(range)?.value).toBe(wider);
  });

  it('has nothing wider than all time', () => {
    expect(widerRange('all')).toBeNull();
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
    expect(shortestRangeSince(from, Date.parse('2026-12-19T12:00:00Z'))).toBe(range);
  });
});
