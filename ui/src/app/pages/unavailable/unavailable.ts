import { ChangeDetectionStrategy, Component, DOCUMENT, inject, signal } from '@angular/core';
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

  private readonly browserLocation = inject(DOCUMENT).location;

  readonly checking = signal(false);

  async retry(): Promise<void> {
    this.checking.set(true);
    const requested = this.router.parseUrl(
      this.route.snapshot.queryParamMap.get('returnUrl') ?? '/issues',
    );
    try {
      await this.router.navigateByUrl(requested);
    } catch {
      this.loadInFull(this.router.serializeUrl(requested));
    } finally {
      this.checking.set(false);
    }
  }

  private loadInFull(path: string): void {
    this.browserLocation.assign(`${this.browserLocation.origin}${path}`);
  }
}
