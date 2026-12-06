import { computed, DestroyRef, effect, inject, Injectable, signal } from '@angular/core';

export type ThemeChoice = 'light' | 'dark' | 'system';

export const THEME_STORAGE_KEY = 'theme';

export const OS_PREFERS_DARK = '(prefers-color-scheme: dark)';

@Injectable({ providedIn: 'root' })
export class Theme {
  private readonly osQuery = window.matchMedia(OS_PREFERS_DARK);
  private readonly osPrefersDark = signal(this.osQuery.matches);
  private readonly chosen = signal<ThemeChoice>(readSavedChoice());

  readonly choice = this.chosen.asReadonly();

  readonly isDark = computed(() => {
    const choice = this.chosen();
    return choice === 'system' ? this.osPrefersDark() : choice === 'dark';
  });

  constructor() {
    effect(() => applyWithoutTransitions(this.isDark()));

    const followOs = (): void => this.osPrefersDark.set(this.osQuery.matches);
    this.osQuery.addEventListener('change', followOs);

    const followOtherTabs = (event: StorageEvent): void => {
      if (event.key === THEME_STORAGE_KEY || event.key === null)
        this.chosen.set(asThemeChoice(event.newValue));
    };
    window.addEventListener('storage', followOtherTabs);

    inject(DestroyRef).onDestroy(() => {
      this.osQuery.removeEventListener('change', followOs);
      window.removeEventListener('storage', followOtherTabs);
    });
  }

  choose(choice: ThemeChoice): void {
    this.chosen.set(choice);
    saveChoiceIfStorageAllows(choice);
  }
}

export const THEME_SWITCHING_CLASS = 'theme-switching';

function applyWithoutTransitions(dark: boolean): void {
  const root = document.documentElement;
  root.classList.add(THEME_SWITCHING_CLASS);
  root.classList.toggle('dark', dark);
  flushStylesSoNewColoursApplyWithoutTransitions(root);
  root.classList.remove(THEME_SWITCHING_CLASS);
}

function flushStylesSoNewColoursApplyWithoutTransitions(element: Element): void {
  void getComputedStyle(element).color;
}

function asThemeChoice(value: string | null): ThemeChoice {
  return value === 'light' || value === 'dark' ? value : 'system';
}

function readSavedChoice(): ThemeChoice {
  try {
    return asThemeChoice(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

function saveChoiceIfStorageAllows(choice: ThemeChoice): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    return;
  }
}
