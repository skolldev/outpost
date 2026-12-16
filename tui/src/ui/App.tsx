import { useMemo, useState } from 'react';
import type { HttpClient } from '../net/http-client.js';
import { parseInstallationUrl, type SignIn, type StartingPoint } from '../sign-in.js';
import { checkInstallation, TuiApi } from '../tui-api.js';
import { IssuesScreen } from './IssuesScreen.js';
import { TokenStep, UrlStep } from './SignInScreen.js';

export interface AppProps {
  readonly start: StartingPoint;
  readonly tokenComesFromVariable: boolean;
  readonly http: HttpClient;
  readonly save: (signIn: SignIn) => Promise<void>;
  readonly openInBrowser: (url: string) => Promise<boolean>;
  readonly refreshEveryMs: number;
}

type Screen =
  | { readonly name: 'url'; readonly problem?: string }
  | { readonly name: 'token'; readonly url: string; readonly problem?: string }
  | { readonly name: 'issues'; readonly url: string; readonly token: string };

export function App({
  start,
  tokenComesFromVariable,
  http,
  save,
  openInBrowser,
  refreshEveryMs,
}: AppProps) {
  const [screen, setScreen] = useState<Screen>(() => firstScreen(start));
  const signedIn = screen.name === 'issues' ? screen : undefined;
  const url = signedIn?.url;
  const token = signedIn?.token;
  const api = useMemo(
    () => (url && token ? new TuiApi(http, url, token) : undefined),
    [http, url, token],
  );

  if (screen.name === 'url') {
    return (
      <UrlStep
        problem={screen.problem}
        onSubmit={async (typed, signal) => {
          const installation = parseInstallationUrl(typed);
          if (!installation) {
            throw new Error('That is not a URL. Enter one such as https://outpost.example.com.');
          }
          await checkInstallation(http, installation, signal);
          const variableToken = tokenComesFromVariable ? start.token : undefined;
          if (variableToken) {
            await save({ url: installation });
            signal.throwIfAborted();
            setScreen({ name: 'issues', url: installation, token: variableToken });
          } else {
            setScreen({ name: 'token', url: installation });
          }
        }}
      />
    );
  }
  if (screen.name === 'token' || !api) {
    return (
      <TokenStep
        installation={screen.url}
        problem={screen.name === 'token' ? screen.problem : undefined}
        onSubmit={async (pasted, signal) => {
          await new TuiApi(http, screen.url, pasted).version(signal);
          await save({ url: screen.url, token: pasted });
          signal.throwIfAborted();
          setScreen({ name: 'issues', url: screen.url, token: pasted });
        }}
        onOpenTokenPage={(page) => void openInBrowser(page)}
        onBack={() => setScreen({ name: 'url' })}
      />
    );
  }
  return (
    <IssuesScreen
      api={api}
      installation={screen.url}
      refreshEveryMs={refreshEveryMs}
      openInBrowser={openInBrowser}
      onTokenRefused={(reason) =>
        setScreen({
          name: 'token',
          url: screen.url,
          problem:
            tokenComesFromVariable && screen.token === start.token
              ? `${reason} It comes from OUTPOST_TOKEN, which overrides a saved token: change or unset it too.`
              : reason,
        })
      }
    />
  );
}

function firstScreen({ url, token, problem }: StartingPoint): Screen {
  if (!url) {
    return { name: 'url', problem };
  }
  return token ? { name: 'issues', url, token } : { name: 'token', url, problem };
}
