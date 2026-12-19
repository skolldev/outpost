import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';

import { AppTelemetry } from './app-telemetry';
import { SelfMonitoring } from './self-monitoring';

@Component({ template: '' })
class Page {}

const log = vi.fn();

function start(): Router {
  TestBed.configureTestingModule({
    providers: [
      { provide: SelfMonitoring, useValue: { log } },
      provideRouter([
        { path: 'issues', component: Page },
        { path: 'issues/:id', component: Page },
        { path: 'kept-out', component: Page, canActivate: [() => false] },
        { path: 'broken', loadComponent: () => Promise.reject(new Error('chunk')) },
      ]),
    ],
  });
  TestBed.inject(AppTelemetry).start();
  return TestBed.inject(Router);
}

const lines = () => log.mock.calls.map(([level, message]) => `${level} ${message}`);

beforeEach(() => log.mockReset());

describe('AppTelemetry', () => {
  it('logs each page by its route and names the filters without their values', async () => {
    const router = start();

    await router.navigateByUrl('/issues?query=private&level=error');
    await router.navigateByUrl('/issues/42');

    expect(lines()).toEqual(['info UI started', 'info Page opened', 'info Page opened']);
    expect(log.mock.calls[1][2]).toMatchObject({
      route: '/issues/',
      from: 'page load',
      filters: 'level,query',
    });
    expect(log.mock.calls[2][2]).toMatchObject({ route: '/issues/:id/', from: '/issues/' });
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });

  it('logs a filter change on the same page as a detail', async () => {
    const router = start();

    await router.navigateByUrl('/issues');
    await router.navigateByUrl('/issues?level=error');

    expect(lines().at(-1)).toBe('debug Page filters changed');
  });

  it('logs cancelled and failed navigations', async () => {
    const router = start();

    await router.navigateByUrl('/kept-out');
    expect(lines().at(-1)).toBe('debug Navigation cancelled');
    expect(log.mock.calls.at(-1)?.[2]).toMatchObject({ reason: 'GuardRejected' });

    await router.navigateByUrl('/broken').catch(() => null);
    expect(lines().at(-1)).toBe('error Navigation failed');
  });

  it('logs the browser losing and regaining its connection', () => {
    start();

    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));

    expect(lines().slice(1)).toEqual(['info Browser went offline', 'info Browser back online']);
  });
});
