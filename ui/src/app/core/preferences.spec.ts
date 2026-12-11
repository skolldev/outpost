import { TestBed } from '@angular/core/testing';

import { COMPACT_VIEWPORT, Preferences, PREFERENCES_STORAGE_KEY } from './preferences';

class FakeViewportQuery extends EventTarget {
  readonly media = COMPACT_VIEWPORT;
  constructor(public matches: boolean) {
    super();
  }
  resizesTo(compact: boolean): void {
    this.matches = compact;
    this.dispatchEvent(new Event('change'));
  }
}

const realMatchMedia = window.matchMedia;

function viewportIsCompact(compact: boolean): FakeViewportQuery {
  const query = new FakeViewportQuery(compact);
  window.matchMedia = ((media: string) => {
    expect(media).toBe('(max-width: 1023px), (max-height: 900px)');
    return query;
  }) as unknown as typeof window.matchMedia;
  return query;
}

beforeEach(() => {
  localStorage.clear();
  viewportIsCompact(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  window.matchMedia = realMatchMedia;
});

describe('Preferences', () => {
  it('shows the full Log volume chart when nothing has been saved', () => {
    expect(TestBed.inject(Preferences).logChart()).toBe('full');
  });

  it('shows the slim chart when nothing has been saved and the viewport is short or narrow', () => {
    viewportIsCompact(true);

    expect(TestBed.inject(Preferences).logChart()).toBe('slim');
  });

  it('follows the viewport across the compact boundary while nothing is saved', () => {
    const viewport = viewportIsCompact(false);
    const preferences = TestBed.inject(Preferences);

    viewport.resizesTo(true);
    expect(preferences.logChart()).toBe('slim');

    viewport.resizesTo(false);
    expect(preferences.logChart()).toBe('full');
  });

  it('keeps a saved choice whatever the viewport', () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ log_chart: 'full' }));
    const viewport = viewportIsCompact(true);
    const preferences = TestBed.inject(Preferences);

    expect(preferences.logChart()).toBe('full');
    viewport.resizesTo(false);
    preferences.setLogChart('slim');
    viewport.resizesTo(true);
    viewport.resizesTo(false);
    expect(preferences.logChart()).toBe('slim');
  });

  it('stops following the viewport once destroyed', () => {
    const viewport = viewportIsCompact(false);
    const preferences = TestBed.inject(Preferences);
    TestBed.resetTestingModule();

    viewport.resizesTo(true);

    expect(preferences.logChart()).toBe('full');
  });

  it('reads a choice saved earlier in this browser', () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ log_chart: 'slim' }));

    expect(TestBed.inject(Preferences).logChart()).toBe('slim');
  });

  it('saves a choice as snake_case JSON the moment it is made', () => {
    const preferences = TestBed.inject(Preferences);

    preferences.setLogChart('hidden');

    expect(preferences.logChart()).toBe('hidden');
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!)).toEqual({
      log_chart: 'hidden',
    });
  });

  it.each([
    ['an unknown chart display', JSON.stringify({ log_chart: 'tiny' })],
    ['malformed JSON', '{log_chart'],
    ['a JSON value that is not an object', '"slim"'],
    ['JSON null', 'null'],
  ])('falls back to the full chart on %s', (_, stored) => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, stored);

    expect(TestBed.inject(Preferences).logChart()).toBe('full');
  });

  it('falls back to defaults when storage cannot be read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });

    expect(TestBed.inject(Preferences).logChart()).toBe('full');
  });

  it('keeps a choice for this page when storage refuses to save it', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const preferences = TestBed.inject(Preferences);

    preferences.setLogChart('slim');

    expect(preferences.logChart()).toBe('slim');
  });

  it('picks up a choice made in another tab', () => {
    const preferences = TestBed.inject(Preferences);

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: PREFERENCES_STORAGE_KEY,
        newValue: JSON.stringify({ log_chart: 'slim' }),
      }),
    );

    expect(preferences.logChart()).toBe('slim');
  });

  it('ignores other keys changing in another tab', () => {
    const preferences = TestBed.inject(Preferences);
    preferences.setLogChart('slim');

    window.dispatchEvent(new StorageEvent('storage', { key: 'theme', newValue: 'dark' }));

    expect(preferences.logChart()).toBe('slim');
  });

  it('falls back to defaults when another tab clears storage', () => {
    const preferences = TestBed.inject(Preferences);
    preferences.setLogChart('hidden');

    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }));

    expect(preferences.logChart()).toBe('full');
  });

  it('keeps pages centred when nothing has been saved', () => {
    expect(TestBed.inject(Preferences).pageWidth()).toBe('centred');
  });

  it('reads both choices saved earlier in this browser', () => {
    localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ log_chart: 'hidden', page_width: 'full' }),
    );
    const preferences = TestBed.inject(Preferences);

    expect(preferences.pageWidth()).toBe('full');
    expect(preferences.logChart()).toBe('hidden');
  });

  it('keeps pages centred on an empty page width', () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ page_width: '' }));

    expect(TestBed.inject(Preferences).pageWidth()).toBe('centred');
  });

  it('keeps pages centred on an unknown page width without losing the log chart choice', () => {
    localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ log_chart: 'slim', page_width: 'huge' }),
    );
    const preferences = TestBed.inject(Preferences);

    expect(preferences.pageWidth()).toBe('centred');
    expect(preferences.logChart()).toBe('slim');
  });

  it('picks up a page width chosen in another tab', () => {
    const preferences = TestBed.inject(Preferences);

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: PREFERENCES_STORAGE_KEY,
        newValue: JSON.stringify({ page_width: 'full' }),
      }),
    );

    expect(preferences.pageWidth()).toBe('full');
  });

  it('saves a page width beside the log chart choice', () => {
    const preferences = TestBed.inject(Preferences);
    preferences.setLogChart('slim');

    preferences.setPageWidth('full');

    expect(preferences.pageWidth()).toBe('full');
    expect(preferences.logChart()).toBe('slim');
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!)).toEqual({
      log_chart: 'slim',
      page_width: 'full',
    });
  });

  it('stops following other tabs once destroyed', () => {
    const preferences = TestBed.inject(Preferences);
    TestBed.resetTestingModule();

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: PREFERENCES_STORAGE_KEY,
        newValue: JSON.stringify({ log_chart: 'slim' }),
      }),
    );

    expect(preferences.logChart()).toBe('full');
  });
});
