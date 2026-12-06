import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, firstValueFrom, map } from 'rxjs';

import { KeysetRequest } from './keyset-list';
import { IssuePage } from './models';

export interface IssuePosition {
  readonly index: number;
  readonly total: number;
  readonly hasMore: boolean;
  readonly previous: number | null;
  readonly next: number | null;
}

interface Trail {
  readonly listQuery: string;
  readonly ids: readonly number[];
  readonly nextPage: KeysetRequest | null;
}

const DETAIL_ONLY_PARAMS = ['event'];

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
    this.trail.set({ listQuery: this.listQuery(), ids, nextPage });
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

  private listQuery(): string {
    const params = { ...this.router.parseUrl(this.router.url).queryParams };
    for (const name of DETAIL_ONLY_PARAMS) delete params[name];
    return JSON.stringify(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)));
  }
}
