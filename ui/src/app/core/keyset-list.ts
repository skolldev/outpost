import { httpResource } from '@angular/common/http';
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

/** One page request of a keyset-paginated endpoint, without the cursor. */
export interface KeysetRequest {
  url: string;
  params: QueryParams;
}

export interface KeysetList<T> {
  /**
   * Every row loaded so far: page one after a request change, later pages appended.
   * Writable because a page may have another source of rows — the Logs live tail
   * prepends to it while the request is idle.
   */
  readonly items: WritableSignal<T[]>;
  readonly loading: Signal<boolean>;
  /** The cursor of the next page, or `null` on the last one. */
  readonly nextCursor: Signal<string | null>;
  loadMore(): void;
  /** Back to page one of the current request. */
  restart(): void;
}

/**
 * A "Load more" list over a keyset-paginated endpoint (`next_cursor` in, `cursor`
 * out). The cursor belongs to one exact request, so any change to `request` — a
 * filter, a sort, the time range — starts again from page one; nothing has to list
 * which fields those are. Returning `undefined` from `request` idles the list and
 * keeps the rows it has.
 *
 * Call it in an injection context.
 */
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

  const page = httpResource<P>(() => {
    const current = request();
    const after = cursor();
    if (!current || !after) return current;
    return { url: current.url, params: { ...current.params, cursor: after } };
  });

  const loaded = computed(() => (page.hasValue() ? page.value() : undefined));
  const items = signal<T[]>([]);

  effect(() => {
    const latest = loaded();
    if (!latest) return;
    // The cursor is read untracked so this runs when a response lands, not when the cursor is set.
    untracked(() => {
      const rows = options.items(latest);
      items.set(cursor() ? [...items(), ...rows] : rows);
    });
  });

  return {
    items,
    loading: page.isLoading,
    nextCursor: computed(() => loaded()?.next_cursor ?? null),
    loadMore() {
      const next = loaded()?.next_cursor;
      if (next) cursor.set(next);
    },
    restart() {
      cursor.set(undefined);
    },
  };
}
