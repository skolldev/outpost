import { Routes } from '@angular/router';

import { releaseNamedOnTheListOpensItsPage } from '../../core/release-link';

export const RELEASES_ROUTES: Routes = [
  {
    path: 'releases',
    title: 'Releases',
    canActivate: [releaseNamedOnTheListOpensItsPage],
    loadComponent: () => import('./releases').then((m) => m.ReleasesPage),
  },
  {
    path: 'releases/release',
    title: 'Release',
    loadComponent: () => import('./release').then((m) => m.ReleasePage),
  },
];
