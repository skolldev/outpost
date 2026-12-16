# Outpost TUI

A terminal interface for [Outpost](https://getoutpost.dev) to leave open beside other work:
unresolved Issues above, live Log Records below. `?` lists every key.

## Install

You need Node 22.19 or newer, and an Outpost of version 0.5.0 or newer.

```bash
npx @skolldev/outpost
```

runs it without installing. To install the `outpost` command:

```bash
npm install -g @skolldev/outpost
```

The TUI has the same version numbers as Outpost and works with a newer one. When yours is an earlier
minor version, the TUI stops and prints the command that installs the matching version.

## Sign in

1. Enter the address you open Outpost at in your browser.
2. Press Enter to open the page that creates an API Token, with the Outpost TUI preset chosen.
   Create the token and copy it.
3. Paste the token into the TUI and press Enter.

Both are saved in `~/.config/outpost/tui.json` (`%APPDATA%\outpost\tui.json` on Windows). To use
others, set `OUTPOST_URL` and `OUTPOST_TOKEN`.

If you reach Outpost through a proxy, set `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`. The TUI does
not read the proxy settings of your operating system.

## Filters

`f` chooses Projects and Environments. The choice is remembered for the directory the TUI was
started in.

## Alerts for new Issues

The terminal title counts the new Issues you have not looked at. To be alerted as well, add one or
both of these to `~/.config/outpost/tui.json` (`%APPDATA%\outpost\tui.json` on Windows):

```json
{
  "bell": true,
  "desktop_notification": true
}
```

Over SSH, and on Windows, the notification is left to the terminal, and not every terminal shows one.
