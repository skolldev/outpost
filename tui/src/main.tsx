import { render } from 'ink';
import { messageOf } from './message-of.js';
import { trustNodeAndOperatingSystem } from './net/certificates.js';
import { HttpClient } from './net/http-client.js';
import { openInBrowser } from './open-in-browser.js';
import { configFile, saveSignIn, startingPoint } from './sign-in.js';
import { App } from './ui/App.js';
import { ColorEnabled } from './ui/color.js';

const REFRESH_EVERY_MS = 10_000;

async function main(): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Outpost needs an interactive terminal.');
  }
  const { env } = process;
  const file = configFile(env);
  const start = await startingPoint(env, file);
  const http = new HttpClient({ env, trust: trustNodeAndOperatingSystem() });
  const app = render(
    <ColorEnabled value={!env['NO_COLOR']}>
      <App
        start={start}
        tokenComesFromVariable={!!env['OUTPOST_TOKEN']?.trim()}
        http={http}
        save={(signIn) => saveSignIn(file, signIn)}
        openInBrowser={(url) => openInBrowser(url)}
        refreshEveryMs={REFRESH_EVERY_MS}
      />
    </ColorEnabled>,
    { alternateScreen: true, incrementalRendering: true },
  );
  await app.waitUntilExit();
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(messageOf(error));
    process.exit(1);
  },
);
