# UI charts are hand-rolled SVG on the server's bucket grid

Outpost has no charting library. The Log Timeline, the duration trend, the issue sparkline and the uptime stripes are hand-rolled SVG or %-positioned divs (`shared/`, `pages/uptime/`). A library would bring its own bucketing, axis and tooltip opinions, and every chart here is small enough that the geometry is a few dozen lines.

## Decisions

- **Buckets are placed on the grid the response reports.** The server snaps a window onto its bucket ladder and echoes the grid start and width (ADR-0026). `shared/bucket-grid.ts` places a bucket at `(start − gridFrom) / width` using those echoed values, never the window the client asked for; otherwise every bucket lands one index low. Empty buckets are absent from responses and drawn as gaps.
- **Plots are drawn in viewBox units and stretched to the real width**, so geometry is computed once per data change, not per resize.
- **Intl formatters are hoisted to module scope.** Constructing one is the expensive part, and the Log Timeline recomputes its bars on every pointer move during a drag.
- **The Log Timeline stacks levels in a fixed order, worst on top**, so a colour sits in the same place in every bar. Each level's height is rounded first and the top set from their sum; rounding the total separately can push a one-unit segment below the viewBox, where it is clipped.
- **A Log Timeline click is a one-bucket drag.** Press and drag commit the same way. Each column has a full-height hit target, so pointing at an empty bucket still selects it. The selection is half-open: it ends at the end of the last selected bucket, exclusive.
- **The duration trend draws p50 and p95 together**, so a reader can tell a broad slowdown ("everything got slower") from a tail-only one; the two share the same p95. p50 uses the calmer hue and p95 the warmer one (`--duration-p50`, `--duration-p95`), so a rising tail reads as alarming.
- **Gaps break the line.** Each series is drawn as runs of consecutive buckets, so missing data isn't bridged by a straight line. A run of one point is drawn as a short dash, because a one-point path renders nothing. The edge buckets are partial windows.
- **The duration axis tops out at the next round number** above the worst p95 (1, 1.5, 2, 3, 5 or 7.5 × 10ⁿ), so a step change has headroom. It is scaled in milliseconds but labelled with `formatDuration`, like durations elsewhere, except for a bare `0` at the baseline (`formatDuration` would print `0µs`). The time axis shows at most four labelled boundaries, not buckets; the outer two hang inward from the edges.
- **Charts are named for screen readers by what they show**: the series, the bucket width in words, and the peak value. The per-bucket `<title>` is what a pointer over a column surfaces.
- **The Log Timeline is pointer-only** (ADR-0011), so its specs assert on the request a brush causes, not on chart DOM.
- **Uptime stripes are UTC days.** A stripe is green when it has no failures or at least 99.9% successful checks ("three nines"): one stray failure in a day of minute checks isn't downtime worth flagging, and the tooltip still shows the count. A bare `YYYY-MM-DD` is pinned to UTC midnight before formatting, because Angular's `formatDate` reads it as local midnight and would shift the day.
- **Level colours resolve by own property.** `resolveLevel` uses `Object.hasOwn` on its alias table, so an ingested level named `constructor` maps to `muted` instead of matching `Object.prototype` (pinned by a test).
- **Project colours are deterministic per id** and resolved separately for each theme, so a Project keeps its colour across views and reloads.
