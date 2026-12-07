import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';

export type LogChartDisplay = 'full' | 'slim' | 'hidden';

export const LOG_CHART_DISPLAYS: readonly LogChartDisplay[] = ['full', 'slim', 'hidden'];

export interface UserPreferences {
  log_chart?: LogChartDisplay;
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

function parse(raw: string | null): UserPreferences {
  if (raw === null) return {};
  try {
    const stored: unknown = JSON.parse(raw);
    const fields = typeof stored === 'object' && stored !== null ? stored : {};
    const logChart = asLogChartDisplay((fields as UserPreferences).log_chart);
    return logChart ? { log_chart: logChart } : {};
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
