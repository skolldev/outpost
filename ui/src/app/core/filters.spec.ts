import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { GlobalFilters } from './filters';

const DAY = 24 * 3600_000;
const T0 = new Date('2026-11-01T12:00:00Z');

/** A router at `url` (every path routable) and the GlobalFilters reading it. */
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

  /** A Logs brush drag only changes the query; moving `from` would refetch the chart (ADR 0011). */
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
