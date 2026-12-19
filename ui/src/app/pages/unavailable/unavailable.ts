import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import { lucideTowerControl } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCard } from '@spartan-ng/helm/card';

@Component({
  selector: 'app-unavailable',
  imports: [HlmButton, HlmCard, NgIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [provideIcons({ lucideTowerControl })],
  templateUrl: './unavailable.html',
})
export class UnavailablePage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly checking = signal(false);

  async retry(): Promise<void> {
    this.checking.set(true);
    try {
      await this.router.navigateByUrl(
        this.route.snapshot.queryParamMap.get('returnUrl') ?? '/issues',
      );
    } finally {
      this.checking.set(false);
    }
  }
}
