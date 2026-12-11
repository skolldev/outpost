import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { http, HttpResponse } from 'msw/http';

import { held } from '../../mocks/deferred';
import { server } from '../../mocks/node';
import { Project } from './models';
import { ProjectsStore } from './projects';

const BASE = '*/api/internal';

const SHOP: Project = {
  id: 1,
  slug: 'shop',
  name: 'Shop',
  platform: null,
  created_at: '2026-01-01T00:00:00Z',
};

function loadStore(respond: () => Response): { store: ProjectsStore; answered: Promise<void> } {
  const call = held();
  call.release();
  server.use(http.get(`${BASE}/projects`, () => call.answer(respond)));
  TestBed.configureTestingModule({ providers: [provideHttpClient()] });
  const store = TestBed.inject(ProjectsStore);
  store.projects();
  TestBed.tick();
  return { store, answered: call.answered };
}

describe('ProjectsStore', () => {
  it('names projects and tells when there are several', async () => {
    const { store, answered } = loadStore(() =>
      HttpResponse.json([SHOP, { ...SHOP, id: 2, name: 'Billing' }]),
    );
    await answered;

    expect(store.name(2)).toBe('Billing');
    expect(store.severalProjects()).toBe(true);
  });

  it('does not count a single project as several', async () => {
    const { store, answered } = loadStore(() => HttpResponse.json([SHOP]));
    await answered;

    expect(store.severalProjects()).toBe(false);
  });

  it('reads a failed load as no projects instead of throwing', async () => {
    const { store, answered } = loadStore(() => new HttpResponse(null, { status: 500 }));
    await answered;

    expect(store.projects()).toEqual([]);
    expect(store.severalProjects()).toBe(false);
    expect(store.name(1)).toBe('project 1');
  });
});
