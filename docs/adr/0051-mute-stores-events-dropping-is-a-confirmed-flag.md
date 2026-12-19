# Muting an Issue stores its Events; dropping them is a separate, confirmed flag

Ignore was one key (`i`) that both took an Issue out of Unresolved and dropped its new Events at ingest without confirmation. Most people pressing it wanted the first effect and got the second, which throws away telemetry Outpost then cannot show, against "report what was received, never infer it" (ADR-0014). We split it: **muted** is the Issue status (key `m`, Undo toast, `z` to undo) and keeps storing Events; **dropping new Events** is a boolean `drops_new_events` on a muted Issue, set only through a menu item and a confirmation dialog that states what is lost. Ingest drops an Event only when its Issue has the flag, and still counts what it drops and when.

## Decisions

- **One status plus a flag, not two statuses.** `status` is `unresolved | resolved | muted`; `drops_new_events` may be true only while the Issue is muted (a CHECK constraint), and leaving muted clears it. The Muted list is then one predicate, and an agent filtering `status=muted` sees every suppressed Issue and reads the flag, instead of learning a fourth status that is "muted, but worse".
- **The Muted list ignores the time range.** Muting is a decision, not telemetry in a window; the old filter (`last_seen` or last drop inside the range) hid a quiet muted Issue from the only list that shows it. Project, Environment Name, release and search still apply. The All list stays windowed, and a dropping Issue counts as active there while it keeps dropping. `find_issues` with `status=muted` behaves the same and says so in a caveat. *Amended by ADR-0062:* an absolute `window` does apply to muted Issues, on their retained Events only.
- **Existing ignored Issues migrate to muted with `drops_new_events = true`.** Their owners chose dropping; the migration keeps that behaviour rather than silently starting to store Events. `ignored_event_count`/`last_ignored_at` become `dropped_event_count`/`last_dropped_at`, and the wire and Tool vocabulary renames with them (`events_dropped`, `last_dropped`).
- **A muted Issue survives retention with no Events left**, as an ignored one did, so the decision is not forgotten.
- **Earlier ADRs are amended, not rewritten.** ADR-0022 (the drop path), ADR-0026 (the window predicate, superseded for the Muted list) and ADR-0030 (retention) carry a note pointing here.
- **PATCH applies only the fields sent** (ADR-0045): `{"status":"muted"}` keeps the current flag, `{"drops_new_events":true}` alone needs the Issue to be muted already. The UI always sends both, so Undo restores the exact previous state.
- **`i` is retired, not remapped.** Reusing it for Mute would change what an old habit does without telling anyone; leaving it inert is the safer surprise.

## Considered options

- **Statuses `muted` and `dropping`.** Rejected: two values for one list, and agents have to know both to see what is suppressed.
- **Keep the drop path behind a key with a confirmation.** Rejected: a destructive choice that is rare does not need a shortcut, and a key invites muscle memory past the dialog.
