---
title: Use the Outpost TUI
description: Install the Outpost TUI and sign it in, to watch issues and log records from a terminal.
sidebar:
  label: Outpost TUI
  order: 11
---

The [Outpost TUI](/docs/learn/access/#outpost-tui) shows unresolved issues and live log records in a
terminal. It needs Node 22.19 or newer.

## Start it

Run it without installing:

```bash
npx @skolldev/outpost
```

Or install the `outpost` command:

```bash
npm install -g @skolldev/outpost
outpost
```

The TUI has the same version numbers as Outpost. When your Outpost is an older minor version, the TUI
stops and prints the command that installs the matching one.

## Sign in

On its first start the TUI asks for your Outpost URL and an API token:

1. Enter the address you open Outpost at in your browser.
2. Press Enter. The TUI opens **Settings → API tokens** with the **Outpost TUI** preset chosen. Choose
   **Create token** and copy the token.
3. Paste the token into the TUI and press Enter.

The TUI saves both in `outpost/tui.json` under `$XDG_CONFIG_HOME`, or `~/.config` when that is unset
(`%APPDATA%\outpost\tui.json` on Windows). To use others, set `OUTPOST_URL` and `OUTPOST_TOKEN`
before you start it.

The preset gives the token [`issues:write`](/docs/reference/scopes/#issueswrite) as well as
`telemetry:read`, so the TUI can resolve and mute issues.

When `OUTPOST_URL` and `OUTPOST_TOKEN` are already set, for example for a
[coding agent](/docs/quick-starts/coding-agent/), the TUI uses them and skips sign-in. A token made for
an agent usually has only `telemetry:read`, so the TUI cannot resolve or mute issues with it. To do
that, start the TUI where the two are unset, or point `OUTPOST_TOKEN` at a token made with the preset.

## Use it

Unresolved issues are at the top, and log records at `warn` and above below them. `?` lists every key,
and `q` quits.

## Next

- [Resolve and mute issues](/docs/learn/issue-lifecycle/#issue-status)
- [Scopes](/docs/reference/scopes/)
- [Search and filter logs](/docs/guides/using/search-and-filter-logs/)
