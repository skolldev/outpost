import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { ChangelogSeen } from '../../core/changelog-seen';
import { renderChangelog } from './render-changelog';

@Component({
  selector: 'app-changelog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './changelog.html',
})
export class ChangelogPage {
  private readonly changelogSeen = inject(ChangelogSeen);
  protected readonly source = this.changelogSeen.source;

  protected readonly html = computed(() =>
    this.source.hasValue() ? renderChangelog(this.source.value()) : '',
  );

  constructor() {
    this.changelogSeen.markSeen();
  }
}
