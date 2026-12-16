# Outpost TUI

A terminal interface to leave open beside other work: unresolved Issues above, live Log Records
below. `?` lists every key.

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
