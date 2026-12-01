// Filter state lives in the URL so every view is shareable. This is the one place
// that reads it, validates it and writes it back: a page declares its query params
// once, as a schema of codecs, and gets typed signals and a setter from that.

import { DestroyRef, Signal, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  NavigationEnd,
  PRIMARY_OUTLET,
  Params,
  Router,
  UrlTree,
} from '@angular/router';
import { filter, map } from 'rxjs';

/**
 * How one query param is read from the URL and written back to it.
 *
 * `parse` gets every occurrence of the param — none when it is absent, one for
 * `a=x`, several for `a=x&a=y` — and never throws: a hand-edited URL is input, so
 * anything it cannot read becomes the default. `format` returns `null` to leave the
 * param out, which is how a default stays out of the URL.
 */
export interface ParamCodec<T> {
  parse(raw: readonly string[]): T;
  format(value: T): string | string[] | null;
}

/** A page's query params: one codec per key. */
export type UrlSchema = Record<string, ParamCodec<unknown>>;

/** The parsed values a schema yields. */
export type UrlValues<S extends UrlSchema> = {
  [K in keyof S]: S[K] extends ParamCodec<infer T> ? T : never;
};

export const param = {
  /** Free text; the fallback is left out of the URL. */
  string(fallback = ''): ParamCodec<string> {
    return {
      parse: (raw) => raw[0] ?? fallback,
      format: (value) => (value === fallback ? null : value),
    };
  },

  /**
   * One of a fixed set, so a value the page does not offer never reaches a request.
   * An empty string may be a member: `status=` (present, empty) is then a choice,
   * distinct from the param being absent, which is the fallback.
   */
  oneOf<const T extends string>(values: readonly T[], fallback: T): ParamCodec<T> {
    return {
      parse: (raw) => (values.includes(raw[0] as T) ? (raw[0] as T) : fallback),
      format: (value) => (value === fallback ? null : value),
    };
  },

  /** On only as `=true`; off is the param's absence. */
  flag(): ParamCodec<boolean> {
    return {
      parse: (raw) => raw[0] === 'true',
      format: (value) => (value ? 'true' : null),
    };
  },

  /** A number, or `undefined` when absent, blank or not a number. */
  number(): ParamCodec<number | undefined> {
    return {
      parse: (raw) => toNumber(raw[0]),
      format: (value) => (value == null ? null : String(value)),
    };
  },

  /** A repeated param (`a=x&a=y`); blanks are dropped and none means the param is absent. */
  strings(): ParamCodec<string[]> {
    return {
      parse: (raw) => raw.filter((entry) => entry !== ''),
      format: (value) => (value.length ? value : null),
    };
  },

  /** A repeated numeric param; entries that are not numbers are dropped. */
  numbers(): ParamCodec<number[]> {
    return {
      parse: (raw) => raw.map(toNumber).filter((entry) => entry !== undefined),
      format: (value) => (value.length ? value.map(String) : null),
    };
  },
};

function toNumber(raw: string | undefined): number | undefined {
  if (raw == null || raw.trim() === '') return undefined;
  const value = Number(raw);
  return Number.isNaN(value) ? undefined : value;
}

/** Every occurrence of `key` in the router's query params, as `ParamCodec.parse` takes them. */
function occurrences(params: Params, key: string): string[] {
  const raw: unknown = params[key];
  if (raw == null) return [];
  return Array.isArray(raw) ? raw.map(String) : [String(raw)];
}

/**
 * `values` as query params, with `null` for each one that should be left out — the
 * shape `Router.navigate` merges, where `null` removes a param.
 */
export function formatParams<S extends UrlSchema>(
  schema: S,
  values: Partial<UrlValues<S>>,
): Params {
  const params: Params = {};
  for (const [key, value] of Object.entries(values)) {
    params[key] = schema[key].format(value);
  }
  return params;
}

export interface UrlState<S extends UrlSchema> {
  /**
   * One param as a signal. It changes only when its parsed value does — not when
   * some other param in the URL changes — so a request built from it stays stable.
   */
  select<K extends keyof S>(key: K): Signal<UrlValues<S>[K]>;

  /** Every param of the schema, parsed. */
  readonly value: Signal<UrlValues<S>>;

  /** The current values as query params, defaults left out — what a link carries. */
  readonly params: Signal<Params>;

  /**
   * Writes `patch` to the URL, leaving every other param as it is. `replaceUrl`
   * swaps the current history entry rather than adding one, for changes that would
   * otherwise bury the Back button — a search box, a drag.
   */
  set(patch: Partial<UrlValues<S>>, options?: { replaceUrl?: boolean }): void;
}

/**
 * The query params named by `schema`, as typed signals over the current URL.
 * Call it in an injection context (a field initializer or constructor).
 */
export function urlState<S extends UrlSchema>(schema: S): UrlState<S> {
  const router = inject(Router);
  const route = inject(ActivatedRoute);
  const queryParams = toSignal(route.queryParams, { initialValue: route.snapshot.queryParams });

  const keys = Object.keys(schema) as (keyof S & string)[];
  const selected = new Map<keyof S, Signal<unknown>>(
    keys.map((key) => [
      key,
      // Parsed values are small and plain, so structural equality is cheap, and it is
      // what keeps a fresh-but-identical array from looking like a change.
      computed(() => schema[key].parse(occurrences(queryParams(), key)), { equal: sameValue }),
    ]),
  );

  const select = <K extends keyof S>(key: K) => selected.get(key) as Signal<UrlValues<S>[K]>;

  const value = computed(
    () => Object.fromEntries(keys.map((key) => [key, select(key)()])) as UrlValues<S>,
  );

  const params = computed(() =>
    Object.fromEntries(
      Object.entries(formatParams(schema, value())).filter(([, formatted]) => formatted !== null),
    ),
  );

  return {
    select,
    value,
    params,
    set(patch, options) {
      void router.navigate([], {
        queryParams: formatParams(schema, patch),
        queryParamsHandling: 'merge',
        replaceUrl: options?.replaceUrl,
      });
    },
  };
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The current page's path — the primary outlet's segments, without query, fragment
 * or matrix params — updated when a navigation completes. For a value that should
 * follow the page but not the page's filters.
 */
export function urlPath(): Signal<string> {
  const router = inject(Router);
  const read = () => pathOf(router.parseUrl(router.url));
  return toSignal(
    router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(read),
    ),
    { initialValue: read() },
  );
}

function pathOf(tree: UrlTree): string {
  const segments = tree.root.children[PRIMARY_OUTLET]?.segments ?? [];
  return '/' + segments.map((segment) => segment.path).join('/');
}

export interface UrlSearch {
  /** What the box shows, updated on every keystroke. */
  readonly text: Signal<string>;

  /**
   * What to search for: `text` once typing has paused, so a request reads this and
   * does not fire per keystroke.
   */
  readonly query: Signal<string>;

  /** The box's change handler. */
  type(text: string): void;
}

/**
 * A search box bound to a query param in both directions (ADR 0008 — a filter box is
 * not a form). Typing reaches `query` and the URL after `debounceMs`, replacing the
 * history entry rather than adding one per pause; a URL change from elsewhere — Back,
 * a link to this page — shows up in the box at once.
 */
export function urlSearch(key = 'query', debounceMs = 300): UrlSearch {
  const router = inject(Router);
  const route = inject(ActivatedRoute);
  const codec = param.string();
  const read = (params: Params) => codec.parse(occurrences(params, key));

  const initial = read(route.snapshot.queryParams);
  const text = signal(initial);
  const query = signal(initial);
  // The value the URL and `query` last agreed on, so our own write coming back
  // round the router is told apart from a change made elsewhere.
  let settled = initial;
  let pending: ReturnType<typeof setTimeout> | undefined;

  route.queryParams.pipe(takeUntilDestroyed()).subscribe((params) => {
    const fromUrl = read(params);
    if (fromUrl === settled) return;
    clearTimeout(pending);
    settled = fromUrl;
    text.set(fromUrl);
    query.set(fromUrl);
  });

  inject(DestroyRef).onDestroy(() => clearTimeout(pending));

  return {
    text: text.asReadonly(),
    query: query.asReadonly(),
    type(typed) {
      text.set(typed);
      clearTimeout(pending);
      pending = setTimeout(() => {
        if (typed === settled) return;
        settled = typed;
        query.set(typed);
        void router.navigate([], {
          queryParams: { [key]: codec.format(typed) },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
      }, debounceMs);
    },
  };
}
