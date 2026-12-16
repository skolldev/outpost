import { constants } from 'node:os';
import { dirname, join } from 'node:path';
import { render } from 'ink';
import { alertSettings, attention } from './attention.js';
import { messageOf } from './message-of.js';
import { trustNodeAndOperatingSystem } from './net/certificates.js';
import { HttpClient } from './net/http-client.js';
import { openInBrowser } from './open-in-browser.js';
import { rememberedFilters } from './remembered-filters.js';
import { configFile, saveSignIn, startingPoint } from './sign-in.js';
import { App } from './ui/App.js';
import { ColorEnabled } from './ui/color.js';

declare const TUI_VERSION: string;

const REFRESH_EVERY_MS = 10_000;

async function main(): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Outpost needs an interactive terminal.');
  }
  const { env } = process;
  const file = configFile(env);
  const start = await startingPoint(env, file);
  const filters = rememberedFilters(join(dirname(file), 'tui-filters.json'), process.cwd());
  const signals = attention((text) => process.stdout.write(text), await alertSettings(file));
  restoreTitleOnExit(signals.restoreTitle);
  const http = new HttpClient({ env, trust: trustNodeAndOperatingSystem() });
  const app = render(
    <ColorEnabled value={!env['NO_COLOR']}>
      <App
        version={TUI_VERSION}
        start={start}
        tokenComesFromVariable={!!env['OUTPOST_TOKEN']?.trim()}
        http={http}
        save={(signIn) => saveSignIn(file, signIn)}
        filters={await filters.read()}
        saveFilter={filters.save}
        attention={signals}
        openInBrowser={(url) => openInBrowser(url)}
        refreshEveryMs={REFRESH_EVERY_MS}
      />
    </ColorEnabled>,
    { alternateScreen: true, incrementalRendering: true },
  );
  await app.waitUntilExit();
  await filters.settled();
}

function restoreTitleOnExit(restoreTitle: () => void): void {
  process.once('exit', restoreTitle);
  for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => process.exit(128 + constants.signals[signal]));
  }
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(messageOf(error));
    process.exit(1);
  },
);
