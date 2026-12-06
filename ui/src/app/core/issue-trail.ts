import { Injectable, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';

export interface IssuePosition {
  readonly index: number;
  readonly total: number;
  readonly more: boolean;
  readonly previous: number | null;
  readonly next: number | null;
}

interface Trail {
  readonly listQuery: string;
  readonly ids: readonly number[];
  readonly more: boolean;
}

@Injectable({ providedIn: 'root' })
export class IssueTrail {
  private readonly router = inject(Router);
  private readonly trail = signal<Trail | null>(null);
  private returnTo: number | null = null;

  private readonly currentQuery = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => this.listQuery()),
    ),
    { initialValue: this.listQuery() },
  );

  record(ids: readonly number[], more: boolean): void {
    this.trail.set({ listQuery: this.listQuery(), ids, more });
  }

  positionOf(id: number): IssuePosition | null {
    const trail = this.trail();
    if (!trail || trail.listQuery !== this.currentQuery()) return null;
    const index = trail.ids.indexOf(id);
    if (index < 0) return null;
    return {
      index,
      total: trail.ids.length,
      more: trail.more,
      previous: trail.ids[index - 1] ?? null,
      next: trail.ids[index + 1] ?? null,
    };
  }

  visited(id: number): void {
    this.returnTo = id;
  }

  takeReturn(): readonly number[] {
    const id = this.returnTo;
    this.returnTo = null;
    if (id === null) return [];
    const ids = this.trail()?.ids ?? [];
    const index = ids.indexOf(id);
    return index < 0 ? [id] : ids.slice(index);
  }

  private listQuery(): string {
    const params = { ...this.router.parseUrl(this.router.url).queryParams };
    delete params['event'];
    return JSON.stringify(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)));
  }
}
