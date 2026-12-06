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

export interface ParamCodec<T> {
  parse(raw: readonly string[]): T;
  format(value: T): string | string[] | null;
}

export type UrlSchema = Record<string, ParamCodec<unknown>>;

export type UrlValues<S extends UrlSchema> = {
  [K in keyof S]: S[K] extends ParamCodec<infer T> ? T : never;
};

export const param = {
  string(fallback = ''): ParamCodec<string> {
    return {
      parse: (raw) => raw[0] ?? fallback,
      format: (value) => (value === fallback ? null : value),
    };
  },

  oneOf<const T extends string>(values: readonly T[], fallback: T): ParamCodec<T> {
    return {
      parse: (raw) => (values.includes(raw[0] as T) ? (raw[0] as T) : fallback),
      format: (value) => (value === fallback ? null : value),
    };
  },

  flag(): ParamCodec<boolean> {
    return {
      parse: (raw) => raw[0] === 'true',
      format: (value) => (value ? 'true' : null),
    };
  },

  number(): ParamCodec<number | undefined> {
    return {
      parse: (raw) => toNumber(raw[0]),
      format: (value) => (value == null ? null : String(value)),
    };
  },

  strings(): ParamCodec<string[]> {
    return {
      parse: (raw) => raw.filter((entry) => entry !== ''),
      format: (value) => (value.length ? value : null),
    };
  },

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

function occurrences(params: Params, key: string): string[] {
  const raw: unknown = params[key];
  if (raw == null) return [];
  return Array.isArray(raw) ? raw.map(String) : [String(raw)];
}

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

export function parseParams<S extends UrlSchema>(schema: S, params: Params): UrlValues<S> {
  return Object.fromEntries(
    Object.entries(schema).map(([key, codec]) => [key, codec.parse(occurrences(params, key))]),
  ) as UrlValues<S>;
}

export interface UrlState<S extends UrlSchema> {
  select<K extends keyof S>(key: K): Signal<UrlValues<S>[K]>;

  readonly value: Signal<UrlValues<S>>;

  readonly params: Signal<Params>;

  set(patch: Partial<UrlValues<S>>, options?: { replaceUrl?: boolean }): void;
}

export function urlState<S extends UrlSchema>(schema: S): UrlState<S> {
  const router = inject(Router);
  const route = inject(ActivatedRoute);
  const queryParams = toSignal(route.queryParams, { initialValue: route.snapshot.queryParams });

  const keys = Object.keys(schema) as (keyof S & string)[];
  const selected = new Map<keyof S, Signal<unknown>>(
    keys.map((key) => [
      key,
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
  readonly text: Signal<string>;

  readonly query: Signal<string>;

  type(text: string): void;

  clear(): void;
}

export function urlSearch(key = 'query', debounceMs = 300): UrlSearch {
  const router = inject(Router);
  const route = inject(ActivatedRoute);
  const codec = param.string();
  const read = (params: Params) => codec.parse(occurrences(params, key));

  const initial = read(route.snapshot.queryParams);
  const text = signal(initial);
  const query = signal(initial);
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

  const commit = (typed: string) => {
    if (typed === settled) return;
    settled = typed;
    query.set(typed);
    void router.navigate([], {
      queryParams: { [key]: codec.format(typed) },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  };

  return {
    text: text.asReadonly(),
    query: query.asReadonly(),
    type(typed) {
      text.set(typed);
      clearTimeout(pending);
      pending = setTimeout(() => commit(typed), debounceMs);
    },
    clear() {
      clearTimeout(pending);
      text.set('');
      commit('');
    },
  };
}
