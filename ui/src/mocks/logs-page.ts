import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Params, provideRouter, Router } from '@angular/router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { afterEach, beforeEach, expect, vi } from 'vitest';

import { FakeGlobalFilters, provideGlobalFilters } from './global-filters';
import { startAt } from './initial-route';
import { server } from './node';
import {
  LogAttributeKeys,
  LogAttributeValues,
  LogPage,
  LogRecord,
  LogTimeline,
  Project,
  TraceDetail,
  TraceError,
} from '../app/core/models';
import { Session } from '../app/core/session';
import { LogsPage } from '../app/pages/logs/logs';

export const BASE = '*/api/internal';

export const SHOP: Project = {
  id: 1,
  slug: 'shop',
  name: 'Shop',
  platform: null,
  created_at: '2026-01-01T00:00:00Z',
};
export const BILLING: Project = { ...SHOP, id: 2, slug: 'billing', name: 'Billing' };

export const LOG: LogRecord = {
  id: 'log-1',
  project_id: 1,
  environment: 'prod',
  timestamp: '2026-07-01T00:00:00Z',
  trace_id: 'trace-abc',
  span_id: 'span-1',
  level: 'error',
  severity_number: 17,
  body: 'checkout failed for user',
  attributes: { 'cart.size': 3 },
  release: 'shop@1.0.0',
};

export function page(logs: LogRecord[], next: string | null = null): LogPage {
  return { logs, next_cursor: next };
}

export class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = FakeEventSource.CONNECTING;
  closed = false;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  open(): void {
    this.readyState = FakeEventSource.OPEN;
    this.onopen?.();
  }
  fail(readyState: number): void {
    this.readyState = readyState;
    this.onerror?.();
  }
  emit(record: LogRecord): void {
    this.onmessage?.({ data: JSON.stringify(record) } as MessageEvent<string>);
  }
  close(): void {
    this.closed = true;
  }
}

export function latestSource(): FakeEventSource {
  const source = FakeEventSource.instances.at(-1);
  if (!source) throw new Error('no live tail connection');
  return source;
}

export function rowToggle(body: string): HTMLElement {
  const row = screen.getAllByText(body)[0].closest('tr');
  if (!row) throw new Error(`no row for ${body}`);
  return within(row).getByRole('button');
}

export function liveStatus(): HTMLElement {
  const status = document.getElementById('logs-status');
  if (!status) throw new Error('no status readout');
  return status;
}

export function countStatus(): HTMLElement {
  const status = document.getElementById('logs-count');
  if (!status) throw new Error('no record count readout');
  return status;
}

export function recordRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('button[data-log-toggle]')];
}

export function chartHeader(): HTMLElement {
  return screen.getByText('Log volume by level').parentElement!;
}

export function shortcutGroups(dialog: HTMLElement): string[] {
  return within(dialog)
    .getAllByRole('heading', { level: 3 })
    .map((heading) => heading.textContent?.trim() ?? '');
}

export function announcer(): HTMLElement {
  const region = screen
    .getAllByRole('status')
    .find(
      (status) => !['logs-status', 'logs-count', 'logs-result-announcement'].includes(status.id),
    );
  if (!region) throw new Error('no copy announcer');
  return region;
}

export function resultAnnouncer(): HTMLElement {
  const region = document.getElementById('logs-result-announcement');
  if (!region) throw new Error('no result announcer');
  return region;
}

export function followedLinks(): string[] {
  const router = TestBed.inject(Router);
  const followed: string[] = [];
  vi.spyOn(router, 'navigateByUrl').mockImplementation((url) => {
    followed.push(typeof url === 'string' ? url : router.serializeUrl(url));
    return Promise.resolve(true);
  });
  return followed;
}

export function many(count: number, prefix: string): LogRecord[] {
  return Array.from({ length: count }, (_, i) => ({
    ...LOG,
    id: `${prefix}-${i}`,
    body: `${prefix} ${i}`,
  }));
}

export function bodies(): string[] {
  return within(screen.getByRole('table'))
    .getAllByRole('row')
    .map((row) => row.textContent?.replace(/\s+/g, ' ').trim() ?? '');
}

export const TIMELINE_FROM = '2026-07-01T00:00:00.000Z';

export function timeline(): LogTimeline {
  return {
    from: TIMELINE_FROM,
    to: '2026-07-01T01:00:00.000Z',
    bucket_seconds: 60,
    buckets: [{ start: '2026-07-01T00:10:00.000Z', counts: { error: 2, info: 5 } }],
  };
}

export async function timelineSvg(container: Element): Promise<Element> {
  return waitFor(() => {
    const svg = container.querySelector('app-log-timeline svg');
    if (!svg) throw new Error('no timeline rendered');
    return svg;
  });
}

export async function brush(
  container: Element,
  clientX: number,
  toClientX = clientX,
): Promise<void> {
  const svg = await timelineSvg(container);
  svg.getBoundingClientRect = () => ({ left: 0, width: 600 }) as DOMRect;
  fireEvent.pointerDown(svg, { clientX });
  fireEvent.pointerMove(svg, { clientX: toClientX });
  fireEvent.pointerUp(svg, { clientX: toClientX });
}

export function captureLogWindows(): { from: string | null; to: string | null }[] {
  const windows: { from: string | null; to: string | null }[] = [];
  server.use(
    http.get(`${BASE}/logs`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      windows.push({ from: params.get('from'), to: params.get('to') });
      return HttpResponse.json(page([LOG]));
    }),
  );
  return windows;
}

export async function renderLogs(
  options: { filters?: FakeGlobalFilters; role?: 'admin' | 'member'; queryParams?: Params } = {},
) {
  return render(LogsPage, {
    providers: [
      provideHttpClient(),
      provideRouter([]),
      provideGlobalFilters(options.filters),
      { provide: Session, useValue: { isAdmin: () => options.role === 'admin' } },
    ],
    ...(options.queryParams
      ? startAt(options.queryParams, [
          { path: '', children: [] },
          { path: 'logs', children: [] },
        ])
      : {}),
  });
}

export async function startLive(): Promise<FakeEventSource> {
  const count = FakeEventSource.instances.length;
  await userEvent.setup().click(screen.getByRole('switch', { name: 'Live tail' }));
  await waitFor(() => expect(FakeEventSource.instances).toHaveLength(count + 1));
  return latestSource();
}

export const SECOND: LogRecord = { ...LOG, id: 'log-2', body: 'payment declined' };

export function traceError(overrides: Partial<TraceError>): TraceError {
  return {
    id: 'evt-1',
    project_id: 1,
    issue_id: 7,
    environment: 'prod',
    timestamp: '2026-07-01T00:00:00Z',
    span_id: 'span-1',
    level: 'error',
    message: 'order 4711 has no customer',
    exception_type: 'IllegalStateException',
    ...overrides,
  };
}

export function traceWith(errors: TraceError[]): TraceDetail {
  return { trace_id: 'trace-abc', transactions: [], spans: [], errors, logs: [] };
}

export function answerTrace(trace: TraceDetail | 404): void {
  server.use(
    http.get(`${BASE}/traces/:id`, () =>
      trace === 404 ? new HttpResponse(null, { status: 404 }) : HttpResponse.json(trace),
    ),
  );
}

export async function expandAndFindRelated(
  body = 'checkout failed for user',
): Promise<HTMLElement> {
  await userEvent.setup().click(await screen.findByText(body));
  return screen.findByRole('navigation', { name: 'Related' });
}

export function hrefParams(link: HTMLElement): URLSearchParams {
  return new URL(link.getAttribute('href')!, 'http://outpost.test').searchParams;
}

export interface SuggestionRequests {
  readonly keys: URLSearchParams[];
  readonly values: URLSearchParams[];
}

export function answerSuggestions(
  keys: readonly string[],
  values: Readonly<Record<string, readonly string[]>> = {},
): SuggestionRequests {
  const requests: SuggestionRequests = { keys: [], values: [] };
  server.use(
    http.get(`${BASE}/logs/attribute-keys`, ({ request }) => {
      requests.keys.push(new URL(request.url).searchParams);
      return HttpResponse.json<LogAttributeKeys>({
        keys: keys.map((key, i) => ({ key, count: keys.length - i })),
      });
    }),
    http.get(`${BASE}/logs/attribute-values`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      requests.values.push(params);
      const answered = values[params.get('key') ?? ''] ?? [];
      return HttpResponse.json<LogAttributeValues>({
        values: answered.map((value, i) => ({ value, count: answered.length - i })),
        sampled_records: 100,
      });
    }),
  );
  return requests;
}

export function setUpLogsPage(): void {
  const realEventSource = globalThis.EventSource;

  beforeEach(() => {
    FakeEventSource.instances = [];
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
    server.use(
      http.get(`${BASE}/logs/timeline`, () => HttpResponse.json(timeline())),
      http.get(`${BASE}/projects`, () => HttpResponse.json([SHOP])),
    );
    answerTrace(traceWith([]));
    answerSuggestions([]);
  });

  afterEach(() => {
    globalThis.EventSource = realEventSource;
  });
}
