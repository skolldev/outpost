# An absolute time window stays on the page, and matches Issues by Event

Someone investigating an [[Incident]] wants the [[Log Record]]s, [[Issue]]s and [[Trace]]s received around it (#594). Only Logs could show an absolute stretch of time, through the `window` its chart brush writes (ADR-0011). Issues and Traces had the header's relative range, which cannot end in the past.

## Decisions

- **Logs, Issues and Traces share one page-local `window` param.** It shows as a removable chip with its times and replaces the bounds the header's range gives the list. The range stays relative, as ADR-0011 decided, and a link into another section drops the window like any other page filter (ADR-0032).
- **A window may have an open end** (`window=<from>..`), which means until now. An ongoing Incident's links use it, so reloading the page includes telemetry received since.
- **Changing Project or Environment keeps the window.** Widening an investigation to another Project must not lose its time. Picking a range in the header, even the one already shown, or removing the chip clears it. The range setter clears it in the same navigation, so a pick on an Issue's or Trace's detail page also holds for the list it returns to. Live tail on Logs sets it aside and applies it again when live stops, as it already did. This amends ADR-0011, where any change of scope cleared the brush.
- **An Incident's window starts before its [[First failure]]** by one check interval, and by at least five minutes. The fault began somewhere between the last successful [[Uptime Check]] and the first failed one, and intervals run up to an hour. When the First failure is unavailable, or retention has trimmed the early failed Uptime Checks so that the earliest one left is the one that opened the Incident or a later one, the window starts three intervals before the opening, again at least five minutes. The window ends at recovery.
- **An Incident's links also set the shortest range containing the window.** The Logs chart spans the range, so a shorter one would leave the window off the chart. Issues and Traces follow the same rule, so that removing the chip on any of the three falls back to a wider range that still includes the Incident.
- **An Issue is in a window when it has a retained Event inside it.** The Event must also match the selected Environments and Release. The header's range keeps its overlap test (ADR-0049), which over half an hour would list every long-running Issue whether or not it occurred then. A muted Issue gets no exemption here, because the Events it dropped are not retained. The window is half-open, like those of Logs and Traces.
- **The Issues link names every status.** The default, unresolved, would hide an Issue resolved since the Incident.
- **The destination pages do not mention the Incident.** The window selects by time, and Outpost does not know which records belong to the disruption (ADR-0014).

## Considered options

- **Absolute times in the header's range.** The window would follow the reader into every section. Rejected for the reason ADR-0011 gave: every page that reads the range would have to handle an end time. Each Incident already links to all three pages.
- **Keeping the overlap test for Issues.** No server change. Rejected: "View issues" would mostly list Issues that did not occur during the window.
- **Fixing an ongoing Incident's end when the link is made.** A shared link would always show the same stretch. Rejected: the end is already stale when the monitor page has been open a while.
- **A Widen button beside the chip, or editable times.** Rejected for now as too much interface. Removing the chip or picking a range widens.

## Consequences

- **An open-ended window and a range both give only a start**, so the Issues request has to say which of the two it sends.
- **Counts on a windowed Issues list still cover all retained Events**, as do last seen, users affected and the sparkline. The page does not say so.
- **An open-ended link shared during an Incident keeps growing after recovery.** The links on the monitor page end at recovery once it has recovered.
- **The Issue detail page keeps the window in its URL**, so the way back and next/previous follow the windowed list. It still opens on the newest Event, which may be later than the window.
- **Agents are unaffected.** `list_issues` keeps the overlap test for `from` and `to`.
