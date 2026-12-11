import { httpResource, provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { waitFor } from '@testing-library/angular';
import { http, HttpResponse } from 'msw/http';

import { server } from '../../mocks/node';
import { valueOr } from './value-or';

function setup() {
  server.use(
    http.get('*/api/internal/things', ({ request }) => {
      const q = new URL(request.url).searchParams.get('q');
      return q === 'broken' ? new HttpResponse(null, { status: 500 }) : HttpResponse.json([q]);
    }),
  );
  TestBed.configureTestingModule({ providers: [provideHttpClient()] });
  const query = signal<string | undefined>('a');
  const resource = TestBed.runInInjectionContext(() =>
    httpResource<string[]>(
      () => {
        const q = query();
        return q === undefined ? undefined : { url: '/api/internal/things', params: { q } };
      },
      { defaultValue: [] },
    ),
  );
  const value = TestBed.runInInjectionContext(() => valueOr(resource, ['fallback']));
  return { query, resource, value };
}

async function settled(read: () => unknown, expected: unknown) {
  await waitFor(() => {
    TestBed.tick();
    expect(read()).toEqual(expected);
  });
}

describe('valueOr', () => {
  it('reads the loaded value', async () => {
    const { value } = setup();

    await settled(value, ['a']);
  });

  it('answers the fallback once the request fails, where value() throws', async () => {
    const { query, resource, value } = setup();
    await settled(value, ['a']);

    query.set('broken');
    await settled(() => resource.status(), 'error');

    expect(() => resource.value()).toThrow();
    expect(value()).toEqual(['fallback']);
  });

  it('reads the loaded value again once a later request succeeds', async () => {
    const { query, value } = setup();
    query.set('broken');
    await settled(value, ['fallback']);

    query.set('b');

    await settled(value, ['b']);
  });

  it('drops the previous value while a changed request loads', async () => {
    const { query, resource, value } = setup();
    await settled(value, ['a']);

    query.set('b');
    TestBed.tick();

    expect(resource.isLoading()).toBe(true);
    expect(value()).toEqual([]);
  });
});
