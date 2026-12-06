import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Params, Router } from '@angular/router';
import { filter, firstValueFrom, map } from 'rxjs';

import {
  IssueListView,
  issueListView,
  requestFor,
  viewHolding,
  viewLabel,
  viewParams,
} from './issue-list';
import { KeysetRequest } from './keyset-list';
import { IssueDetail, IssuePage } from './models';

export interface IssuePosition {
  readonly index: number;
  readonly total: number;
  readonly hasMore: boolean;
  readonly previous: number | null;
  readonly next: number | null;
  readonly source: string;
}

interface Trail {
  readonly listQuery: string;
  readonly source: string;
  readonly ids: readonly number[];
  readonly nextPage: KeysetRequest | null;
}

const DETAIL_ONLY_PARAMS = ['event'];

const PAGES_SEARCHED_FOR_AN_OPENED_ISSUE = 4;

@Injectable({ providedIn: 'root' })
export class IssueTrail {
  private readonly router = inject(Router);
  private readonly http = inject(HttpClient);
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

  record(ids: readonly number[], nextPage: KeysetRequest | null): void {
    this.trail.set({ listQuery: this.listQuery(), source: this.source(), ids, nextPage });
  }

  async rebuildFor(issue: IssueDetail, stillOpen: () => boolean): Promise<void> {
    if (this.positionOf(issue.id)) return;
    const now = Date.now();
    const view = viewHolding(issue, this.view(), now);
    const found = await this.search(issue.id, requestFor(view, now)).catch(() => null);
    if (!found || !stillOpen() || this.positionOf(issue.id)) return;
    const params = viewParams(view);
    if (this.listQuery() !== this.listQuery(params)) {
      await this.router.navigate([], {
        queryParams: params,
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
      if (!stillOpen() || this.positionOf(issue.id)) return;
    }
    this.record(found.ids, found.nextPage);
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
      source: trail.source,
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
      nextPage: page.next_cursor ? { url, params: { ...params, cursor: page.next_cursor } } : null,
    });
  }

  private async search(id: number, first: KeysetRequest): Promise<SearchResult | null> {
    const ids: number[] = [];
    let request: KeysetRequest | null = first;
    for (let page = 0; request && page < PAGES_SEARCHED_FOR_AN_OPENED_ISSUE; page++) {
      const { url, params }: KeysetRequest = request;
      const answer: IssuePage = await firstValueFrom(this.http.get<IssuePage>(url, { params }));
      ids.push(...answer.issues.map((issue) => issue.id));
      request = answer.next_cursor
        ? { url, params: { ...params, cursor: answer.next_cursor } }
        : null;
      if (ids.includes(id)) return { ids, nextPage: request };
    }
    return null;
  }

  private view(): IssueListView {
    return issueListView(this.urlParams());
  }

  private source(): string {
    return viewLabel(this.view());
  }

  private urlParams(): Params {
    return this.router.parseUrl(this.router.url).queryParams;
  }

  private listQuery(patch: Params = {}): string {
    const params: Params = { ...this.urlParams(), ...patch };
    for (const [name, value] of Object.entries(patch)) if (value === null) delete params[name];
    for (const name of DETAIL_ONLY_PARAMS) delete params[name];
    return JSON.stringify(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)));
  }
}

interface SearchResult {
  readonly ids: readonly number[];
  readonly nextPage: KeysetRequest | null;
}
