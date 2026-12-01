import { signal } from '@angular/core';
import { Params } from '@angular/router';
import { vi } from 'vitest';

import { GLOBAL_FILTERS, GlobalFilters, RangeKey } from '../app/core/filters';
import { formatParams } from '../app/core/url-state';

/**
 * GlobalFilters stand-in for specs: the same signals, set directly rather than read
 * from a URL, so a spec pins the filter context — above all `from`, which the real
 * one derives from the clock. The setters write back to the signals like the real
 * URL round-trip, and `linkParams` formats them the way the real one does.
 */
export function fakeGlobalFilters(
  initial: { project?: number[]; environments?: string[]; range?: RangeKey; from?: string } = {},
) {
  const project = signal<number[]>(initial.project ?? []);
  const environments = signal<string[]>(initial.environments ?? []);
  const range = signal<RangeKey>(initial.range ?? '14d');
  return {
    project,
    environments,
    range,
    from: signal<string | undefined>(initial.from),
    linkParams: (extra: Params = {}): Params => ({
      ...formatParams(GLOBAL_FILTERS, {
        project: project(),
        environment: environments(),
        range: range(),
      }),
      ...extra,
    }),
    setProjects: vi.fn((ids: number[]) => project.set(ids)),
    setEnvironments: vi.fn((names: string[]) => environments.set(names)),
    setRange: vi.fn((key: RangeKey) => range.set(key)),
  };
}

export type FakeGlobalFilters = ReturnType<typeof fakeGlobalFilters>;

/** Provides `fake` wherever a component injects GlobalFilters. */
export function provideGlobalFilters(fake: FakeGlobalFilters = fakeGlobalFilters()) {
  return { provide: GlobalFilters, useValue: fake as unknown as GlobalFilters };
}
