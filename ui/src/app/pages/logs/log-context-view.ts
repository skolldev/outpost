import {
  afterRenderEffect,
  computed,
  inject,
  linkedSignal,
  LOCALE_ID,
  Signal,
} from '@angular/core';
import { formatDate } from '@angular/common';
import { Params } from '@angular/router';

import { API_BASE } from '../../core/api-base';
import { environmentPhrase, GlobalFilters } from '../../core/filters';
import { CONTEXT_PADDINGS, ContextPadding, decodeBack, encodeBack } from '../../core/log-context';
import { KeysetList, keysetList, LoadFailure } from '../../core/keyset-list';
import { LogFilters, LogPage, LogRecord } from '../../core/models';
import { ProjectsStore } from '../../core/projects';
import { toQueryParams } from '../../core/query-params';
import { Shortcut, ShortcutGroup } from '../../shared/keyboard';

export const CONTEXT_KEYS = {
  widenContext: { keys: [']'], action: 'Widen the context' },
  leaveContext: { keys: ['Escape'], action: 'Leave context' },
} as const satisfies Record<string, Shortcut>;

export interface ContextTarget {
  id: string;
  at: string;
  atMs: number;
  padding: ContextPadding;
  wider: ContextPadding[];
  from: string;
  boundary: string;
  to: string;
}

export interface ContextProject {
  id: number;
  name: string;
  pressed: 'all' | 'only' | null;
}

export interface ContextWidening {
  label: string;
  params: Params;
}

export interface ContextHalf {
  readonly loading: Signal<boolean>;
  readonly failed: Signal<boolean>;
  readonly failure: Signal<LoadFailure | null>;
  readonly nextCursor: Signal<string | null>;
  readonly rows: Signal<LogRecord[]>;
  loadMore(): void;
  retry(): void;
}

export interface LogContext {
  readonly target: Signal<ContextTarget | null>;
  readonly older: ContextHalf;
  readonly newer: ContextHalf;
  readonly rows: Signal<LogRecord[]>;
  readonly label: Signal<string | null>;
  readonly scopeLabel: Signal<string>;
  readonly project: Signal<ContextProject | null>;
  readonly widenings: Signal<ContextWidening[]>;
  readonly fullListLink: Signal<Params | null>;
  readonly leaveLink: Signal<Params>;
  readonly backForLinks: Signal<string | null>;
  readonly sameTraceIds: Signal<ReadonlySet<string>>;
  readonly missingNotice: Signal<string | null>;
  readonly endOfResults: Signal<string | null>;
  readonly shortcuts: Signal<ShortcutGroup | null>;
}

const SECOND_MS = 1000;

function half(list: KeysetList<LogRecord>): ContextHalf {
  return {
    loading: list.loading,
    failed: list.failed,
    failure: list.failure,
    nextCursor: list.nextCursor,
    rows: list.items,
    loadMore: () => list.loadMore(),
    retry: () => list.retry(),
  };
}

const iso = (ms: number) => new Date(ms).toISOString();

export function logContext(options: {
  id: Signal<string>;
  at: Signal<string>;
  pad: Signal<number | undefined>;
  back: Signal<string>;
  levels: Signal<string[]>;
  query: Signal<string>;
  pageParams: Signal<Params>;
  host: HTMLElement;
}): LogContext {
  const filters = inject(GlobalFilters);
  const projects = inject(ProjectsStore);
  const locale = inject(LOCALE_ID);

  const target = computed<ContextTarget | null>(
    () => {
      const id = options.id();
      const at = options.at();
      const atMs = Date.parse(at);
      if (!id || Number.isNaN(atMs)) return null;
      const index = Math.max(
        0,
        CONTEXT_PADDINGS.findIndex((padding) => padding.seconds === options.pad()),
      );
      const padding = CONTEXT_PADDINGS[index];
      const padMs = padding.seconds * SECOND_MS;
      return {
        id,
        at,
        atMs,
        padding,
        wider: CONTEXT_PADDINGS.slice(index + 1),
        from: iso(atMs - padMs),
        boundary: iso(atMs + 1),
        to: iso(atMs + padMs),
      };
    },
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );

  const scope = (): LogFilters => ({
    project: filters.project(),
    environment: filters.environments(),
    level: options.levels(),
    query: options.query(),
  });

  const filterParams = (): Params => ({
    level: options.levels(),
    query: options.query() || undefined,
  });

  const older = keysetList<LogPage, LogRecord>({
    request: () => {
      const current = target();
      if (!current) return undefined;
      const params: LogFilters = { ...scope(), from: current.from, to: current.boundary };
      return { url: `${API_BASE}/logs`, params: toQueryParams<LogFilters>(params) };
    },
    items: (page) => page.logs,
  });

  const newer = keysetList<LogPage, LogRecord>({
    request: () => {
      const current = target();
      if (!current) return undefined;
      const params: LogFilters = {
        ...scope(),
        from: current.boundary,
        to: current.to,
        order: 'asc',
      };
      return { url: `${API_BASE}/logs`, params: toQueryParams<LogFilters>(params) };
    },
    items: (page) => page.logs,
  });

  const rows = computed(() => [...newer.items()].reverse().concat(older.items()));

  const targetRecord = computed(() => {
    const id = target()?.id;
    return older.items().find((record) => record.id === id);
  });

  const targetProjectId = linkedSignal<
    { target: string | undefined; seen: number | undefined },
    number | null
  >({
    source: () => ({ target: target()?.id, seen: targetRecord()?.project_id }),
    computation: (source, previous) =>
      source.seen ?? (previous && previous.source.target === source.target ? previous.value : null),
  });

  const project = computed<ContextProject | null>(() => {
    if (!target() || !projects.severalProjects()) return null;
    const selected = filters.project();
    const id = targetProjectId() ?? (selected.length === 1 ? selected[0] : null);
    if (id === null) return null;
    return {
      id,
      name: projects.name(id),
      pressed:
        selected.length === 0 ? 'all' : selected.length === 1 && selected[0] === id ? 'only' : null,
    };
  });

  const widenings = computed<ContextWidening[]>(() => {
    const current = target();
    if (!current) return [];
    return current.wider.map((wider) => ({
      label: wider.label,
      params: filters.linkParams({
        ...filterParams(),
        context: current.id,
        at: current.at,
        pad: wider.seconds,
        back: options.back() || undefined,
      }),
    }));
  });

  const fullListLink = computed<Params | null>(() => {
    const current = target();
    if (!current) return null;
    return filters.linkParams({ ...filterParams(), window: `${current.from}..${current.to}` });
  });

  const missingNotice = computed(() => {
    if (!target() || older.loading() || older.failed() || targetRecord()) return null;
    return options.levels().length > 0 || options.query().trim() !== ''
      ? 'Your level or search filter hides the target record.'
      : 'The target record isn’t in this window any more.';
  });

  let scrolledTo: string | null = null;
  afterRenderEffect(() => {
    const current = target();
    if (!current) {
      scrolledTo = null;
      return;
    }
    const view = `${current.id}|${current.padding.seconds}`;
    const settled = !older.loading() && !newer.loading();
    if (scrolledTo === view || !settled || !rows().some((r) => r.id === current.id)) return;
    scrolledTo = view;
    options.host.querySelector('tr[aria-current="true"]')?.scrollIntoView?.({ block: 'center' });
  });

  return {
    target,
    older: half(older),
    newer: half(newer),
    rows,
    label: computed(() => {
      const current = target();
      return current
        ? `${current.padding.label} around ${formatDate(current.atMs, 'MMM d, HH:mm:ss.SSS', locale)}`
        : null;
    }),
    scopeLabel: computed(() => environmentPhrase(filters.environments()) ?? 'in all environments'),
    project,
    widenings,
    fullListLink,
    leaveLink: computed(() => {
      const back = options.back();
      return back ? decodeBack(back) : filters.linkParams();
    }),
    backForLinks: computed(() => {
      if (target()) return options.back() || null;
      return (
        encodeBack({ ...filters.linkParams(), ...options.pageParams(), query: options.query() }) ||
        null
      );
    }),
    sameTraceIds: computed(() => {
      const record = targetRecord();
      const traceId = record?.trace_id;
      if (!record || !traceId) return new Set<string>();
      return new Set(
        rows()
          .filter((row) => row.id !== record.id && row.trace_id === traceId)
          .map((row) => row.id),
      );
    }),
    missingNotice,
    endOfResults: computed(() => {
      const current = target();
      return current ? `No older log records within ${current.padding.label}.` : null;
    }),
    shortcuts: computed(() => {
      const current = target();
      if (!current) return null;
      return {
        title: 'Context',
        shortcuts: current.wider.length
          ? [CONTEXT_KEYS.widenContext, CONTEXT_KEYS.leaveContext]
          : [CONTEXT_KEYS.leaveContext],
      };
    }),
  };
}
