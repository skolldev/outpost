import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { RELEASES_ROUTES } from './releases.routes';

async function landOn(url: string): Promise<string> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter(
        RELEASES_ROUTES.map((route) => ({ ...route, loadComponent: undefined, children: [] })),
      ),
    ],
  });
  const router = TestBed.inject(Router);
  await router.navigateByUrl(url);
  return router.url;
}

describe('Releases routes', () => {
  it('sends a link that names a Release on the list to that Release’s page', async () => {
    expect(await landOn('/releases?project=1&release=shop@1.0.0&range=7d')).toBe(
      '/releases/release?project=1&release=shop@1.0.0&range=7d',
    );
  });

  it('leaves the list alone when the link names no Release', async () => {
    expect(await landOn('/releases?project=1')).toBe('/releases?project=1');
  });

  it('opens a Release page link as it is', async () => {
    expect(await landOn('/releases/release?project=1&release=shop@1.0.0')).toBe(
      '/releases/release?project=1&release=shop@1.0.0',
    );
  });
});
