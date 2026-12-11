import { http, HttpResponse } from 'msw/http';

import { held } from './deferred';
import { watchNetwork } from './network';
import { server } from './node';

const BASE = 'http://localhost/api/internal';

describe('watchNetwork', () => {
  it('records each request path below the internal API', async () => {
    server.use(http.get(`${BASE}/projects`, () => HttpResponse.json([])));
    const network = watchNetwork();

    await fetch(`${BASE}/projects?limit=1`);
    await network.idle();

    expect(network.paths).toEqual(['/projects']);
  });

  it('is idle only once a request still in flight has been answered', async () => {
    const call = held();
    server.use(http.get(`${BASE}/logs`, () => call.answer(() => HttpResponse.json([]))));
    const network = watchNetwork();
    let idle = false;

    void fetch(`${BASE}/logs`);
    await call.requested;
    const settled = network.idle().then(() => (idle = true));
    await new Promise((resolve) => setTimeout(resolve));
    expect(idle).toBe(false);
    call.release();

    await settled;
    expect(idle).toBe(true);
  });

  it('waits for a request that a finished one starts', async () => {
    server.use(
      http.get(`${BASE}/first`, () => HttpResponse.json({})),
      http.get(`${BASE}/second`, () => HttpResponse.json({})),
    );
    const network = watchNetwork();

    void fetch(`${BASE}/first`).then(() => fetch(`${BASE}/second`));
    await network.idle();

    expect(network.paths).toEqual(['/first', '/second']);
  });

  it('forgets what it recorded on clear', async () => {
    server.use(http.get(`${BASE}/projects`, () => HttpResponse.json([])));
    const network = watchNetwork();
    await fetch(`${BASE}/projects`);
    await network.idle();

    network.clear();

    expect(network.paths).toEqual([]);
  });
});
