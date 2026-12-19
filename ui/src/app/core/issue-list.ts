import { Params } from '@angular/router';

import { API_BASE } from './api-base';
import { DEFAULT_RANGE, GLOBAL_FILTERS, RANGES, rangeStart } from './filters';
import { KeysetRequest } from './keyset-list';
import { IssueDetail, IssueFilters } from './models';
import { toQueryParams } from './query-params';
import { TimeWindow, WINDOW_PARAM } from './time-window';
import { UrlValues, formatParams, param, parseParams } from './url-state';

export const ISSUE_STATUSES = ['unresolved', 'resolved', 'muted', ''] as const;
export type IssueListStatus = (typeof ISSUE_STATUSES)[number];

export const ISSUE_SORTS = ['last_seen', 'count', 'first_seen'] as const;
export type IssueListSort = (typeof ISSUE_SORTS)[number];

export const STATUS_TABS: readonly { value: IssueListStatus; label: string }[] = [
  { value: 'unresolved', label: 'Unresolved' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'muted', label: 'Muted' },
  { value: '', label: 'All' },
];

export const ISSUE_LIST_PARAMS = {
  status: param.oneOf(ISSUE_STATUSES, 'unresolved'),
  sort: param.oneOf(ISSUE_SORTS, 'last_seen'),
  release: param.string(),
  window: WINDOW_PARAM,
};

const LIST_URL = {
  ...GLOBAL_FILTERS,
  ...ISSUE_LIST_PARAMS,
  query: param.string(),
};

export type IssueListView = UrlValues<typeof LIST_URL>;

export function issueListView(params: Params): IssueListView {
  return parseParams(LIST_URL, params);
}

export function issueListRequest(filters: IssueFilters): KeysetRequest {
  return { url: `${API_BASE}/issues`, params: toQueryParams<IssueFilters>(filters) };
}

export function issueTimeFilters(
  window: TimeWindow | null,
  rangeFrom: string | undefined,
): Pick<IssueFilters, 'from' | 'event_from' | 'event_to'> {
  return window
    ? { event_from: window.from, event_to: window.to ?? undefined }
    : { from: rangeFrom };
}

export function viewRequest(view: IssueListView, now: number): KeysetRequest {
  return issueListRequest({
    project: view.project,
    environment: view.environment,
    ...issueTimeFilters(view.window, rangeStart(view.range, now)),
    status: view.status,
    release: view.release,
    sort: view.sort,
    query: view.query,
  });
}

export function releaseIssuesParams(project: number, release: string): Params {
  return { project: [project], release, status: '', range: 'all' };
}

export function releaseIssuesLabel(count: number, release: string): string {
  return `${count} ${count === 1 ? 'Issue' : 'Issues'} on ${release}`;
}

export function viewHolding(issue: IssueDetail, view: IssueListView, now: number): IssueListView {
  const status = view.status && view.status !== issue.status ? issue.status : view.status;
  const window = view.window && mayHaveEventIn(issue, view.window) ? view.window : null;
  const from = window ? undefined : rangeStart(view.range, now);
  const environments = issue.env_stats.map((stat) => stat.environment);
  const query = view.query.toLowerCase();
  return {
    ...view,
    status,
    window,
    range: from && !seenSince(issue, status, from) ? 'all' : view.range,
    project: view.project.length && !view.project.includes(issue.project_id) ? [] : view.project,
    environment: view.environment.some((name) => environments.includes(name))
      ? view.environment
      : [],
    query:
      !query || `${issue.title}\n${issue.culprit ?? ''}`.toLowerCase().includes(query)
        ? view.query
        : '',
  };
}

export function viewParams(view: IssueListView): Params {
  return formatParams(LIST_URL, view);
}

export function viewLabel(view: IssueListView): string {
  const tab = STATUS_TABS.find((t) => t.value === view.status)!;
  const parts = [view.status ? tab.label : 'All issues'];
  if (view.window) {
    parts.push('selected time window');
  } else if (view.range !== DEFAULT_RANGE) {
    parts.push(RANGES.find((r) => r.value === view.range)!.label.toLowerCase());
  }
  if (view.project.length || view.environment.length || view.release || view.query) {
    parts.push('filtered');
  }
  return parts.join(', ');
}

function mayHaveEventIn(issue: IssueDetail, window: TimeWindow): boolean {
  return (
    Date.parse(issue.last_seen) >= Date.parse(window.from) &&
    (window.to === null || Date.parse(issue.first_seen) < Date.parse(window.to))
  );
}

function seenSince(issue: IssueDetail, status: IssueListStatus, from: string): boolean {
  if (status === 'muted') return true;
  const since = Date.parse(from);
  if (Date.parse(issue.last_seen) >= since) return true;
  return (
    status === '' &&
    issue.drops_new_events &&
    issue.last_dropped_at !== null &&
    Date.parse(issue.last_dropped_at) >= since
  );
}
