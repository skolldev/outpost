import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { httpResource } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { form, FormField, FormRoot, required, validateTree } from '@angular/forms/signals';
import { firstValueFrom } from 'rxjs';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmAlert, HlmAlertTitle, HlmAlertDescription } from '@spartan-ng/helm/alert';
import { Clipboard } from '../../../core/clipboard';
import { Api } from '../../../core/api';
import { valueOr } from '../../../core/value-or';
import { API_BASE } from '../../../core/api-base';
import { Feedback } from '../../../core/feedback';
import { Session } from '../../../core/session';
import { ApiToken, TokenScope } from '../../../core/models';
import { param, urlState } from '../../../core/url-state';
import { timeAgo } from '../../../shared/ui';

type Ownership = 'personal' | 'installation';

type Expiry = '7' | '30' | '90' | '365' | 'never';

const DEFAULT_EXPIRY: Record<Ownership, Expiry> = { personal: '90', installation: 'never' };

const DAY_MS = 86_400_000;

const EXPIRY_WARNING_DAYS = 7;

type ExpiryState =
  { kind: 'never' } | { kind: 'expired' } | { kind: 'soon'; label: string } | { kind: 'later' };

@Component({
  selector: 'app-api-token-settings',
  imports: [
    DatePipe,
    FormRoot,
    FormField,
    HlmButton,
    HlmDialogImports,
    HlmInput,
    HlmLabel,
    HlmCheckbox,
    ...HlmFieldImports,
    ...HlmSelectImports,
    HlmAlert,
    HlmAlertTitle,
    HlmAlertDescription,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './api-tokens.html',
})
export class ApiTokensSettings {
  private readonly clipboard = inject(Clipboard);
  private readonly api = inject(Api);
  private readonly feedback = inject(Feedback);
  readonly session = inject(Session);

  private readonly tokensResource = httpResource<ApiToken[]>(() => `${API_BASE}/tokens`, {
    defaultValue: [],
  });
  readonly tokens = valueOr(this.tokensResource, []);

  private readonly url = urlState({ preset: param.oneOf(['none', 'tui'], 'none') });

  readonly dialogOpen = signal(false);
  readonly createdToken = signal<ApiToken | null>(null);
  readonly copied = signal<string | null>(null);

  readonly scopeOptions = computed(() =>
    this.session.isAdmin() ? ALL_SCOPES : ALL_SCOPES.filter((scope) => !scope.adminOnly),
  );

  readonly ownershipOptions: readonly { value: Ownership; label: string }[] = [
    { value: 'personal', label: 'Personal' },
    { value: 'installation', label: 'Installation' },
  ];

  readonly ownershipLabel = (value: Ownership): string =>
    this.ownershipOptions.find((option) => option.value === value)?.label ?? value;

  readonly expiryOptions: readonly { value: Expiry; label: string }[] = [
    { value: '7', label: '7 days' },
    { value: '30', label: '30 days' },
    { value: '90', label: '90 days' },
    { value: '365', label: '1 year' },
    { value: 'never', label: 'Never' },
  ];

  readonly expiryLabel = (value: Expiry): string =>
    this.expiryOptions.find((option) => option.value === value)?.label ?? value;

  private readonly model = signal(blankToken());

  readonly tuiPresetChosen = computed(() => {
    const { scopes, ownership, expiry } = this.model();
    return (
      ownership === TUI_PRESET.ownership &&
      expiry === TUI_PRESET.expiry &&
      ALL_SCOPES.every(({ value }) => scopes[value] === TUI_PRESET.scopes[value])
    );
  });

  readonly tokenForm = form(
    this.model,
    (path) => {
      required(path.name, { message: 'Token name is required.' });
      validateTree(path.scopes, ({ value }) =>
        Object.values(value()).some(Boolean)
          ? null
          : { kind: 'atLeastOneScope', message: 'Select at least one scope.' },
      );
    },
    {
      submission: {
        action: async () => {
          const model = this.model();
          try {
            const created = await firstValueFrom(
              this.api.createToken({
                name: model.name,
                scopes: this.scopeOptions()
                  .map((scope) => scope.value)
                  .filter((scope) => model.scopes[scope]),
                personal: model.ownership === 'personal',
                expires_in_days: model.expiry === 'never' ? null : Number(model.expiry),
              }),
            );
            this.createdToken.set(created);
            this.closeDialog();
            this.tokensResource.reload();
          } catch {
            this.feedback.error('Could not create token.');
          }
        },
      },
    },
  );

  constructor() {
    effect(() => {
      const ownership = this.tokenForm.ownership().value();
      untracked(() => this.tokenForm.expiry().value.set(DEFAULT_EXPIRY[ownership]));
    });
    effect(() => {
      if (this.url.select('preset')() === 'tui') {
        untracked(() => {
          this.newToken();
          this.chooseTuiPreset();
          this.url.set({ preset: 'none' }, { replaceUrl: true });
        });
      }
    });
  }

  newToken(): void {
    this.tokenForm().reset(blankToken());
    this.dialogOpen.set(true);
  }

  chooseTuiPreset(): void {
    this.model.update(({ name }) => ({
      ...TUI_PRESET,
      name: name.trim() ? name : TUI_PRESET.name,
    }));
  }

  closeDialog(): void {
    this.dialogOpen.set(false);
  }

  async deleteToken(token: ApiToken): Promise<void> {
    try {
      await firstValueFrom(this.api.deleteToken(token.id));
      if (this.createdToken()?.id === token.id) {
        this.createdToken.set(null);
      }
      this.tokensResource.reload();
      this.feedback.success('Token deleted.');
    } catch {
      this.feedback.error('Could not delete token.');
    }
  }

  readonly timeAgo = timeAgo;

  expiryState(token: ApiToken): ExpiryState {
    if (!token.expires_at) {
      return { kind: 'never' };
    }
    const remaining = new Date(token.expires_at).getTime() - Date.now();
    if (remaining <= 0) {
      return { kind: 'expired' };
    }
    const days = Math.floor(remaining / DAY_MS);
    if (days >= EXPIRY_WARNING_DAYS) {
      return { kind: 'later' };
    }
    if (days === 0) {
      return { kind: 'soon', label: 'Expires in under a day' };
    }
    return { kind: 'soon', label: `Expires in ${days} ${days === 1 ? 'day' : 'days'}` };
  }

  hasScope(token: ApiToken, scope: TokenScope): boolean {
    return token.scopes.includes(scope);
  }

  cliSnippet(token: string): string {
    return `# CI: upload source maps after ng build
export SENTRY_URL=${location.origin}
export SENTRY_AUTH_TOKEN=${token}
export SENTRY_ORG=outpost
export SENTRY_PROJECT=<project-slug>
sentry-cli sourcemaps inject ./dist/<app>/browser
sentry-cli sourcemaps upload --release "<app>@$VERSION" ./dist/<app>/browser`;
  }

  readonly mcpSnippet = computed(() => {
    const created = this.createdToken();
    if (!created) {
      return '';
    }
    return JSON.stringify(
      {
        mcpServers: {
          outpost: {
            type: 'http',
            url: created.mcp_url,
            headers: { Authorization: `Bearer ${created.token}` },
          },
        },
      },
      null,
      2,
    );
  });

  readonly agentApiSnippet = computed(() => {
    const created = this.createdToken();
    if (!created?.mcp_url) {
      return '';
    }
    return `npx skills add skolldev/outpost --skill outpost-agent-api
export OUTPOST_URL=${created.mcp_url.replace(/\/mcp$/, '')}
export OUTPOST_TOKEN=${created.token}`;
  });

  copy(text: string): void {
    void this.clipboard.copy(text, 'api token setup').then((copied) => {
      if (!copied) {
        this.feedback.error('Couldn’t copy: the browser blocked clipboard access.');
        return;
      }
      this.copied.set(text);
      setTimeout(() => this.copied.set(null), 1500);
    });
  }
}

interface NewToken {
  readonly name: string;
  readonly scopes: Record<TokenScope, boolean>;
  readonly ownership: Ownership;
  readonly expiry: Expiry;
}

const TUI_PRESET: NewToken = {
  name: 'Outpost TUI',
  scopes: { 'telemetry:read': true, 'issues:write': true, 'artifacts:write': false },
  ownership: 'personal',
  expiry: DEFAULT_EXPIRY.personal,
};

function blankToken(): NewToken {
  return {
    name: '',
    scopes: { 'telemetry:read': true, 'issues:write': false, 'artifacts:write': false },
    ownership: 'personal',
    expiry: DEFAULT_EXPIRY.personal,
  };
}

const ALL_SCOPES: readonly {
  value: TokenScope;
  label: string;
  hint: string;
  adminOnly: boolean;
}[] = [
  {
    value: 'telemetry:read',
    label: 'telemetry:read',
    hint: 'Read telemetry from agents and the Outpost TUI.',
    adminOnly: false,
  },
  {
    value: 'issues:write',
    label: 'issues:write',
    hint: 'Resolve and mute Issues from the Outpost TUI.',
    adminOnly: false,
  },
  {
    value: 'artifacts:write',
    label: 'artifacts:write',
    hint: 'Upload source maps from CI with sentry-cli.',
    adminOnly: true,
  },
];
