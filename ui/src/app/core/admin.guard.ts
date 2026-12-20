import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { Session } from './session';
import { sessionCheckFailed } from './session-check-failed';

export const adminGuard: CanActivateFn = async (_route, state) => {
  const session = inject(Session);
  const router = inject(Router);
  try {
    await session.ensureLoaded();
  } catch {
    return sessionCheckFailed(router, state.url);
  }
  return session.isAdmin() ? true : router.createUrlTree(['/issues']);
};
