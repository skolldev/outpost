import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Params, Router } from '@angular/router';
import { filter, firstValueFrom, map } from 'rxjs';

import {
  IssueListView,
  issueListView,
  viewRequest,
  viewHolding,
  viewLabel,
  viewParams,
} from './issue-list';
import { KeysetRequest } from './keyset-list';
import { IssueDetail, IssuePage } from './models';
import { SelfMonitoring } from './self-monitoring';

export interface IssuePosition {
  readonly index: number;
  readonly total: number;
  readonly hasMore: boolean;
  readonly previous: number | null;
  readonly next: number | null;
  readonly listLabel: string;
  readonly widenedFrom: string | null;
}

interface Trail {
  readonly listQuery: string;
  readonly listLabel: string;
  readonly widenedFrom: string | null;
  readonly ids: readonly number[];
  readonly nextPage: KeysetRequest | null;
}

const DETAIL_ONLY_PARAMS = ['event'];

const PAGES_SEARCHED_FOR_AN_OPENED_ISSUE = 4;

@Injectable({ providedIn: 'root' })
export class IssueTrail {
  private readonly router = inject(Router);
  private readonly http = inject(HttpClient);
  private readonly monitoring = inject(SelfMonitoring);
  private readonly trail = signal<Trail | null>(null);
  private returnTo: number | null = null;
  private extending: Promise<void> | null = null;

  private readonly currentQuery = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => this.listQuery()),
    ),
    { initialValue: this.listQuery() },
  );

  record(
    ids: readonly number[],
    nextPage: KeysetRequest | null,
    widenedFrom: string | null = null,
  ): void {
    this.trail.set({
      listQuery: this.listQuery(),
      listLabel: viewLabel(this.view()),
      widenedFrom,
      ids,
      nextPage,
    });
  }

  async rebuildFor(issue: IssueDetail, stillShowing: () => boolean): Promise<Rebuilt | null> {
    if (this.positionOf(issue.id)) return null;
    const now = Date.now();
    const asked = this.view();
    let view = viewHolding(issue, asked, now);
    let found = await this.searchView(issue.id, view, now);
    if (!found && view.window && stillShowing()) {
      view = viewHolding(issue, { ...asked, window: null }, now);
      found = await this.searchView(issue.id, view, now);
    }
    this.monitoring.log('debug', 'Issue list rebuilt around an opened Issue', {
      issue_id: issue.id,
      found: found !== null,
      issues_loaded: found?.ids.length ?? 0,
    });
    if (!found || !stillShowing() || this.positionOf(issue.id)) return null;
    const params = viewParams(view);
    const widened = JSON.stringify(viewParams(asked)) !== JSON.stringify(params);
    if (widened) {
      await this.router.navigate([], {
        queryParams: params,
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
      if (!stillShowing() || this.positionOf(issue.id)) return null;
    }
    this.record(found.ids, found.nextPage, widened ? viewLabel(asked) : null);
    return {
      environmentsChanged: JSON.stringify(asked.environment) !== JSON.stringify(view.environment),
    };
  }

  positionOf(id: number): IssuePosition | null {
    const trail = this.matchingTrail();
    if (!trail) return null;
    const index = trail.ids.indexOf(id);
    if (index < 0) return null;
    return {
      index,
      total: trail.ids.length,
      hasMore: trail.nextPage !== null,
      previous: trail.ids[index - 1] ?? null,
      next: trail.ids[index + 1] ?? null,
      listLabel: trail.listLabel,
      widenedFrom: trail.widenedFrom,
    };
  }

  open(id: number): void {
    void this.router.navigate(['/issues', id], {
      queryParams: { event: null },
      queryParamsHandling: 'merge',
    });
  }

  extend(): Promise<void> {
    this.extending ??= this.fetchNextPage().finally(() => (this.extending = null));
    return this.extending;
  }

  leftFrom(id: number): void {
    this.returnTo = id;
  }

  returnCandidates(): readonly number[] {
    const id = this.returnTo;
    if (id === null) return [];
    const ids = this.matchingTrail()?.ids ?? [];
    const index = ids.indexOf(id);
    return index < 0 ? [id] : ids.slice(index);
  }

  returnDepth(): number {
    return this.returnTo === null ? 0 : (this.matchingTrail()?.ids.length ?? 0);
  }

  returned(): void {
    this.returnTo = null;
  }

  private matchingTrail(): Trail | null {
    const trail = this.trail();
    return trail && trail.listQuery === this.currentQuery() ? trail : null;
  }

  private async fetchNextPage(): Promise<void> {
    const trail = this.trail();
    if (!trail?.nextPage) return;
    const { url, params } = trail.nextPage;
    const page = await firstValueFrom(this.http.get<IssuePage>(url, { params }));
    if (this.trail() !== trail) return;
    this.trail.set({
      ...trail,
      ids: [...trail.ids, ...page.issues.map((issue) => issue.id)],
      nextPage: following(trail.nextPage, page),
    });
  }

  private searchView(id: number, view: IssueListView, now: number): Promise<SearchResult | null> {
    return this.search(id, viewRequest(view, now)).catch((error: unknown) => {
      this.monitoring.capture(error);
      return null;
    });
  }

  private async search(id: number, first: KeysetRequest): Promise<SearchResult | null> {
    const ids: number[] = [];
    let request: KeysetRequest | null = first;
    for (let page = 0; request && page < PAGES_SEARCHED_FOR_AN_OPENED_ISSUE; page++) {
      const { url, params }: KeysetRequest = request;
      const answer: IssuePage = await firstValueFrom(this.http.get<IssuePage>(url, { params }));
      ids.push(...answer.issues.map((issue) => issue.id));
      request = following(request, answer);
      if (ids.includes(id)) return { ids, nextPage: request };
    }
    return null;
  }

  private view(): IssueListView {
    return issueListView(this.urlParams());
  }

  private urlParams(): Params {
    return this.router.parseUrl(this.router.url).queryParams;
  }

  private listQuery(): string {
    const params: Params = { ...this.urlParams() };
    for (const name of DETAIL_ONLY_PARAMS) delete params[name];
    return JSON.stringify(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)));
  }
}

export interface Rebuilt {
  readonly environmentsChanged: boolean;
}

function following(request: KeysetRequest, page: IssuePage): KeysetRequest | null {
  const { url, params } = request;
  return page.next_cursor ? { url, params: { ...params, cursor: page.next_cursor } } : null;
}

interface SearchResult {
  readonly ids: readonly number[];
  readonly nextPage: KeysetRequest | null;
}
