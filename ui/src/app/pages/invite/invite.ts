import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { email, form, FormField, FormRoot, minLength, required } from '@angular/forms/signals';
import { ActivatedRoute, Router } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmCard } from '@spartan-ng/helm/card';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { NgIconComponent, provideIcons } from '@ng-icons/core';
import { lucideTowerControl } from '@ng-icons/lucide';

import { API_BASE } from '../../core/api-base';
import { Feedback } from '../../core/feedback';
import { InvitationLookup } from '../../core/models';
import { MIN_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH_MESSAGE } from '../../core/password-policy';
import { Session } from '../../core/session';

@Component({
  selector: 'app-invite',
  imports: [FormRoot, FormField, HlmButton, HlmInput, HlmCard, ...HlmFieldImports, NgIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [provideIcons({ lucideTowerControl })],
  templateUrl: './invite.html',
})
export class InvitePage {
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly feedback = inject(Feedback);
  private readonly secret = inject(ActivatedRoute).snapshot.paramMap.get('secret') ?? '';

  private readonly lookup = httpResource<InvitationLookup>(() => ({
    url: `${API_BASE}/auth/invitation`,
    method: 'POST',
    body: { secret: this.secret },
  }));

  readonly role = computed(() => (this.lookup.hasValue() ? this.lookup.value().role : null));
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

  private readonly model = signal({ email: '', password: '' });

  readonly accountForm = form(
    this.model,
    (path) => {
      required(path.email, { message: 'Email is required.' });
      email(path.email, { message: 'Enter a valid email address.' });
      required(path.password, { message: 'Password is required.' });
      minLength(path.password, MIN_PASSWORD_LENGTH, { message: MIN_PASSWORD_LENGTH_MESSAGE });
    },
    {
      submission: {
        action: async () => {
          const { email, password } = this.model();
          try {
            await this.session.redeemInvitation(this.secret, email.trim(), password);
          } catch (error) {
            this.reportFailure(error);
            return;
          }
          await this.router.navigateByUrl('/issues');
        },
      },
    },
  );

  private reportFailure(error: unknown): void {
    const status = (error as HttpErrorResponse | undefined)?.status;
    if (status === 409) {
      this.feedback.error(
        'That email already has an account. Sign in instead, or use another email.',
      );
    } else if (status === 404) {
      this.lookup.reload();
    } else {
      this.feedback.error('Could not create your account.');
    }
  }
}
