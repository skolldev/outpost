import { ErrorHandler } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { http, HttpResponse } from 'msw';

import { server } from '../../mocks/node';
import { MonitoredErrorHandler, SelfMonitoring, SENTRY_SDK } from './self-monitoring';

const startSentry = vi.fn();

const config = {
  dsn: 'https://key@watcher.test/2',
  environment: 'dogfood',
  release: 'outpost@1.2.3',
  traces_sample_rate: 1,
};

function answer(respond: () => Response): void {
  server.use(http.get('/api/internal/self-monitoring', respond));
}

beforeEach(() => {
  startSentry.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  TestBed.configureTestingModule({
    providers: [
      { provide: ErrorHandler, useClass: MonitoredErrorHandler },
      { provide: SENTRY_SDK, useValue: () => Promise.resolve({ startSentry }) },
    ],
  });
});

afterEach(() => vi.restoreAllMocks());

describe('SelfMonitoring', () => {
  it('does not start the SDK when no DSN is configured', async () => {
    answer(() => new HttpResponse(null, { status: 204 }));

    await TestBed.inject(SelfMonitoring).start();

    expect(startSentry).not.toHaveBeenCalled();
  });

  it('leaves the app alone when its settings cannot be read', async () => {
    answer(() => HttpResponse.error());

    await expect(TestBed.inject(SelfMonitoring).start()).resolves.toBeNull();
  });

  it('reports an error thrown while the SDK is still loading', async () => {
    const capture = vi.fn();
    const log = vi.fn();
    startSentry.mockReturnValue({ capture, log });
    answer(() => HttpResponse.json(config));
    const error = new Error('early');

    const started = TestBed.inject(SelfMonitoring).start();
    TestBed.inject(ErrorHandler).handleError(error);
    TestBed.inject(SelfMonitoring).log('info', 'early line', { count: 1 });
    await started;

    await vi.waitFor(() => expect(capture).toHaveBeenCalledWith(error));
    expect(log).toHaveBeenCalledWith('info', 'early line', { count: 1 });
    expect(startSentry.mock.calls[0][0]).toEqual(config);
    expect(console.error).toHaveBeenCalled();
  });
});
