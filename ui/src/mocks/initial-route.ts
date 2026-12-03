import { inject } from '@angular/core';
import { Params, Router, Routes } from '@angular/router';

const ENTRY = 'spec-entry';

export function startAt(
  queryParams: Params,
  routes: Routes,
  path = '/',
): { routes: Routes; initialRoute: string } {
  return {
    routes: [
      {
        path: ENTRY,
        redirectTo: () => inject(Router).createUrlTree([path], { queryParams }),
      },
      ...routes,
    ],
    initialRoute: `/${ENTRY}`,
  };
}
