import {
  Breadcrumb,
  EventDetail,
  SentryEventData,
  SentryException,
  StackFrame,
} from '../../core/models';

const CONTEXT_NAMES = ['browser', 'os', 'runtime', 'device'];
const CRUMB_CATEGORY_FITS = 14;
const CRUMB_TEXT_FITS = 40;

export type Entry = [key: string, value: string];

export interface ContextLine {
  readonly no: number;
  readonly text: string;
  readonly current: boolean;
}

export interface Frame {
  readonly kind: 'frame';
  readonly source: StackFrame;
  readonly vendor: boolean;
  readonly context: readonly ContextLine[] | null;
}

export interface VendorRun {
  readonly kind: 'vendor';
  readonly label: string;
  readonly frames: readonly Frame[];
}

export interface Stack {
  readonly exception: SentryException;
  readonly rows: readonly (Frame | VendorRun)[];
}

export interface Crumb {
  readonly time: Date | null;
  readonly category: string;
  readonly text: string;
  readonly data: readonly Entry[];
  readonly expandable: boolean;
}

export type Foldable = Frame | VendorRun | Crumb;

export interface EventContents {
  readonly symbolication: SymbolicationWarning | null;
  readonly stacks: readonly Stack[];
  readonly breadcrumbs: readonly Crumb[];
  readonly tags: readonly Entry[];
  readonly contexts: readonly { readonly name: string; readonly entries: readonly Entry[] }[];
  readonly openAtFirst: readonly Foldable[];
}

export interface SymbolicationWarning {
  readonly partial: boolean;
  readonly missing: readonly { readonly debug_id: string; readonly abs_path: string }[];
}

export function eventContents(event: EventDetail): EventContents {
  const stacks = listed(event.data.exception).reverse().map(stack);
  return {
    symbolication: symbolicationWarning(event),
    stacks,
    breadcrumbs: listed(event.data.breadcrumbs).map(crumb),
    tags: tags(event.data.tags),
    contexts: contexts(event.data),
    openAtFirst: stacks.length > 0 ? openAtFirst(stacks[0]) : [],
  };
}

function listed<T extends object>(raw: { values?: T[] } | T[] | undefined): T[] {
  const values = Array.isArray(raw) ? raw : raw?.values;
  return Array.isArray(values) ? values.filter((value) => value && typeof value === 'object') : [];
}

function symbolicationWarning(event: EventDetail): SymbolicationWarning | null {
  const status = event.symbolication_status;
  if (status !== 'missing_sourcemap' && status !== 'partial') return null;
  return {
    partial: status === 'partial',
    missing: event.data._outpost_symbolication?.missing ?? [],
  };
}

function stack(exception: SentryException): Stack {
  const newestFirst = listed(exception.stacktrace?.frames).reverse();
  return { exception, rows: foldVendorRuns(newestFirst) };
}

function foldVendorRuns(frames: readonly StackFrame[]): (Frame | VendorRun)[] {
  if (!frames.some((frame) => frame.in_app)) {
    return frames.map((source) => frame(source, source.in_app === false));
  }
  const runs: StackFrame[][] = [];
  for (const source of frames) {
    const run = runs.at(-1);
    if (!source.in_app && run && !run[0].in_app) run.push(source);
    else runs.push([source]);
  }
  return runs.map((run) => (run[0].in_app ? frame(run[0], false) : vendorRun(run)));
}

function vendorRun(run: readonly StackFrame[]): VendorRun {
  return {
    kind: 'vendor',
    label: `${run.length} ${run.length === 1 ? 'vendor frame' : 'vendor frames'}`,
    frames: run.map((source) => frame(source, true)),
  };
}

function frame(source: StackFrame, vendor: boolean): Frame {
  return { kind: 'frame', source, vendor, context: contextLines(source) };
}

function contextLines(source: StackFrame): ContextLine[] | null {
  if (source.context_line == null) return null;
  const pre = source.pre_context ?? [];
  const line = source.lineno ?? 0;
  return [...pre, source.context_line, ...(source.post_context ?? [])].map((text, index) => ({
    no: line - pre.length + index,
    text,
    current: index === pre.length,
  }));
}

function openAtFirst({ rows }: Stack): Foldable[] {
  const withContext = rows
    .flatMap((row) => (row.kind === 'frame' ? [row] : row.frames))
    .filter((frame) => frame.context);
  const first = withContext.find((frame) => frame.source.in_app) ?? withContext.at(0);
  if (!first) return [];
  const hidingFirst = rows.filter((row) => row.kind === 'vendor' && row.frames.includes(first));
  return [...hidingFirst, first];
}

function crumb(raw: Breadcrumb): Crumb {
  const category = raw.category || raw.type || '';
  const text = crumbText(raw);
  const data = raw.message && raw.data ? entries(raw.data) : [];
  return {
    time: crumbTime(raw),
    category,
    text,
    data,
    expandable:
      category.length > CRUMB_CATEGORY_FITS || text.length > CRUMB_TEXT_FITS || data.length > 0,
  };
}

function crumbText(raw: Breadcrumb): string {
  if (raw.message) return raw.message;
  return Object.entries(raw.data ?? {})
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(' ');
}

function crumbTime({ timestamp }: Breadcrumb): Date | null {
  if (timestamp == null) return null;
  const date = new Date(typeof timestamp === 'number' ? timestamp * 1000 : timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

function tags(raw: SentryEventData['tags'] | Entry[]): Entry[] {
  if (!raw) return [];
  return Array.isArray(raw) ? raw : Object.entries(raw);
}

function contexts({ user, contexts, request }: SentryEventData): EventContents['contexts'] {
  const sections: [string, Record<string, unknown> | undefined][] = [
    ['user', user],
    ...CONTEXT_NAMES.map((name): [string, Record<string, unknown> | undefined] => [
      name,
      contexts?.[name],
    ]),
    [
      'request',
      request?.url || request?.method ? { method: request.method, url: request.url } : undefined,
    ],
  ];
  return sections.flatMap(([name, section]) =>
    section && Object.keys(section).length > 0 ? [{ name, entries: entries(section) }] : [],
  );
}

function entries(raw: Record<string, unknown>): Entry[] {
  return Object.entries(raw)
    .filter(([, value]) => value != null && typeof value !== 'object')
    .map(([key, value]) => [key, String(value)]);
}
