import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';

export type LogChartDisplay = 'full' | 'slim' | 'hidden';

export const LOG_CHART_DISPLAYS: readonly LogChartDisplay[] = ['full', 'slim', 'hidden'];

export interface UserPreferences {
  log_chart: LogChartDisplay;
}

export const DEFAULT_PREFERENCES: UserPreferences = { log_chart: 'full' };

export const PREFERENCES_STORAGE_KEY = 'preferences';

@Injectable({ providedIn: 'root' })
export class Preferences {
  private readonly saved = signal<UserPreferences>(readSaved());

  readonly logChart = computed(() => this.saved().log_chart);

  constructor() {
    const followOtherTabs = (event: StorageEvent): void => {
      if (event.key === PREFERENCES_STORAGE_KEY || event.key === null)
        this.saved.set(parse(event.newValue));
    };
    window.addEventListener('storage', followOtherTabs);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('storage', followOtherTabs));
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

function asLogChartDisplay(value: unknown): LogChartDisplay {
  return LOG_CHART_DISPLAYS.includes(value as LogChartDisplay)
    ? (value as LogChartDisplay)
    : DEFAULT_PREFERENCES.log_chart;
}

function parse(raw: string | null): UserPreferences {
  if (raw === null) return { ...DEFAULT_PREFERENCES };
  try {
    const stored: unknown = JSON.parse(raw);
    const fields = typeof stored === 'object' && stored !== null ? stored : {};
    return { log_chart: asLogChartDisplay((fields as Partial<UserPreferences>).log_chart) };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

function readSaved(): UserPreferences {
  try {
    return parse(localStorage.getItem(PREFERENCES_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

function saveIfStorageAllows(preferences: UserPreferences): void {
  try {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    return;
  }
}
