import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { http, HttpResponse } from 'msw';
import { firstValueFrom } from 'rxjs';

import { server } from '../../mocks/node';
import { apiTelemetryInterceptor, endpointTemplate } from './api-telemetry';
import { SelfMonitoring } from './self-monitoring';

const log = vi.fn();

async function request(respond: () => Response, url = '/api/internal/issues/42'): Promise<void> {
  server.use(http.get('/api/internal/issues/:id', respond));
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([apiTelemetryInterceptor])),
      { provide: SelfMonitoring, useValue: { log } },
    ],
  });
  await firstValueFrom(TestBed.inject(HttpClient).get(url)).catch(() => null);
}

beforeEach(() => log.mockReset());

describe('apiTelemetryInterceptor', () => {
  it('logs an answer by endpoint, without ids or search text', async () => {
    await request(() => HttpResponse.json({}), '/api/internal/issues/42?query=private');

    expect(log).toHaveBeenCalledExactlyOnceWith('debug', 'API request answered', {
      method: 'GET',
      endpoint: '/api/internal/issues/:id',
      status: 200,
      duration_ms: expect.any(Number),
    });
  });

  it.each([
    [500, 'error'],
    [400, 'warn'],
    [401, 'debug'],
    [404, 'debug'],
    [409, 'debug'],
  ])('logs a %i as %s', async (status, level) => {
    await request(() => HttpResponse.json({ detail: 'private' }, { status }));

    expect(log).toHaveBeenCalledExactlyOnceWith(
      level,
      'API request failed',
      expect.objectContaining({ status }),
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });

  it('logs an unreachable server as a warning and an unreadable answer as an error', async () => {
    await request(() => HttpResponse.error());
    expect(log).toHaveBeenLastCalledWith('warn', 'API request failed', expect.anything());

    TestBed.resetTestingModule();
    await request(() => new HttpResponse('<html>', { status: 200 }));
    expect(log).toHaveBeenLastCalledWith('error', 'API request failed', expect.anything());
  });
});

describe('endpointTemplate', () => {
  it.each([
    ['/api/internal/traces/4bf92f3577b34da6', '/api/internal/traces/:id'],
    ['/api/internal/uptime-monitors/7/checks?x=1', '/api/internal/uptime-monitors/:id/checks'],
  ])('turns %s into %s', (url, template) => expect(endpointTemplate(url)).toBe(template));
});
