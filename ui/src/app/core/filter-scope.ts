import { Signal, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Data, NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';

export type GlobalFilter = 'projects' | 'environments' | 'range';

const GLOBAL_FILTERS_KEY = 'globalFilters';

export function showsGlobalFilters(...filters: GlobalFilter[]): Data {
  return { [GLOBAL_FILTERS_KEY]: filters };
}

export const ALL_GLOBAL_FILTERS = showsGlobalFilters('projects', 'environments', 'range');

export function globalFiltersOf(data: Data | undefined): readonly GlobalFilter[] | undefined {
  return data?.[GLOBAL_FILTERS_KEY] as readonly GlobalFilter[] | undefined;
}

export function shownGlobalFilters(): Signal<ReadonlySet<GlobalFilter>> {
  const router = inject(Router);
  const read = () => {
    let route = router.routerState.snapshot.root;
    let shown = globalFiltersOf(route.data);
    while (route.firstChild) {
      route = route.firstChild;
      shown = globalFiltersOf(route.data) ?? shown;
    }
    return new Set<GlobalFilter>(shown);
  };
  return toSignal(
    router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(read),
    ),
    { initialValue: read() },
  );
}
