# The Outpost TUI is a small companion, shipped through npm

The [[Outpost TUI]] is a terminal interface a developer leaves open beside other work. It shows new [[Issue]]s and live [[Log Record]]s, and lets them resolve or mute an Issue without leaving the terminal. It is not a second full interface: it stays smaller than the web UI on purpose, and hands over to the browser for everything else. It runs on the developer's machine as a Node program installed from npm, and talks to one [[Installation]] over HTTP (ADR-0058).

## Decisions

- **It covers Issues and Log Records, and nothing more.** [[Trace]]s are out for good, not postponed, because a [[Trace waterfall]] is unreadable at this size. Admin work and chart pages stay in the browser too. One key opens the browser at the matching view, so leaving something out is never a dead end. A new web feature does not imply TUI work.
- **Issues and Log Records share one screen**, Issues above and the live tail below. Either can fill the screen, and a small terminal shows one at a time. It is glanced at, so nothing hides behind a tab.
- **An Issue opens as a short peek**: message, [[Culprit]], counts, [[Environment]]s, [[Release]] and the top in-app frames as `file:line`. The full stack, breadcrumbs and context are in the browser.
- **Status changes act on one keypress and can be undone.** Resolving and muting are reversible, so a confirmation would only slow triage down. [[Dropping new Events]] loses data for good and is not offered.
- **The Logs pane starts at `warn` and above** and filters by level and text. [[Attribute Filter]]s, the timeline and history search are not offered. It starts with the newest records of the last seven days, so a rare level or text does not scan everything Outpost retains.
- **Log Records run oldest to newest, unlike the web app's Logs page.** The pane is a live tail, and terminal tools add new lines at the bottom. The web page is for searching history, so it starts with the newest.
- **The live tail is opened before the recent records are read**, and records are matched by id. The other order would lose what arrives in between. After a reconnect that missed more than one page, the pane starts over instead of hiding a gap.
- **New Issues are marked in the list and counted in the terminal title.** A bell or desktop notification is opt-in. Reopened Issues do not count as new, because an Issue does not record when it was reopened. New means an id above the highest one Outpost had when the TUI started. `first_seen` comes from the clock of whatever sent the Event, so comparing it with the developer's clock would miss some Issues and wrongly mark others. The TUI polls the Issue list about every 10 seconds instead of adding a second stream.
- **Filters are remembered per directory**, so opening it in a repository shows that repository's [[Project]] again. They are kept in `tui-filters.json`, beside the config file and apart from the token. A remembered [[Environment Name]] is dropped only when no selected Project has it, not when the Projects merely stop sharing it.
- **It uses the terminal's own 16 colours**, not Outpost's palette, and honours `NO_COLOR`. A level is always written as a word as well.
- **Control sequences in telemetry are stripped before drawing.** Log bodies and exception messages can carry text an attacker wrote, and an escape sequence in one could otherwise drive the reader's terminal.
- **It contacts only the Installation.** It collects no usage data and never checks for updates, as the server does not (ADR-0042).

### Toolkit and packaging

- **TypeScript and Ink, on Node 22.19 or newer.** 22.19 is the first Node 22 in which a program can add the operating system's certificates to the ones it trusts.
- **The code lives in `tui/`** in this repository, so one pull request can change both sides of an endpoint. It shares no code with `ui/`.
- **It ships as `@skolldev/outpost` on npm**, with the command `outpost`. The unscoped name belongs to an unrelated package. The package is one bundled JavaScript file with no dependencies to install and no install scripts. The file checks the Node version before it loads anything else, so an older Node gets a sentence instead of a stack trace. For that, the bundle loads Node's own modules only when they are used: an import of something an older Node lacks would fail before the check.
- **It is released with the server under the same [[Outpost Version]].** npm hands out the newest TUI while an Installation may be months old, so the TUI compares versions at startup. If the server is too old, it stops and prints the command that installs the matching version. Too old means an earlier minor version. A patch release only fixes things (ADR-0042), so a server behind by a patch is no reason to stop. The command therefore asks for the newest patch of the server's minor version (`@skolldev/outpost@0.5`). An Installation that has no `/api/tui/**` at all gets a message naming the oldest Outpost Version that does, 0.5.0.

### Networks

- **A proxy comes only from `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`.** The TUI never looks one up through PAC, WPAD or the operating system's proxy settings. Another terminal tool did, and on a network whose PAC lookup never answered, each of its calls waited 10 seconds before going out. With no proxy variable set, the TUI connects directly, with no lookup first.
- **A connection that fails says which route it took**, naming the proxy when there was one, so a wrong variable is not mistaken for an Installation that is down.
- **It trusts the operating system's certificates as well as Node's**, because an internal certificate authority is common. They are read once at startup. There is no option to skip certificate checks, which would hand the token to whoever is in between.

## Considered options

- **Parity with the web UI.** Rejected because every future feature would be built twice.
- **Scriptable commands** (`outpost issues --json`). Deferred. Scripts would depend on the output, which makes it the stable public API Outpost has so far not committed to. Agents already have the [[Agent API]].
- **Running inside the container, or served over SSH.** The first helps only people with a shell on the host. The second needs a second port, host keys and another way to sign in on every Installation (ADR-0020).
- **OpenTUI**, which opencode runs on. It renders better, but it is pre-1.0 with several releases a week, and needs either a native build per platform or Node 26.4. Two lists and a peek do not need it. Revisit if Ink gets in the way.
- **Go with Bubble Tea, or Rust with Ratatui.** Both give a self-contained binary. Rejected because they add a language to the repository.
- **Reading the system proxy settings with a short timeout.** Rejected. It would bound the wait, not remove it, and on a network that needs a proxy the variables are already how other terminal tools learn of it.

## Consequences

- **A network configured only through PAC needs `HTTPS_PROXY` set by hand** if the Installation is behind that proxy.
- **The live tail may be held back by a proxy that buffers responses.** `NO_PROXY` for the Installation's host is the answer.
- **The repository now has React, in `tui/`, beside Angular.**
- **A release has a second artifact.** The release build publishes the package CI tested, not a rebuild, as it does for the image. CI must install and start that package on Linux and Windows before publication. On main, a separate macOS job checks the same package. Publication does not wait for it because hosted macOS runners can be unavailable. npm offers it only after a maintainer approves it (ADR-0042), so a new Outpost Version can be out a little before its TUI.
