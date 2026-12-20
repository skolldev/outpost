import { Routes } from '@angular/router';

import { showsGlobalFilters } from '../../core/filter-scope';
import { releaseNamedOnTheListOpensItsPage } from '../../core/release-link';

export const RELEASES_ROUTES: Routes = [
  {
    path: 'releases',
    title: 'Releases',
    data: showsGlobalFilters(),
    canActivate: [releaseNamedOnTheListOpensItsPage],
    loadComponent: () => import('./releases').then((m) => m.ReleasesPage),
  },
  {
    path: 'releases/release',
    title: 'Release',
    data: showsGlobalFilters('environments'),
    loadComponent: () => import('./release').then((m) => m.ReleasePage),
  },
];
