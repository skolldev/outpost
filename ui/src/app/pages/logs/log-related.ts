import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { Params, RouterLink } from '@angular/router';
import { HlmKbd } from '@spartan-ng/helm/kbd';

import { RELEASE_PAGE } from '../../core/release-link';
import { API_BASE } from '../../core/api-base';
import { GlobalFilters } from '../../core/filters';
import { CONTEXT_PADDINGS, logContextParams, traceLogsParams } from '../../core/log-context';
import { LogRecord, TraceDetail } from '../../core/models';
import { valueOr } from '../../core/value-or';
import { Shortcut, ariaKeys, keyLabel } from '../../shared/keyboard';

const MAX_ISSUE_LINKS = 3;

export const RELATED_KEYS = {
  openTrace: { keys: ['t'], action: 'Open the log record’s trace' },
  openContext: {
    keys: ['c'],
    action: `Show the log record in context ${CONTEXT_PADDINGS[0].label}`,
  },
  openIssue: { keys: ['i'], action: 'Open the log record’s first issue' },
} as const satisfies Record<string, Shortcut>;

export type RelatedCommand = keyof typeof RELATED_KEYS;

interface IssueLink {
  id: number;
  label: string;
  sameSpan: boolean;
}

interface RelatedItem {
  key: string;
  label: string;
  code?: string;
  note?: string;
  link?: { commands: unknown[]; params: Params };
  shortcut?: RelatedCommand;
}

@Component({
  selector: 'app-log-related',
  imports: [RouterLink, HlmKbd],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav
      aria-label="Related"
      class="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 font-sans text-sm [&_a]:rounded-sm [&_a]:text-primary [&_a]:underline-offset-4 [&_a]:outline-none [&_a]:hover:underline [&_a]:focus-visible:ring-3 [&_a]:focus-visible:ring-ring/50"
    >
      <span
        aria-hidden="true"
        class="mr-1 text-xs font-medium tracking-wide text-muted-foreground uppercase"
        >Related</span
      >
      @for (item of items(); track item.key) {
        @if (!$first) {
          <span aria-hidden="true" class="text-muted-foreground">·</span>
        }
        @if (item.link; as link) {
          @let shortcut = item.shortcut ? keys[item.shortcut] : null;
          <a
            [routerLink]="link.commands"
            [queryParams]="link.params"
            [attr.data-related-shortcut]="item.shortcut ?? null"
            [attr.aria-keyshortcuts]="shortcut ? ariaKeys(shortcut) : null"
            >{{ item.label }}
            @if (item.code) {
              {{ ' ' }}<span class="font-mono text-xs">{{ item.code }}</span>
            }
            @if (item.note) {
              {{ ' ' }}<span class="text-xs text-muted-foreground">({{ item.note }})</span>
            }
            {{ ' →' }}</a
          >
          @if (shortcut) {
            <kbd hlmKbd aria-hidden="true" class="-ml-1 self-center">{{
              keyLabel(shortcut.keys[0])
            }}</kbd>
          }
        } @else {
          <span class="text-xs text-muted-foreground">{{ item.label }}</span>
        }
      }
    </nav>
  `,
})
export class LogRelated {
  readonly filters = inject(GlobalFilters);

  readonly record = input.required<LogRecord>();
  readonly isTarget = input(false);
  readonly back = input<string | null>(null);

  readonly keys = RELATED_KEYS;
  readonly ariaKeys = ariaKeys;
  readonly keyLabel = keyLabel;

  private readonly trace = httpResource<TraceDetail>(() => {
    const traceId = this.record().trace_id;
    return traceId ? `${API_BASE}/traces/${encodeURIComponent(traceId)}` : undefined;
  });

  private readonly traceDetail = valueOr(this.trace, undefined);

  readonly traceMissing = computed(() => {
    const error = this.trace.error();
    return error instanceof HttpErrorResponse && error.status === 404;
  });

  readonly traceLink = computed<Params>(() =>
    this.filters.linkParams({ span: this.record().span_id ?? undefined }),
  );

  private readonly allIssues = computed<IssueLink[]>(() => {
    const spanId = this.record().span_id;
    const byIssue = new Map<number, IssueLink>();
    for (const error of this.traceDetail()?.errors ?? []) {
      const sameSpan = spanId !== null && error.span_id === spanId;
      const known = byIssue.get(error.issue_id);
      if (known) {
        known.sameSpan ||= sameSpan;
        continue;
      }
      byIssue.set(error.issue_id, {
        id: error.issue_id,
        label: error.exception_type ?? error.message ?? `#${error.issue_id}`,
        sameSpan,
      });
    }
    return [...byIssue.values()];
  });

  readonly items = computed<RelatedItem[]>(() => {
    const record = this.record();
    const items: RelatedItem[] = [];
    if (record.trace_id) {
      if (this.traceMissing()) {
        items.push({ key: 'trace', label: 'Only log records arrived for this trace.' });
      } else if (!this.trace.isLoading()) {
        items.push({
          key: 'trace',
          label: 'Trace',
          link: { commands: ['/traces', record.trace_id], params: this.traceLink() },
          shortcut: 'openTrace',
        });
      }
      items.push({
        key: 'trace-logs',
        label: 'Logs in this trace',
        link: { commands: ['/logs'], params: traceLogsParams(record.trace_id) },
      });
    }
    if (!this.isTarget()) {
      items.push({
        key: 'context',
        label: `Context ${CONTEXT_PADDINGS[0].label}`,
        link: {
          commands: ['/logs'],
          params: this.filters.linkParams(logContextParams(record, this.back())),
        },
        shortcut: 'openContext',
      });
    }
    if (record.release) {
      items.push({
        key: 'release',
        label: 'Release',
        code: record.release,
        link: {
          commands: [RELEASE_PAGE],
          params: this.filters.linkParams({
            project: [record.project_id],
            release: record.release,
          }),
        },
      });
    }
    const issues = this.allIssues();
    for (const [index, issue] of issues.slice(0, MAX_ISSUE_LINKS).entries()) {
      items.push({
        key: `issue-${issue.id}`,
        label: 'Issue',
        code: issue.label,
        note: issue.sameSpan ? 'same span' : undefined,
        link: { commands: ['/issues', issue.id], params: this.filters.linkParams() },
        shortcut: index === 0 ? 'openIssue' : undefined,
      });
    }
    if (issues.length > MAX_ISSUE_LINKS && record.trace_id) {
      items.push({
        key: 'more-issues',
        label: `+${issues.length - MAX_ISSUE_LINKS} more in the trace`,
        link: { commands: ['/traces', record.trace_id], params: this.traceLink() },
      });
    }
    return items;
  });
}
