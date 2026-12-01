import { httpResource, provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { waitFor } from '@testing-library/angular';
import { http, HttpResponse } from 'msw';

import { server } from '../../mocks/node';
import { latestValue } from './latest-value';

const URL = '*/api/internal/things';

/** A resource over `?q=` whose answers for `held` wait until released. */
function setup(held: string) {
  let release: (() => void) | undefined;
  server.use(
    http.get(URL, async ({ request }) => {
      const q = new globalThis.URL(request.url).searchParams.get('q') ?? '';
      if (q === held) await new Promise<void>((resolve) => (release = resolve));
      if (q === 'broken') return new HttpResponse(null, { status: 500 });
      return HttpResponse.json({ q });
    }),
  );
  TestBed.configureTestingModule({ providers: [provideHttpClient()] });
  const query = signal<string | undefined>('a');
  const resource = TestBed.runInInjectionContext(() =>
    httpResource<{ q: string }>(() => {
      const q = query();
      return q === undefined ? undefined : { url: '/api/internal/things', params: { q } };
    }),
  );
  const latest = TestBed.runInInjectionContext(() => latestValue(resource));
  // The held request reaches the handler a moment after the resource starts loading.
  const releaseHeld = () => waitFor(() => expect(release).toBeDefined()).then(() => release?.());
  return { query, resource, latest, release: releaseHeld };
}

async function settled(read: () => unknown, expected: unknown) {
  await waitFor(() => {
    TestBed.tick();
    expect(read()).toEqual(expected);
  });
}

describe('latestValue', () => {
  it('holds the last loaded value while a changed request loads', async () => {
    const { query, resource, latest, release } = setup('b');
    await settled(latest, { q: 'a' });

    query.set('b');
    TestBed.tick();

    expect(resource.isLoading()).toBe(true);
    expect(resource.hasValue()).toBe(false);
    expect(latest()).toEqual({ q: 'a' });
    await release();
    await settled(latest, { q: 'b' });
  });

  it('clears on an error', async () => {
    const { query, latest } = setup('');
    await settled(latest, { q: 'a' });

    query.set('broken');

    await settled(latest, undefined);
  });

  it('clears when the request goes idle', async () => {
    const { query, latest } = setup('');
    await settled(latest, { q: 'a' });

    query.set(undefined);

    await settled(latest, undefined);
  });
});
