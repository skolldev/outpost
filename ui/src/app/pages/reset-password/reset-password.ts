import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { form, FormField, FormRoot, minLength, required } from '@angular/forms/signals';
import { ActivatedRoute, Router } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmCard } from '@spartan-ng/helm/card';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import { lucideTowerControl } from '@ng-icons/lucide';

import { API_BASE } from '../../core/api-base';
import { Feedback } from '../../core/feedback';
import { PasswordResetLookup } from '../../core/models';
import { MIN_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH_MESSAGE } from '../../core/password-policy';
import { Session } from '../../core/session';

@Component({
  selector: 'app-reset-password',
  imports: [FormRoot, FormField, HlmButton, HlmInput, HlmCard, ...HlmFieldImports, NgIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [provideIcons({ lucideTowerControl })],
  templateUrl: './reset-password.html',
})
export class ResetPasswordPage {
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly feedback = inject(Feedback);
  private readonly secret = inject(ActivatedRoute).snapshot.paramMap.get('secret') ?? '';

  private readonly lookup = httpResource<PasswordResetLookup>(() => ({
    url: `${API_BASE}/auth/reset`,
    method: 'POST',
    body: { secret: this.secret },
  }));

  readonly email = computed(() => (this.lookup.hasValue() ? this.lookup.value().email : null));
  private readonly lookupStatus = computed(() =>
    this.lookup.status() === 'error'
      ? (this.lookup.error() as HttpErrorResponse | undefined)?.status
      : null,
  );
  readonly noLongerValid = computed(() => this.lookupStatus() === 404);
  readonly checkFailed = computed(() => {
    const status = this.lookupStatus();
    return status !== null && status !== 404;
  });

  private readonly model = signal({ password: '' });

  readonly passwordForm = form(
    this.model,
    (path) => {
      required(path.password, { message: 'Password is required.' });
      minLength(path.password, MIN_PASSWORD_LENGTH, { message: MIN_PASSWORD_LENGTH_MESSAGE });
    },
    {
      submission: {
        action: async () => {
          try {
            await this.session.redeemPasswordReset(this.secret, this.model().password);
          } catch (error) {
            if ((error as HttpErrorResponse | undefined)?.status === 404) {
              this.lookup.reload();
            } else {
              this.feedback.error('Could not set your password.');
            }
            return;
          }
          await this.router.navigateByUrl('/issues');
        },
      },
    },
  );
}
