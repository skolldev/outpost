import { inject } from '@angular/core';
import { Params, Router, Routes } from '@angular/router';

const REDIRECTING_ENTRY = 'spec-entry';

export function startAt(
  queryParams: Params,
  routes: Routes,
  path = '/',
): { routes: Routes; initialRoute: string } {
  return {
    routes: [
      {
        path: REDIRECTING_ENTRY,
        redirectTo: () => inject(Router).createUrlTree([path], { queryParams }),
      },
      ...routes,
    ],
    initialRoute: `/${REDIRECTING_ENTRY}`,
  };
}
