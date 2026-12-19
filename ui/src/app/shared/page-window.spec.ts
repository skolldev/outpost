import { Location } from '@angular/common';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { GlobalFilters } from '../core/filters';
import { WINDOW_PARAM } from '../core/time-window';
import { urlState } from '../core/url-state';
import { pageWindow } from './page-window';

const WINDOW = '2026-07-01T10:00:00.000Z..2026-07-01T10:30:00.000Z';

@Component({ changeDetection: ChangeDetectionStrategy.OnPush, template: '' })
class WindowedPage {
  private readonly url = urlState({ window: WINDOW_PARAM });
  readonly chips = pageWindow({
    window: this.url.select('window'),
    clear: () => this.url.set({ window: null }, { replaceUrl: true }),
  });
}

async function open(query: string) {
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: 'list', component: WindowedPage }])],
  });
  TestBed.inject(Router).setUpLocationChangeListener();
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl(`/list?${query}`, WindowedPage);
  return { harness, page };
}

const url = () => TestBed.inject(Router).url;

async function settle(harness: RouterTestingHarness) {
  harness.detectChanges();
  await harness.fixture.whenStable();
}

describe('pageWindow', () => {
  it('keeps the window a link opens the page with', async () => {
    const { harness, page } = await open(`range=24h&window=${WINDOW}`);
    await settle(harness);

    expect(page.chips()).toHaveLength(1);
    expect(url()).toContain('window=');
  });

  it('keeps the window when the Project changes', async () => {
    const { harness, page } = await open(`window=${WINDOW}`);
    await settle(harness);

    TestBed.inject(GlobalFilters).setProjects([2]);
    await settle(harness);

    expect(url()).toContain('project=2');
    expect(page.chips()).toHaveLength(1);
  });

  it('clears the window when a range is picked, and Back brings both back', async () => {
    const { harness, page } = await open(`range=24h&window=${WINDOW}`);
    await settle(harness);

    TestBed.inject(GlobalFilters).setRange('7d');
    await settle(harness);
    await settle(harness);
    expect(url()).toBe('/list?range=7d');
    expect(page.chips()).toEqual([]);

    TestBed.inject(Location).back();
    await vi.waitFor(() => expect(url()).toContain('range=24h'));
    await settle(harness);
    expect(url()).toContain('window=');
    expect(page.chips()).toHaveLength(1);
  });

  it('keeps a window that arrives together with another range', async () => {
    const { harness, page } = await open('range=24h');
    await settle(harness);

    await harness.navigateByUrl(`/list?range=7d&window=${WINDOW}`);
    await settle(harness);

    expect(page.chips()).toHaveLength(1);
  });
});
