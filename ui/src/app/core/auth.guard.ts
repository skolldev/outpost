import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { Session } from './session';
import { sessionCheckFailed } from './session-check-failed';

export const authGuard: CanActivateFn = async (_route, state) => {
  const session = inject(Session);
  const router = inject(Router);
  try {
    if (await session.ensureLoaded()) return true;
  } catch {
    return sessionCheckFailed(router, state.url);
  }
  return router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};
