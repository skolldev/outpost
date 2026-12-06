import { Params } from '@angular/router';

import { API_BASE } from './api-base';
import { GLOBAL_FILTERS, RANGES, RangeKey } from './filters';
import { KeysetRequest } from './keyset-list';
import { IssueDetail, IssueFilters } from './models';
import { toQueryParams } from './query-params';
import { UrlValues, formatParams, param, parseParams } from './url-state';

export const ISSUE_STATUSES = ['unresolved', 'resolved', 'ignored', ''] as const;
export type IssueListStatus = (typeof ISSUE_STATUSES)[number];

export const ISSUE_SORTS = ['last_seen', 'count', 'first_seen'] as const;
export type IssueListSort = (typeof ISSUE_SORTS)[number];

export const STATUS_TABS: readonly { value: IssueListStatus; label: string }[] = [
  { value: 'unresolved', label: 'Unresolved' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'ignored', label: 'Ignored' },
  { value: '', label: 'All' },
];

export const ISSUE_LIST_PARAMS = {
  status: param.oneOf(ISSUE_STATUSES, 'unresolved'),
  sort: param.oneOf(ISSUE_SORTS, 'last_seen'),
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

export function rangeStart(range: RangeKey, now: number): string | undefined {
  const hours = RANGES.find((r) => r.value === range)?.hours;
  return hours ? new Date(now - hours * 3600_000).toISOString() : undefined;
}

export function requestFor(view: IssueListView, now: number): KeysetRequest {
  return issueListRequest({
    project: view.project,
    environment: view.environment,
    from: rangeStart(view.range, now),
    status: view.status,
    sort: view.sort,
    query: view.query,
  });
}

export function viewHolding(issue: IssueDetail, view: IssueListView, now: number): IssueListView {
  const status = view.status && view.status !== issue.status ? issue.status : view.status;
  const from = rangeStart(view.range, now);
  const environments = issue.env_stats.map((stat) => stat.environment);
  const query = view.query.toLowerCase();
  return {
    ...view,
    status,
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
  const list = view.status ? tab.label : 'All issues';
  const range = RANGES.find((r) => r.value === view.range)!;
  return view.range === GLOBAL_FILTERS.range.parse([])
    ? list
    : `${list}, ${range.label.toLowerCase()}`;
}

function seenSince(issue: IssueDetail, status: IssueListStatus, from: string): boolean {
  const since = Date.parse(from);
  if (Date.parse(issue.last_seen) >= since) return true;
  const canReturnIgnored = status === '' || status === 'ignored';
  return (
    canReturnIgnored &&
    issue.status === 'ignored' &&
    issue.last_ignored_at !== null &&
    Date.parse(issue.last_ignored_at) >= since
  );
}
