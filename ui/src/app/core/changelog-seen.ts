import { httpResource } from '@angular/common/http';
import { computed, effect, Injectable, signal } from '@angular/core';

const RELEASE_DATE = /^## (\d{4}-\d{2}-\d{2})[ \t]*$/m;

export const CHANGELOG_LAST_SEEN_KEY = 'changelog.lastSeen';
// Written by `pnpm changelog generate` into public/, so it is served from the bundle root.
export const CHANGELOG_URL = '/CHANGELOG.md';

/** Loads the changelog and tracks, per browser, whether its latest release has been seen. */
@Injectable({ providedIn: 'root' })
export class ChangelogSeen {
  readonly source = httpResource.text(() => CHANGELOG_URL);

  private readonly latestReleaseDate = computed(() =>
    this.source.hasValue() ? (RELEASE_DATE.exec(this.source.value())?.[1] ?? null) : null,
  );

  private readonly lastSeen = signal(readLastSeen());
  private readonly viewing = signal(false);

  readonly hasUnseen = computed(() => {
    const latest = this.latestReleaseDate();
    const lastSeen = this.lastSeen();
    return latest !== null && lastSeen !== null && latest > lastSeen;
  });

  constructor() {
    effect(() => {
      const latest = this.latestReleaseDate();
      // First visit is seeded so new users are not told about the whole history.
      if (
        latest !== null &&
        (this.viewing() || this.lastSeen() === null) &&
        this.lastSeen() !== latest
      ) {
        this.lastSeen.set(latest);
        writeLastSeen(latest);
      }
    });
  }

  markSeen(): void {
    this.viewing.set(true);
  }
}

function readLastSeen(): string | null {
  try {
    return localStorage.getItem(CHANGELOG_LAST_SEEN_KEY);
  } catch {
    return null;
  }
}

function writeLastSeen(value: string): void {
  try {
    localStorage.setItem(CHANGELOG_LAST_SEEN_KEY, value);
  } catch {
    // Storage unavailable: the dot simply shows again next visit.
  }
}
