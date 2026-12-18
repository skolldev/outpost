/**
 * The colour theme, shared by the landing page and the docs. It uses Starlight's
 * storage key and values, so a choice made on either is the choice on both.
 */
export type Theme = 'auto' | 'dark' | 'light';

/** Starlight's key. It stores `dark`, `light`, or an empty string for auto. */
const KEY = 'starlight-theme';

export function loadTheme(): Theme {
  const stored = localStorage.getItem(KEY);
  return stored === 'dark' || stored === 'light' ? stored : 'auto';
}

export function storeTheme(theme: Theme): void {
  localStorage.setItem(KEY, theme === 'auto' ? '' : theme);
}

/** Applies `theme` to the page, both the way Starlight does and the way Tailwind's `dark:` does, and to every theme select. */
export function showTheme(theme: Theme): void {
  const resolved =
    theme === 'auto' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : theme;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.classList.toggle('dark', resolved === 'dark');
  document
    .querySelectorAll<HTMLSelectElement>('[data-theme-select] select, starlight-theme-select select')
    .forEach((select) => {
      select.value = theme;
    });
}

/**
 * Keeps the page on the stored theme when another tab changes it, and when the back
 * button restores the page as it was before a change.
 */
export function followStoredTheme(): void {
  addEventListener('storage', (event) => {
    if (event.key === KEY || event.key === null) showTheme(loadTheme());
  });
  addEventListener('pageshow', (event) => {
    if (event.persisted) showTheme(loadTheme());
  });
}
