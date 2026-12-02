import { httpResource } from '@angular/common/http';
import { computed, effect, Injectable, signal } from '@angular/core';

const LATEST_VERSION = /^## (\d+\.\d+\.\d+)(?:\s|$)/m;
const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
const DATED_RELEASE = /^\d{4}-\d{2}-\d{2}$/;

export const CHANGELOG_LAST_SEEN_KEY = 'changelog.lastSeen';
export const CHANGELOG_URL = '/CHANGELOG.md';

@Injectable({ providedIn: 'root' })
export class ChangelogSeen {
  readonly source = httpResource.text(() => CHANGELOG_URL);

  private readonly latestVersion = computed(() =>
    this.source.hasValue() ? (LATEST_VERSION.exec(this.source.value())?.[1] ?? null) : null,
  );

  private readonly lastSeen = signal(readLastSeen());
  private readonly viewing = signal(false);

  readonly hasUnseen = computed(() => {
    const latest = this.latestVersion();
    const lastSeen = this.lastSeen();
    return latest !== null && lastSeen !== null && isNewer(latest, lastSeen);
  });

  constructor() {
    effect(() => {
      const latest = this.latestVersion();
      if (
        latest !== null &&
        (this.viewing() || this.lastSeen() === null) &&
        this.lastSeen() !== latest
      ) {
        this.lastSeen.set(latest);
        writeLastSeenIfStorageAllows(latest);
      }
    });
  }

  markSeen(): void {
    this.viewing.set(true);
  }
}

function isNewer(version: string, lastSeen: string): boolean {
  if (DATED_RELEASE.test(lastSeen)) return true;
  const latest = versionParts(version);
  const seen = versionParts(lastSeen);
  for (let i = 0; i < latest.length; i++) {
    if (latest[i] !== seen[i]) return latest[i] > seen[i];
  }
  return false;
}

function versionParts(version: string): number[] {
  return (VERSION.exec(version) ?? []).slice(1).map(Number);
}

function readLastSeen(): string | null {
  try {
    const stored = localStorage.getItem(CHANGELOG_LAST_SEEN_KEY);
    return stored !== null && (VERSION.test(stored) || DATED_RELEASE.test(stored)) ? stored : null;
  } catch {
    return null;
  }
}

function writeLastSeenIfStorageAllows(value: string): void {
  try {
    localStorage.setItem(CHANGELOG_LAST_SEEN_KEY, value);
  } catch {
    return;
  }
}
