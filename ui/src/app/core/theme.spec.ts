import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { OS_PREFERS_DARK, Theme, THEME_STORAGE_KEY, THEME_SWITCHING_CLASS } from './theme';

class FakeColorSchemeQuery extends EventTarget {
  readonly media = OS_PREFERS_DARK;
  constructor(public matches: boolean) {
    super();
  }
  osSwitchesTo(dark: boolean): void {
    this.matches = dark;
    this.dispatchEvent(new Event('change'));
  }
}

let osQuery: FakeColorSchemeQuery;
const realMatchMedia = window.matchMedia;

function osPrefersDark(dark: boolean): void {
  osQuery = new FakeColorSchemeQuery(dark);
  window.matchMedia = ((query: string) => {
    expect(query).toBe(OS_PREFERS_DARK);
    return osQuery;
  }) as unknown as typeof window.matchMedia;
}

function startTheme(): Theme {
  const theme = TestBed.inject(Theme);
  TestBed.tick();
  return theme;
}

const html = () => document.documentElement;

beforeEach(() => {
  localStorage.clear();
  html().classList.remove('dark');
  osPrefersDark(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  window.matchMedia = realMatchMedia;
});

describe('Theme', () => {
  it('follows a dark OS when nothing has been chosen', () => {
    osPrefersDark(true);

    const theme = startTheme();

    expect(theme.choice()).toBe('system');
    expect(html()).toHaveClass('dark');
  });

  it('keeps a saved Light choice even when the OS is dark', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    osPrefersDark(true);

    const theme = startTheme();

    expect(theme.choice()).toBe('light');
    expect(html()).not.toHaveClass('dark');
  });

  it('applies and saves a choice the moment it is made', () => {
    const theme = startTheme();

    theme.choose('dark');
    TestBed.tick();

    expect(html()).toHaveClass('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('switches theme with transitions off, so colours do not fade between themes', () => {
    const theme = startTheme();
    const classesWhenStyled: string[] = [];
    const realGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
      if (element === html()) classesWhenStyled.push(html().className);
      return realGetComputedStyle(element);
    });

    theme.choose('dark');
    TestBed.tick();

    expect(classesWhenStyled).toEqual([`${THEME_SWITCHING_CLASS} dark`]);
    expect(html()).toHaveClass('dark');
    expect(html()).not.toHaveClass(THEME_SWITCHING_CLASS);
  });

  it('follows the OS live while on System', () => {
    startTheme();

    osQuery.osSwitchesTo(true);
    TestBed.tick();

    expect(html()).toHaveClass('dark');
  });

  it('picks up a choice made in another tab', () => {
    const theme = startTheme();

    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'dark' }));
    TestBed.tick();

    expect(theme.choice()).toBe('dark');
    expect(html()).toHaveClass('dark');
  });

  it('falls back to System when another tab clears storage', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    const theme = startTheme();

    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }));
    TestBed.tick();

    expect(theme.choice()).toBe('system');
  });
});

describe('the theme script in index.html', () => {
  const headScript = (): string => {
    const head = new DOMParser().parseFromString(
      readFileSync(join(process.cwd(), 'src/index.html'), 'utf8'),
      'text/html',
    ).head;
    const scripts = head.querySelectorAll('script:not([src])');
    expect(scripts).toHaveLength(1);
    return scripts[0].textContent ?? '';
  };

  const savedValues = [null, 'light', 'dark', 'system', 'something-else'];
  const cases = savedValues.flatMap((saved) => [false, true].map((osDark) => ({ saved, osDark })));

  it.each(cases)(
    'paints the same theme as Theme (saved $saved, OS dark $osDark)',
    ({ saved, osDark }) => {
      if (saved !== null) localStorage.setItem(THEME_STORAGE_KEY, saved);
      osPrefersDark(osDark);

      new Function(headScript())();
      const paintedDark = html().classList.contains('dark');

      expect(paintedDark).toBe(TestBed.inject(Theme).isDark());
    },
  );
});
