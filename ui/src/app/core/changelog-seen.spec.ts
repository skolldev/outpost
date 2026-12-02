import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { CHANGELOG_SAMPLE as sample } from '../../../tools/changelog/fixtures/changelog-sample';
import { CHANGELOG_LAST_SEEN_KEY, CHANGELOG_URL, ChangelogSeen } from './changelog-seen';

const source = (...versions: string[]) =>
  `# Changelog\n\n${versions.map((v) => `## ${v} — 2026-10-14\n\n- Change.\n`).join('\n')}`;

function setup(stored: string | null) {
  localStorage.clear();
  if (stored) localStorage.setItem(CHANGELOG_LAST_SEEN_KEY, stored);
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const seen = TestBed.inject(ChangelogSeen);
  const http = TestBed.inject(HttpTestingController);
  const load = async (body: string) => {
    TestBed.tick();
    http.expectOne(CHANGELOG_URL).flush(body);
    await TestBed.inject(ApplicationRef).whenStable();
    TestBed.tick();
  };
  return { seen, http, load };
}

describe('ChangelogSeen', () => {
  afterEach(() => localStorage.clear());

  it('flags the newest version of a generated changelog', async () => {
    const { seen, load } = setup('0.1.0');
    await load(sample);
    expect(seen.hasUnseen()).toBe(true);
  });

  it('flags a version newer than the last seen one', async () => {
    const { seen, load } = setup('0.9.0');
    await load(source('0.10.0', '0.9.0'));
    expect(seen.hasUnseen()).toBe(true);
  });

  it('does not flag when the latest version was seen', async () => {
    const { seen, load } = setup('0.10.0');
    await load(source('0.10.0', '0.9.0'));
    expect(seen.hasUnseen()).toBe(false);
  });

  it('flags a version for a browser that last saw a dated release', async () => {
    const { seen, load } = setup('2026-10-14');
    await load(source('0.1.0'));
    expect(seen.hasUnseen()).toBe(true);
  });

  it('reseeds an unreadable last seen value without flagging', async () => {
    const { seen, load } = setup('garbage');
    await load(source('0.2.0'));
    expect(seen.hasUnseen()).toBe(false);
    expect(localStorage.getItem(CHANGELOG_LAST_SEEN_KEY)).toBe('0.2.0');
  });

  it('seeds first-time visitors without flagging anything', async () => {
    const { seen, load } = setup(null);
    await load(source('0.2.0'));
    expect(seen.hasUnseen()).toBe(false);
    expect(localStorage.getItem(CHANGELOG_LAST_SEEN_KEY)).toBe('0.2.0');
  });

  it('clears the flag once the changelog is opened', async () => {
    const { seen, load } = setup('2026-10-14');
    await load(source('0.2.0', '0.1.0'));
    seen.markSeen();
    TestBed.tick();
    expect(seen.hasUnseen()).toBe(false);
    expect(localStorage.getItem(CHANGELOG_LAST_SEEN_KEY)).toBe('0.2.0');
  });

  it('flags nothing when the file cannot be loaded', () => {
    const { seen, http } = setup('0.1.0');
    TestBed.tick();
    http.expectOne(CHANGELOG_URL).flush('x', { status: 404, statusText: 'Not Found' });
    TestBed.tick();
    expect(seen.hasUnseen()).toBe(false);
  });
});
