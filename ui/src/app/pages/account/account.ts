import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { form, FormField, FormRoot, minLength, required, validate } from '@angular/forms/signals';
import { firstValueFrom } from 'rxjs';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmFieldImports } from '@spartan-ng/helm/field';

import { Api } from '../../core/api';
import { API_BASE } from '../../core/api-base';
import { Feedback } from '../../core/feedback';
import { PasswordResetNotice } from '../../core/models';
import { MIN_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH_MESSAGE } from '../../core/password-policy';
import { Session } from '../../core/session';

@Component({
  selector: 'app-account',
  imports: [DatePipe, FormRoot, FormField, HlmButton, HlmInput, HlmFieldImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './account.html',
})
export class AccountPage {
  private readonly api = inject(Api);
  private readonly feedback = inject(Feedback);
  readonly session = inject(Session);

  private readonly lastResetResource = httpResource<PasswordResetNotice | null>(
    () => `${API_BASE}/auth/password-reset-notice`,
  );
  readonly lastReset = computed(() =>
    this.lastResetResource.hasValue() ? this.lastResetResource.value() : null,
  );

  private readonly empty = { currentPassword: '', newPassword: '', confirmPassword: '' };

  private readonly model = signal({ ...this.empty });

  readonly passwordForm = form(
    this.model,
    (path) => {
      required(path.currentPassword, { message: 'Current password is required.' });
      required(path.newPassword, { message: 'New password is required.' });
      minLength(path.newPassword, MIN_PASSWORD_LENGTH, { message: MIN_PASSWORD_LENGTH_MESSAGE });
      required(path.confirmPassword, { message: 'Confirm the new password.' });
      validate(path.confirmPassword, ({ value, valueOf }) =>
        value() === valueOf(path.newPassword)
          ? null
          : { kind: 'mismatch', message: 'Passwords do not match.' },
      );
    },
    {
      submission: {
        action: async () => {
          const { currentPassword, newPassword } = this.model();
          try {
            await firstValueFrom(this.api.changePassword(currentPassword, newPassword));
          } catch (error) {
            const status = (error as HttpErrorResponse | undefined)?.status;
            this.feedback.error(
              status === 401 ? 'Current password is incorrect.' : 'Could not change password.',
            );
            return;
          }
          this.passwordForm().reset({ ...this.empty });
          this.feedback.success('Password changed.');
        },
      },
    },
  );
}
