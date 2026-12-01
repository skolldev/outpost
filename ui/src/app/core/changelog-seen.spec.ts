import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { CHANGELOG_LAST_SEEN_KEY, CHANGELOG_URL, ChangelogSeen } from './changelog-seen';

const source = (...dates: string[]) =>
  `# Changelog\n\n${dates.map((d) => `## ${d}\n\n- Change.\n`).join('\n')}`;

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

  it('flags a release newer than the last seen one', async () => {
    const { seen, load } = setup('2026-10-14');
    await load(source('2026-10-28', '2026-10-14'));
    expect(seen.hasUnseen()).toBe(true);
  });

  it('does not flag when the latest release was seen', async () => {
    const { seen, load } = setup('2026-10-28');
    await load(source('2026-10-28'));
    expect(seen.hasUnseen()).toBe(false);
  });

  it('seeds first-time visitors without flagging anything', async () => {
    const { seen, load } = setup(null);
    await load(source('2026-10-28'));
    expect(seen.hasUnseen()).toBe(false);
    expect(localStorage.getItem(CHANGELOG_LAST_SEEN_KEY)).toBe('2026-10-28');
  });

  it('clears the flag once the changelog is opened', async () => {
    const { seen, load } = setup('2026-10-14');
    await load(source('2026-10-28', '2026-10-14'));
    seen.markSeen();
    TestBed.tick();
    expect(seen.hasUnseen()).toBe(false);
    expect(localStorage.getItem(CHANGELOG_LAST_SEEN_KEY)).toBe('2026-10-28');
  });

  it('flags nothing when the file cannot be loaded', () => {
    const { seen, http } = setup('2026-10-14');
    TestBed.tick();
    http.expectOne(CHANGELOG_URL).flush('x', { status: 404, statusText: 'Not Found' });
    TestBed.tick();
    expect(seen.hasUnseen()).toBe(false);
  });
});
