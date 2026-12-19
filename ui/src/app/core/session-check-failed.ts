import { RedirectCommand, Router } from '@angular/router';

export function sessionCheckFailed(router: Router, returnUrl: string): RedirectCommand {
  return new RedirectCommand(
    router.createUrlTree(['/unavailable'], { queryParams: { returnUrl } }),
    {
      skipLocationChange: true,
    },
  );
}
