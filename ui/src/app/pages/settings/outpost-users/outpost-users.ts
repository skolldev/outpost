import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { form, FormField, FormRoot, maxLength, required } from '@angular/forms/signals';
import { firstValueFrom } from 'rxjs';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmAlert, HlmAlertDescription, HlmAlertTitle } from '@spartan-ng/helm/alert';

import { Clipboard } from '../../../core/clipboard';
import { Api } from '../../../core/api';
import { valueOr } from '../../../core/value-or';
import { API_BASE } from '../../../core/api-base';
import { Feedback } from '../../../core/feedback';
import { AppUser, CreatedInvitation, Invitation } from '../../../core/models';
import { Session } from '../../../core/session';

const MAX_NOTE_LENGTH = 200;

@Component({
  selector: 'app-outpost-user-settings',
  imports: [
    DatePipe,
    FormRoot,
    FormField,
    HlmButton,
    HlmDialogImports,
    HlmInput,
    HlmFieldImports,
    HlmSelectImports,
    HlmAlert,
    HlmAlertTitle,
    HlmAlertDescription,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './outpost-users.html',
})
export class OutpostUsersSettings {
  private readonly clipboard = inject(Clipboard);
  private readonly api = inject(Api);
  private readonly feedback = inject(Feedback);
  private readonly session = inject(Session);

  private readonly usersResource = httpResource<AppUser[]>(() => `${API_BASE}/users`, {
    defaultValue: [],
  });
  readonly users = valueOr(this.usersResource, []);

  private readonly invitationsResource = httpResource<Invitation[]>(
    () => `${API_BASE}/invitations`,
    { defaultValue: [] },
  );
  readonly invitations = valueOr(this.invitationsResource, []);

  readonly createdInvitation = signal<CreatedInvitation | null>(null);
  readonly copied = signal<string | null>(null);

  readonly dialogOpen = signal(false);

  private readonly model = signal(blankInvitation());

  readonly invitationForm = form(
    this.model,
    (path) => {
      required(path.role, { message: 'Select a role.' });
      maxLength(path.note, MAX_NOTE_LENGTH, {
        message: `Keep the note under ${MAX_NOTE_LENGTH} characters.`,
      });
    },
    {
      submission: {
        action: async () => {
          const { role, note } = this.model();
          try {
            const created = await firstValueFrom(
              this.api.createInvitation(role, note.trim() === '' ? null : note.trim()),
            );
            this.closeDialog();
            this.createdInvitation.set(created);
            this.invitationsResource.reload();
          } catch {
            this.feedback.error('Could not create invitation.');
          }
        },
      },
    },
  );

  newInvitation(): void {
    this.invitationForm().reset(blankInvitation());
    this.dialogOpen.set(true);
  }

  closeDialog(): void {
    this.dialogOpen.set(false);
  }

  async revokeInvitation(id: number): Promise<void> {
    try {
      await firstValueFrom(this.api.revokeInvitation(id));
      if (this.createdInvitation()?.id === id) {
        this.createdInvitation.set(null);
      }
      this.invitationsResource.reload();
      this.feedback.success('Invitation revoked.');
    } catch {
      this.feedback.error('Could not revoke invitation.');
    }
  }

  copy(text: string): void {
    void this.clipboard.copy(text, 'invitation or reset link').then((copied) => {
      if (!copied) {
        this.feedback.error('Couldn’t copy: the browser blocked clipboard access.');
        return;
      }
      this.copied.set(text);
      setTimeout(() => this.copied.set(null), 1500);
    });
  }

  readonly createdReset = signal<{ userId: number; email: string; url: string } | null>(null);

  isSelf(user: AppUser): boolean {
    return user.email.toLowerCase() === this.session.user()?.email.toLowerCase();
  }

  async resetPassword(target: AppUser): Promise<void> {
    try {
      const created = await firstValueFrom(this.api.createPasswordReset(target.id));
      this.createdReset.set({ userId: target.id, email: target.email, url: created.url });
      this.usersResource.reload();
    } catch (error) {
      const detail = (error as HttpErrorResponse | undefined)?.error?.detail;
      this.feedback.error(typeof detail === 'string' ? detail : 'Could not create password reset.');
    }
  }

  async revokePasswordReset(userId: number): Promise<void> {
    try {
      await firstValueFrom(this.api.revokePasswordReset(userId));
      if (this.createdReset()?.userId === userId) {
        this.createdReset.set(null);
      }
      this.usersResource.reload();
      this.feedback.success('Password reset revoked.');
    } catch {
      this.feedback.error('Could not revoke password reset.');
    }
  }

  readonly confirmDeleteUserId = signal<number | null>(null);

  requestDeleteUser(id: number): void {
    this.confirmDeleteUserId.set(id);
  }

  cancelDeleteUser(): void {
    this.confirmDeleteUserId.set(null);
  }

  async deleteUser(id: number): Promise<void> {
    try {
      await firstValueFrom(this.api.deleteUser(id));
      this.confirmDeleteUserId.set(null);
      this.usersResource.reload();
      this.feedback.success('User deleted.');
    } catch (error) {
      const detail = (error as HttpErrorResponse | undefined)?.error?.detail;
      this.feedback.error(typeof detail === 'string' ? detail : 'Could not delete user.');
    }
  }

  readonly roles = [
    { value: 'member', label: 'member' },
    { value: 'admin', label: 'admin' },
  ];

  readonly roleLabel = (value: string): string =>
    this.roles.find((role) => role.value === value)?.label ?? value;
}

function blankInvitation(): { role: string; note: string } {
  return { role: '', note: '' };
}
