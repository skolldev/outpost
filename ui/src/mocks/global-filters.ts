import { computed, signal } from '@angular/core';
import { Params } from '@angular/router';
import { vi } from 'vitest';

import { GLOBAL_FILTERS, GlobalFilters, RangeKey, rangePhrase } from '../app/core/filters';
import { formatParams } from '../app/core/url-state';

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
    rangePhrase: computed(() => rangePhrase(range())),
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

export function provideGlobalFilters(fake: FakeGlobalFilters = fakeGlobalFilters()) {
  return { provide: GlobalFilters, useValue: fake as unknown as GlobalFilters };
}
