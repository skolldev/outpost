# A page holds the header's time range through `RangeHold`; the select trigger forwards `aria-describedby`

Live tail on the Logs page ignores the global time range, but the range picker in the header kept showing "All time" or "Last 14 days" as if it applied. The picker lives in the shell, which every section shares, so the fix must not teach the shell about Logs.

## Decisions

- **A page sets aside the range through a root `RangeHold` service** (`ui/src/app/core/range-hold.ts`). `hold(reason)` shows `reason` beside the picker and returns a release function; the page calls it from an effect's cleanup, so leaving the page or stopping live tail releases it. The shell reads only `reason()` and knows nothing about which page holds it or why.
- **Each hold is its own token.** Release clears the hold only if it is still the current one, so a stale release cannot clear a newer hold. A second hold replaces the first; with one holder today (Logs live tail), stacking holds would be unused machinery.
- **A held picker stays operable and is not drawn as disabled.** DESIGN.md reserves 50% opacity for disabled controls. The held trigger takes the Stone Wash fill and muted text (`bg-muted text-muted-foreground`), the visible reason sits beside it, and the trigger's `aria-describedby` points at that reason. Changing the range while held is allowed; it applies when the hold ends.
- **`hlm-select-trigger` forwards an `aria-describedby` input to its inner button** and nulls the attribute on its host, the pattern `hlm-switch`, `hlm-checkbox` and `hlm-radio` already ship. The trigger's button has `role="combobox"`, whose name and description do not come from its content, so text placed inside the trigger is not read. This is a local change to vendored Helm code (ADR-0031: `ui/libs/` is written by the `spartan` CLI).

## Consequences

- A `spartan` update that regenerates `hlm-select-trigger.ts` drops the forward. The Shell specs ("Shell range selector held by a page", "Shell range selector on Logs") assert the accessible description, so the update fails the suite instead of losing it silently; re-apply the input and binding.
- Another page that ignores the range (for example a future live view) holds it the same way, with its own reason text.

## Considered options

- **The shell reads `live` from the URL on `/logs`.** Rejected: it puts Logs knowledge in the shared header, beside the existing `/uptime` path check, and each new case would add another.
- **Disabling the picker while held.** Rejected: the range is still a setting the reader may want to change for when live tail stops, and a disabled control cannot be focused to read why.
- **A wrapper `role="group"` labelled with the reason, leaving the Helm file untouched.** Rejected: screen readers announce a group label inconsistently when focus lands directly on the combobox.
