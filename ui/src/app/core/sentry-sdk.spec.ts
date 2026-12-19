import { HttpErrorResponse } from '@angular/common/http';
import { Component, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { close, flush, getActiveSpan, getRootSpan, spanToJSON } from '@sentry/angular';

import { Reporter } from './self-monitoring';
import { startSentry } from './sentry-sdk';

@Component({ template: '' })
class Page {}

const config = {
  dsn: 'https://key@watcher.test/2',
  environment: 'dogfood',
  release: 'outpost@1.2.3',
  traces_sample_rate: 1,
};

let sent: string[];

async function start(): Promise<Reporter> {
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: 'invite/:secret', component: Page }])],
  });
  await TestBed.inject(Router).navigateByUrl('/invite/s3cret');
  return startSentry(config, TestBed.inject(EnvironmentInjector), (_url, request) => {
    sent.push(String(request?.body));
    return Promise.resolve(new Response(null, { status: 200 }));
  });
}

beforeEach(() => {
  sent = [];
});

afterEach(async () => {
  await close();
});

describe('startSentry', () => {
  it('sends errors named after the route, without secrets from URLs', async () => {
    const reporter = await start();

    reporter.capture(new Error('Cannot open http://outpost.test/invite/s3cret?query=private'));
    await flush(1000);

    const body = sent.join('\n');
    expect(body).toContain('"transaction":"/invite/:secret/"');
    expect(body).toContain('outpost@1.2.3');
    expect(body).toContain('dogfood');
    expect(body).not.toContain('s3cret');
    expect(body).not.toContain('private');
  });

  it('names the page load after a route whose component was still loading', async () => {
    let finishLoading!: (page: typeof Page) => void;
    const loading = new Promise<typeof Page>((resolve) => (finishLoading = resolve));
    const resolved = new Promise<void>((resolve) => {
      TestBed.configureTestingModule({
        providers: [
          provideRouter([
            {
              path: 'issues/:id',
              loadComponent: () => {
                resolve();
                return loading;
              },
            },
          ]),
        ],
      });
    });
    const navigation = TestBed.inject(Router).navigateByUrl('/issues/42');
    await resolved;
    startSentry(config, TestBed.inject(EnvironmentInjector), () =>
      Promise.resolve(new Response(null, { status: 200 })),
    );

    finishLoading(Page);
    await navigation;

    expect(spanToJSON(getRootSpan(getActiveSpan()!)).name).toBe('/issues/:id/');
  });

  it('sends log lines with their attributes and scrubs URLs in them', async () => {
    const reporter = await start();

    reporter.log('debug', 'Page opened /reset/s3cret', { route: '/reset/:secret/' });
    await flush(1000);

    const body = sent.join('\n');
    expect(body).toContain('Page opened /reset/:secret');
    expect(body).toContain('"level":"debug"');
    expect(body).not.toContain('s3cret');
  });

  it('groups every failed chunk load into one Issue', async () => {
    const reporter = await start();

    reporter.capture(new TypeError('Failed to fetch dynamically imported module: /chunk-A.js'));
    await flush(1000);

    expect(sent.join('\n')).toContain('"fingerprint":["chunk-load-failed"]');
  });

  it('leaves failed requests to the server to report', async () => {
    const reporter = await start();

    reporter.capture(new HttpErrorResponse({ status: 500, url: '/api/internal/issues' }));
    await flush(1000);

    expect(sent.join('\n')).not.toContain('HttpErrorResponse');
    expect(sent.join('\n')).not.toContain('"exception"');
  });
});
