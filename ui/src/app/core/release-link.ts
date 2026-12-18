import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

export const RELEASE_PAGE = '/releases/release';

export const releaseNamedOnTheListOpensItsPage: CanActivateFn = (route) =>
  route.queryParams['release']
    ? inject(Router).createUrlTree([RELEASE_PAGE], { queryParams: route.queryParams })
    : true;
