import { HttpErrorResponse, httpResource } from '@angular/common/http';
import {
  Signal,
  WritableSignal,
  computed,
  effect,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';

import { QueryParams } from './query-params';

export interface KeysetRequest {
  url: string;
  params: QueryParams;
}

export type LoadFailure =
  { kind: 'http'; status: number } | { kind: 'unreachable' } | { kind: 'unreadable' };

function loadFailure(error: unknown): LoadFailure {
  if (!(error instanceof HttpErrorResponse)) return { kind: 'unreadable' };
  if (error.status === 0) return { kind: 'unreachable' };
  if (error.status >= 400) return { kind: 'http', status: error.status };
  return { kind: 'unreadable' };
}

export interface KeysetList<T> {
  readonly items: WritableSignal<T[]>;
  readonly loading: Signal<boolean>;
  readonly loadingFirstPage: Signal<boolean>;
  readonly nextCursor: Signal<string | null>;
  readonly failed: Signal<boolean>;
  readonly failure: Signal<LoadFailure | null>;
  loadMore(): void;
  retry(): void;
  restart(): void;
}

export function keysetList<P extends { next_cursor: string | null }, T>(options: {
  request: () => KeysetRequest | undefined;
  items: (page: P) => T[];
}): KeysetList<T> {
  const request = computed(options.request, {
    equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });

  const cursor = linkedSignal<KeysetRequest | undefined, string | undefined>({
    source: request,
    computation: () => undefined,
  });

  const restarts = signal(0);

  const page = httpResource<P>(() => {
    restarts();
    const current = request();
    const after = cursor();
    if (!current || !after) return current;
    return { url: current.url, params: { ...current.params, cursor: after } };
  });

  const loaded = computed(() => (page.hasValue() ? page.value() : undefined));
  const items = signal<T[]>([]);

  const failed = computed(() => page.status() === 'error');

  effect(() => {
    if (failed() && untracked(cursor) === undefined) items.set([]);
  });

  effect(() => {
    const latest = loaded();
    if (!latest) return;
    untracked(() => {
      const rows = options.items(latest);
      items.set(cursor() ? [...items(), ...rows] : rows);
    });
  });

  return {
    items,
    loading: page.isLoading,
    loadingFirstPage: computed(() => page.isLoading() && cursor() === undefined),
    nextCursor: computed(() => loaded()?.next_cursor ?? null),
    failed,
    failure: computed(() => (failed() ? loadFailure(page.error()) : null)),
    loadMore() {
      const next = loaded()?.next_cursor;
      if (next) cursor.set(next);
    },
    retry() {
      page.reload();
    },
    restart() {
      cursor.set(undefined);
      restarts.update((count) => count + 1);
    },
  };
}
