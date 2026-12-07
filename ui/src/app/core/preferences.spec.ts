import { TestBed } from '@angular/core/testing';

import { Preferences, PREFERENCES_STORAGE_KEY } from './preferences';

beforeEach(() => localStorage.clear());

afterEach(() => vi.restoreAllMocks());

describe('Preferences', () => {
  it('shows the full Log volume chart when nothing has been saved', () => {
    expect(TestBed.inject(Preferences).logChart()).toBe('full');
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
