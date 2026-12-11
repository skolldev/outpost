import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';

export type LogChartDisplay = 'full' | 'slim' | 'hidden';

export const LOG_CHART_DISPLAYS: readonly LogChartDisplay[] = ['full', 'slim', 'hidden'];

export type PageWidth = 'centred' | 'full';

export const PAGE_WIDTHS: readonly PageWidth[] = ['centred', 'full'];

export interface UserPreferences {
  log_chart?: LogChartDisplay;
  page_width?: PageWidth;
}

export const COMPACT_VIEWPORT = '(max-width: 1023px), (max-height: 900px)';

export const PREFERENCES_STORAGE_KEY = 'preferences';

@Injectable({ providedIn: 'root' })
export class Preferences {
  private readonly saved = signal<UserPreferences>(readSaved());
  private readonly viewportQuery = window.matchMedia(COMPACT_VIEWPORT);
  private readonly compactViewport = signal(this.viewportQuery.matches);

  readonly logChart = computed<LogChartDisplay>(
    () => this.saved().log_chart ?? (this.compactViewport() ? 'slim' : 'full'),
  );

  readonly pageWidth = computed<PageWidth>(() => this.saved().page_width ?? 'centred');

  constructor() {
    const followViewport = (): void => this.compactViewport.set(this.viewportQuery.matches);
    this.viewportQuery.addEventListener('change', followViewport);

    const followOtherTabs = (event: StorageEvent): void => {
      if (event.key === PREFERENCES_STORAGE_KEY || event.key === null)
        this.saved.set(parse(event.newValue));
    };
    window.addEventListener('storage', followOtherTabs);
    inject(DestroyRef).onDestroy(() => {
      this.viewportQuery.removeEventListener('change', followViewport);
      window.removeEventListener('storage', followOtherTabs);
    });
  }

  setLogChart(display: LogChartDisplay): void {
    this.update({ log_chart: display });
  }

  setPageWidth(width: PageWidth): void {
    this.update({ page_width: width });
  }

  private update(patch: Partial<UserPreferences>): void {
    const next = { ...this.saved(), ...patch };
    this.saved.set(next);
    saveIfStorageAllows(next);
  }
}

function asLogChartDisplay(value: unknown): LogChartDisplay | undefined {
  return LOG_CHART_DISPLAYS.includes(value as LogChartDisplay)
    ? (value as LogChartDisplay)
    : undefined;
}

function asPageWidth(value: unknown): PageWidth | undefined {
  return PAGE_WIDTHS.includes(value as PageWidth) ? (value as PageWidth) : undefined;
}

function parse(raw: string | null): UserPreferences {
  if (raw === null) return {};
  try {
    const stored: unknown = JSON.parse(raw);
    const fields = typeof stored === 'object' && stored !== null ? stored : {};
    const logChart = asLogChartDisplay((fields as UserPreferences).log_chart);
    const pageWidth = asPageWidth((fields as UserPreferences).page_width);
    return {
      ...(logChart && { log_chart: logChart }),
      ...(pageWidth && { page_width: pageWidth }),
    };
  } catch {
    return {};
  }
}

function readSaved(): UserPreferences {
  try {
    return parse(localStorage.getItem(PREFERENCES_STORAGE_KEY));
  } catch {
    return {};
  }
}

function saveIfStorageAllows(preferences: UserPreferences): void {
  try {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    return;
  }
}
