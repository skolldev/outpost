import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { http, HttpResponse } from 'msw/http';

import { watchNetwork } from '../../mocks/network';
import { server } from '../../mocks/node';
import { SessionUser } from './models';
import { Session } from './session';

const ME = '*/api/internal/auth/me';
const USER: SessionUser = { email: 'me@example.com', role: 'member' };

const FAILURES = [
  { name: 'a 500', respond: () => new HttpResponse(null, { status: 500 }) },
  { name: 'a 502', respond: () => new HttpResponse(null, { status: 502 }) },
  { name: 'a network failure', respond: () => HttpResponse.error() },
];

describe('Session.ensureLoaded', () => {
  function setup(): Session {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideRouter([])] });
    return TestBed.inject(Session);
  }

  it('resolves the signed-in user and asks the server once', async () => {
    server.use(http.get(ME, () => HttpResponse.json(USER)));
    const network = watchNetwork();
    const session = setup();

    await expect(session.ensureLoaded()).resolves.toEqual(USER);
    await expect(session.ensureLoaded()).resolves.toEqual(USER);

    await network.idle();
    expect(network.paths).toEqual(['/auth/me']);
  });

  it('takes a 401 as signed out and asks the server once', async () => {
    server.use(http.get(ME, () => new HttpResponse(null, { status: 401 })));
    const network = watchNetwork();
    const session = setup();

    await expect(session.ensureLoaded()).resolves.toBeNull();
    await expect(session.ensureLoaded()).resolves.toBeNull();

    await network.idle();
    expect(network.paths).toEqual(['/auth/me']);
  });

  it.each(FAILURES)('rejects on $name and checks again next time', async ({ respond }) => {
    server.use(http.get(ME, respond));
    const session = setup();

    await expect(session.ensureLoaded()).rejects.toThrow();

    server.use(http.get(ME, () => HttpResponse.json(USER)));
    await expect(session.ensureLoaded()).resolves.toEqual(USER);
  });
});
