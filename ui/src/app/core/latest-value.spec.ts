import { httpResource, provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { waitFor } from '@testing-library/angular';
import { http, HttpResponse } from 'msw/http';

import { deferred } from '../../mocks/deferred';
import { server } from '../../mocks/node';
import { latestValue } from './latest-value';

const URL = '*/api/internal/things';

function setup(held: string, subject?: () => unknown) {
  const heldResponse = deferred();
  server.use(
    http.get(URL, async ({ request }) => {
      const q = new globalThis.URL(request.url).searchParams.get('q') ?? '';
      if (q === held) await heldResponse.promise;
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
  const latest = TestBed.runInInjectionContext(() =>
    subject ? latestValue(resource, subject) : latestValue(resource),
  );
  return { query, resource, latest, release: heldResponse.resolve };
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
    release();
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

describe('latestValue with a subject', () => {
  it('holds the last value while the same subject reloads', async () => {
    const owner = signal('issue-1');
    const { query, latest, release } = setup('b', () => owner());
    await settled(latest, { q: 'a' });

    query.set('b');
    TestBed.tick();

    expect(latest()).toEqual({ q: 'a' });
    release();
    await settled(latest, { q: 'b' });
  });

  it('drops the last value when the subject changes', async () => {
    const owner = signal('issue-1');
    const { query, latest, release } = setup('b', () => owner());
    await settled(latest, { q: 'a' });

    owner.set('issue-2');
    query.set('b');
    TestBed.tick();

    expect(latest()).toBeUndefined();
    release();
    await settled(latest, { q: 'b' });
  });
});
