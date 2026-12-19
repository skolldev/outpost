import { DestroyRef, inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ActivatedRouteSnapshot,
  NavigationCancel,
  NavigationCancellationCode,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
} from '@angular/router';

import { SelfMonitoring } from './self-monitoring';

@Injectable({ providedIn: 'root' })
export class AppTelemetry {
  private readonly monitoring = inject(SelfMonitoring);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private startedAt = performance.now();
  private openRoute: string | null = null;
  private lastPath: string | null = null;

  start(): void {
    this.monitoring.log('info', 'UI started', {
      since_page_load_ms: Math.round(performance.now()),
      viewport_width: window.innerWidth,
      online: navigator.onLine,
    });
    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((event) => {
      if (event instanceof NavigationStart) this.startedAt = performance.now();
      else if (event instanceof NavigationEnd) this.arrived(event);
      else if (event instanceof NavigationCancel) this.cancelled(event);
      else if (event instanceof NavigationError) this.failed();
    });
    this.logWhen('online', 'Browser back online');
    this.logWhen('offline', 'Browser went offline');
  }

  private arrived(event: NavigationEnd): void {
    const root = this.router.routerState.snapshot.root;
    const route = routeTemplate(root);
    const path = event.urlAfterRedirects.split(/[?#]/)[0];
    const samePage = path === this.lastPath;
    this.lastPath = path;
    this.monitoring.log(
      samePage ? 'debug' : 'info',
      samePage ? 'Page filters changed' : 'Page opened',
      {
        route,
        from: this.openRoute ?? 'page load',
        filters: root.queryParamMap.keys.sort().join(','),
        duration_ms: this.elapsed(),
      },
    );
    this.openRoute = route;
  }

  private cancelled(event: NavigationCancel): void {
    this.monitoring.log('debug', 'Navigation cancelled', {
      from: this.openRoute ?? 'page load',
      reason: NavigationCancellationCode[event.code ?? -1] ?? 'unknown',
    });
  }

  private failed(): void {
    this.monitoring.log('error', 'Navigation failed', {
      from: this.openRoute ?? 'page load',
      duration_ms: this.elapsed(),
    });
  }

  private logWhen(type: 'online' | 'offline', message: string): void {
    const listener = (): void => this.monitoring.log('info', message);
    window.addEventListener(type, listener);
    this.destroyRef.onDestroy(() => window.removeEventListener(type, listener));
  }

  private elapsed(): number {
    return Math.round(performance.now() - this.startedAt);
  }
}

export function routeTemplate(root: ActivatedRouteSnapshot): string {
  const paths: string[] = [];
  for (let route = root.firstChild; route; route = route.firstChild) {
    if (route.routeConfig?.path) paths.push(route.routeConfig.path);
  }
  return `/${paths.map((path) => `${path}/`).join('')}`;
}
