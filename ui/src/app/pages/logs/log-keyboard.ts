import {
  afterNextRender,
  afterRenderEffect,
  computed,
  ElementRef,
  inject,
  Injector,
  Signal,
  signal,
  WritableSignal,
} from '@angular/core';

import { LogRecord } from '../../core/models';
import {
  Shortcut,
  ShortcutGroup,
  commandFor,
  isPageShortcut,
  matches,
} from '../../shared/keyboard';
import { TIMELINE_SHORTCUTS } from '../../shared/log-timeline';
import { HELP_SHORTCUT } from '../../shared/shortcuts-help';
import { CONTEXT_KEYS, LogContext } from './log-context-view';
import { LogFilterBuilder } from './log-filter-builder';
import { isLogLevel, LEVEL_KEYS, LOG_LEVELS, LogLevel } from './log-levels';
import { RELATED_KEYS, RelatedCommand } from './log-related';

export const LOG_KEYS = {
  nextRecord: { keys: ['j', 'ArrowDown'], action: 'Next log record' },
  previousRecord: { keys: ['k', 'ArrowUp'], action: 'Previous log record' },
  toggle: { keys: ['Enter', 'o'], action: 'Expand or collapse the log record' },
  search: { keys: ['/'], action: 'Search' },
  fromSearch: { keys: ['ArrowDown'], action: 'From search to the first log record' },
  allLevels: { keys: ['0'], action: 'All levels' },
  liveTail: { keys: ['l'], action: 'Turn live tail on or off' },
  addFilter: { keys: ['f'], action: 'Add filter' },
  ...RELATED_KEYS,
  ...CONTEXT_KEYS,
  help: HELP_SHORTCUT,
} as const satisfies Record<string, Shortcut>;

type LogCommand = keyof typeof LOG_KEYS;

const RECORD_SHORTCUTS: readonly Shortcut[] = [
  LOG_KEYS.nextRecord,
  LOG_KEYS.previousRecord,
  LOG_KEYS.toggle,
  LOG_KEYS.openTrace,
  LOG_KEYS.openContext,
  LOG_KEYS.openIssue,
];

const SEARCH_SHORTCUTS: readonly Shortcut[] = [LOG_KEYS.search, LOG_KEYS.fromSearch];

const LEVEL_SHORTCUTS: ShortcutGroup = {
  title: 'Levels',
  shortcuts: [...LOG_LEVELS.map((level) => LEVEL_KEYS[level]), LOG_KEYS.allLevels],
};

export const ROW_TOGGLE = 'button[data-log-toggle]';

type FocusReturn = { kind: 'record'; id: string } | { kind: 'results'; from: Element };

export interface LogKeyboard {
  readonly shortcutsOpen: WritableSignal<boolean>;
  readonly shortcuts: Signal<readonly ShortcutGroup[]>;
  onKeydown(event: KeyboardEvent): void;
  returnFocusToTarget(event: MouseEvent): void;
  focusResultsAfter(event: Event): void;
  focusFirstRecord(): void;
}

export function logKeyboard(options: {
  host: HTMLElement;
  searchBox: Signal<ElementRef<HTMLInputElement> | undefined>;
  filterBuilder: Signal<LogFilterBuilder | undefined>;
  context: LogContext;
  rows: Signal<readonly LogRecord[]>;
  loading: Signal<boolean>;
  showChart: Signal<boolean>;
  toggleLevel(level: LogLevel): void;
  showAllLevels(): void;
  toggleLive(): void;
}): LogKeyboard {
  const { host, searchBox, filterBuilder, context, rows, loading, showChart } = options;
  const injector = inject(Injector);
  const shortcutsOpen = signal(false);
  const focusReturn = signal<FocusReturn | null>(null);

  const rowToggles = (): HTMLButtonElement[] => [
    ...host.querySelectorAll<HTMLButtonElement>(ROW_TOGGLE),
  ];

  const focusedRow = (): number =>
    rowToggles().indexOf(document.activeElement as HTMLButtonElement);

  const focusRow = (step: 1 | -1): void => {
    const toggles = rowToggles();
    if (toggles.length === 0) return;
    const current = focusedRow();
    const next =
      current < 0
        ? step > 0
          ? 0
          : toggles.length - 1
        : Math.min(Math.max(current + step, 0), toggles.length - 1);
    toggles[next].focus();
  };

  const focusedRecord = (): LogRecord | null => {
    const id = rowToggles()[focusedRow()]?.dataset['recordId'];
    return rows().find((record) => record.id === id) ?? null;
  };

  const focusResults = (recordId: string | null): void => {
    const toggles = rowToggles();
    const toggle = toggles.find((t) => t.dataset['recordId'] === recordId) ?? toggles[0];
    (toggle ?? searchBox()?.nativeElement)?.focus();
  };

  const currentDetail = (): HTMLElement | null => {
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement && active.matches(ROW_TOGGLE)) {
      const detailId = active.getAttribute('aria-controls');
      return detailId ? host.querySelector(`[id="${detailId}"]`) : null;
    }
    const focusedDetail = active?.closest<HTMLElement>('tr[data-log-detail]');
    if (focusedDetail && host.contains(focusedDetail)) return focusedDetail;
    const details = host.querySelectorAll<HTMLElement>('tr[data-log-detail]');
    return details.length === 1 ? details[0] : null;
  };

  const relatedLink = (command: RelatedCommand): HTMLElement | null | undefined =>
    currentDetail()?.querySelector<HTMLElement>(`a[data-related-shortcut="${command}"]`);

  const contextControl = (selector: string): HTMLElement | null =>
    context.target() ? host.querySelector(selector) : null;

  const follow = (link: HTMLElement | null | undefined): (() => void) | null =>
    link ? () => link.click() : null;

  const actionFor = (command: LogCommand | LogLevel, key: string): (() => void) | null => {
    if (isLogLevel(command)) return () => options.toggleLevel(command);
    switch (command) {
      case 'search': {
        const box = searchBox()?.nativeElement;
        return box ? () => box.focus() : null;
      }
      case 'help':
        return () => shortcutsOpen.set(true);
      case 'nextRecord':
      case 'previousRecord':
        return isLetterKey(key) || focusedRow() >= 0
          ? () => focusRow(command === 'nextRecord' ? 1 : -1)
          : null;
      case 'allLevels':
        return () => options.showAllLevels();
      case 'addFilter': {
        const builder = filterBuilder();
        return !builder || builder.isOpen() ? null : () => builder.open(focusedRecord());
      }
      case 'liveTail':
        return context.target() ? null : () => options.toggleLive();
      case 'toggle': {
        const toggle = rowToggles()[focusedRow()];
        return toggle ? () => toggle.click() : null;
      }
      case 'openTrace':
      case 'openContext':
      case 'openIssue':
        return follow(relatedLink(command));
      case 'widenContext':
        return follow(contextControl('a[data-widen-context]'));
      case 'leaveContext':
        return follow(contextControl('a[data-leave-context]'));
      default:
        return null;
    }
  };

  afterRenderEffect(() => {
    const pending = focusReturn();
    if (!pending || loading() || context.newer.loading()) return;
    const left = pending.kind === 'record' ? !context.target() : !pending.from.isConnected;
    if (!left) return;
    focusReturn.set(null);
    const active = document.activeElement;
    if (active && active !== document.body) return;
    focusResults(pending.kind === 'record' ? pending.id : null);
  });

  return {
    shortcutsOpen,
    shortcuts: computed(() => {
      const contextGroup = context.shortcuts();
      return [
        {
          title: 'Logs',
          shortcuts: contextGroup
            ? [...RECORD_SHORTCUTS, ...SEARCH_SHORTCUTS]
            : [...RECORD_SHORTCUTS, LOG_KEYS.addFilter, ...SEARCH_SHORTCUTS, LOG_KEYS.liveTail],
        },
        LEVEL_SHORTCUTS,
        ...(contextGroup ? [contextGroup] : []),
        ...(showChart() ? [TIMELINE_SHORTCUTS] : []),
        { title: 'Help', shortcuts: [LOG_KEYS.help] },
      ];
    }),
    onKeydown: (event) => {
      if (event.target === searchBox()?.nativeElement && matches(LOG_KEYS.fromSearch, event.key)) {
        event.preventDefault();
        focusRow(1);
        return;
      }
      if (!isPageShortcut(event) || shortcutsOpen()) return;
      const command = commandFor(event.key, LOG_KEYS) ?? commandFor(event.key, LEVEL_KEYS);
      const action = command && actionFor(command, event.key);
      if (!action) return;
      event.preventDefault();
      action();
    },
    returnFocusToTarget: (event) => {
      const target = context.target();
      const opensElsewhere = event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
      if (target && !opensElsewhere) focusReturn.set({ kind: 'record', id: target.id });
    },
    focusResultsAfter: (event) => {
      focusReturn.set({ kind: 'results', from: event.currentTarget as Element });
    },
    focusFirstRecord: () => afterNextRender(() => rowToggles()[0]?.focus(), { injector }),
  };
}

function isLetterKey(key: string): boolean {
  return key.length === 1;
}
