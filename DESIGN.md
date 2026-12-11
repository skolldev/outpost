---
name: Outpost
description: Self-hosted error tracking and observability; a quiet field station where telemetry reports in.
colors:
  signal-blue: "oklch(0.53 0.243 264)"
  signal-blue-foreground: "oklch(0.985 0 0)"
  stone-canvas: "oklch(0.965 0.008 100)"
  field-ink: "oklch(0.185 0.01 65)"
  card-white: "oklch(1 0 0)"
  stone-wash: "oklch(0.93 0.008 100)"
  weathered-grey: "oklch(0.5 0.012 75)"
  sand-accent: "oklch(0.92 0.015 75)"
  hairline: "oklch(0.875 0.008 100)"
  ember-destructive: "oklch(0.62 0.22 33)"
  level-fatal: "oklch(0.44 0.2 15)"
  level-fatal-bg: "oklch(0.93 0.05 15)"
  level-error: "oklch(0.55 0.22 27)"
  level-error-bg: "oklch(0.955 0.035 27)"
  level-warn: "oklch(0.52 0.12 70)"
  level-warn-bg: "oklch(0.94 0.06 80)"
  level-info: "oklch(0.52 0.16 255)"
  level-info-bg: "oklch(0.95 0.04 255)"
  level-success: "oklch(0.48 0.13 150)"
  level-success-bg: "oklch(0.94 0.05 150)"
  level-muted-bg: "oklch(0.94 0.006 90)"
  level-trace: "oklch(0.63 0.012 75)"
  duration-p50: "oklch(0.55 0.14 225)"
  duration-p95: "oklch(0.58 0.19 35)"
typography:
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'Noto Sans', sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.4
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'Noto Sans', sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.55
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'Noto Sans', sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.43
  body-strong:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'Noto Sans', sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.43
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'Noto Sans', sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.33
  level-label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'Noto Sans', sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.33
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.33
rounded:
  sm: "4.8px"
  md: "6.4px"
  lg: "8px"
  xl: "11.2px"
  pill: "20.8px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  2xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.signal-blue}"
    textColor: "{colors.signal-blue-foreground}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "36px"
  button-outline:
    backgroundColor: "{colors.stone-canvas}"
    textColor: "{colors.field-ink}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "36px"
  button-outline-hover:
    backgroundColor: "{colors.stone-wash}"
  button-ghost:
    textColor: "{colors.field-ink}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "36px"
  button-ghost-hover:
    backgroundColor: "{colors.stone-wash}"
  button-sm:
    rounded: "{rounded.md}"
    height: "32px"
  input:
    textColor: "{colors.field-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "4px 10px"
    height: "36px"
  card:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.field-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.xl}"
    padding: "24px"
  data-panel:
    backgroundColor: "{colors.card-white}"
    rounded: "{rounded.lg}"
    padding: "16px"
  table-header:
    backgroundColor: "{colors.stone-wash}"
    textColor: "{colors.weathered-grey}"
    typography: "{typography.label}"
    padding: "8px 12px"
  table-cell:
    typography: "{typography.body}"
    padding: "10px 12px"
  badge-outline:
    textColor: "{colors.field-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
    height: "20px"
  level-badge-error:
    backgroundColor: "{colors.level-error-bg}"
    textColor: "{colors.level-error}"
    typography: "{typography.level-label}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
    height: "20px"
  level-badge-fatal:
    backgroundColor: "{colors.level-fatal-bg}"
    textColor: "{colors.level-fatal}"
    typography: "{typography.level-label}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
    height: "20px"
  filter-chip:
    backgroundColor: "{colors.level-info-bg}"
    textColor: "{colors.level-info}"
    typography: "{typography.mono}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
    height: "20px"
  nav-link:
    textColor: "{colors.weathered-grey}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  nav-link-active:
    backgroundColor: "{colors.sand-accent}"
    textColor: "{colors.field-ink}"
---

# Design System: Outpost

## Overview

**Creative North Star: "The Field Station"**

Outpost is a small, well-kept post at the edge of someone's infrastructure, where
instruments report in and a developer checks them between other jobs or in the middle
of an incident. The interface behaves like good field equipment: practical, legible,
quiet when nothing is wrong, and specific when something is. It is built to be scanned
under pressure, not admired.

Density is high but calm. A stone-tinted canvas holds white working surfaces edged by
hairlines; one saturated Signal Blue marks what can be acted on; everything else is a
neutral of warm grey. Colour beyond that is reserved for meaning: severity levels,
per-project identity, duration percentiles. Type is the operating system's own sans at
small sizes, with monospace for anything a machine produced. Light and dark are twins
of the same station, not two moods.

The system rejects three things: the dashboard wall (grids of competing charts and
gauges), SaaS marketing gloss inside the app (gradients, glows, hero type,
illustration), and the neon-terminal dark mode (black-and-green, glowing text).

**Key Characteristics:**
- Warm stone neutrals with a single cool accent.
- Colour encodes data meaning only; chrome stays neutral.
- Small, dense type: 14px body, 12px labels and metadata, mono for machine text.
- Hairline borders and tonal surfaces define structure; lift is subtle and earned.
- Every colour token has a dark twin; the dark theme is a calm navy-charcoal, not black.
- Compact controls (32–36px) that get out of the way of the data.

## Colors

A warm, low-chroma stone palette carries the structure, one high-chroma blue carries
action, and a fixed set of semantic hues carries telemetry meaning. All values are
OKLCH in `ui/src/styles.css`, which is the source of truth; each has a `.dark` twin
(listed in `.impeccable/design.json`).

### Primary
- **Signal Blue** (`signal-blue`): primary buttons, focus rings, links, the logo mark,
  sparkline bars, the "new changes" dot. It means "act here" or "this is selected".
  In dark mode it lightens and primary buttons take dark text.

### Neutral
- **Stone Canvas** (`stone-canvas`): the page background behind every working surface.
  In dark mode, a deep navy-charcoal.
- **Field Ink** (`field-ink`): primary text, warm near-black.
- **Card White** (`card-white`): cards, the header bar, popovers, table bodies. The
  working surface sits one step lighter than the canvas.
- **Stone Wash** (`stone-wash`): muted and secondary fills: table header rows, hover
  states, segmented-control backgrounds.
- **Weathered Grey** (`weathered-grey`): secondary text, metadata, column headers,
  inactive nav. Also the "muted" severity level.
- **Sand Accent** (`sand-accent`): the selected nav item and accent hover. Warmer than
  Stone Wash so the active section reads without using blue.
- **Hairline** (`hairline`): every border and input stroke. In dark mode, white at
  10% (15% for inputs).
- **Ember** (`ember-destructive`): destructive actions, shown as a 10% tint with Ember
  text, never a solid red button.

### Semantic: severity levels
Fatal (deep crimson), Error (red), Warn (ochre), Info (blue), Success (green) and Muted
(grey). Each level has a text colour and a pale `-bg` fill (in dark mode, a translucent
fill). Level badges pair them with a border of the text colour at 30%.

Fatal outranks Error in both themes: it is darker and more chromatic, never a paler
pink. In dark mode that puts Fatal below Error in lightness while it keeps 4.5:1 on its
badge fill.

Below Info, log levels step down in grey rather than taking a hue: Debug uses Muted, and
Trace (`level-trace`) is a paler grey (darker in dark mode), so the two stay apart in
the volume chart. A Trace badge is outlined in `level-trace` with no fill where a Debug
badge is filled. The Logs level toggles carry each level's chart colour as a square
swatch, so they double as the chart's legend, and "All" is pressed while no level is
picked.

**The Pressed Toggle Rule.** Every `aria-pressed` toggle group (the Logs Level toggles,
the Issues Status toggles) marks a pressed button with the `toggle-pressed` utility in
`styles.css`: a 10% Signal Blue tint and a 1px inset ring of Signal Blue, over 3:1
against the canvas in both themes. Unpressed buttons keep Field Ink text, except a level
a filter leaves out, which dims.

### Semantic: projects and percentiles
- **Project hues** (`--project-1`…`--project-8`): eight evenly spaced hues at matched
  lightness, assigned to Projects in multi-project charts and legends.
- **Duration p50 / p95** (`duration-p50` cool blue, `duration-p95` warm orange): the two
  lines of a duration trend.

### Named Rules
**The Meaning-Only Rule.** Colour beyond the neutrals and Signal Blue appears only when
it encodes something: a severity, a Project, a percentile. Chrome is never coloured for
decoration.

**The Twin Rule.** No colour token exists without a dark twin. `pnpm lint` enforces it;
raw colours and undefined `var(--…)` fail the build.

**The One Blue Rule.** Signal Blue is the only accent. A second accent colour for
emphasis or branding is not part of the system.

## Typography

**Body Font:** the system UI sans stack (San Francisco, Segoe UI, Roboto, Helvetica Neue…)
**Label/Mono Font:** the system monospace stack (SF Mono, Menlo, Consolas…)

**Character:** Native and unbranded. The type feels like part of the user's machine,
which suits a tool they host themselves. Hierarchy comes from weight and colour, not size.

### Hierarchy
- **Headline** (600, 1.25rem): page titles on settings and detail pages.
- **Title** (600, 1.125rem): the brand wordmark, issue and trace titles, card titles.
- **Body** (400, 0.875rem): table cells, form text, prose. The default size of the app.
- **Body Strong** (500, 0.875rem): issue titles in lists, button labels, emphasised values.
- **Label** (500, 0.75rem): column headers, metadata lines (culprit, "first 12d ago"),
  badges, the most-used size in the app.
- **Level Label** (600, 0.75rem, uppercase): severity badges only.
- **Mono** (400, 0.75–0.875rem): stack frames, log messages, attribute keys and values,
  filter chips, IDs, DSNs, release versions.

Numbers in tables use tabular figures and right alignment.

### Named Rules
**The Machine Text Rule.** Anything a program emitted (log lines, frames, IDs, attribute
`key = value`, versions) is set in mono. Anything a person reads as UI is sans.

**The Small Scale Rule.** Nothing in the app is larger than 1.25rem. Importance is shown
with weight (500/600) and Field Ink against Weathered Grey, not with bigger type.

**The Uppercase Budget Rule.** Uppercase is limited to severity badges and small,
tracked section labels, including one that names a group of links. Never on
buttons, titles or nav links.

## Layout

A single full-height column: a white header bar (brand, section nav, theme and account
controls) with a second row of global filters (Projects, Environment Names, time
range), then a scrolling main area on the stone canvas. Header and main share a centred
container capped at 96rem with a 16px gutter; main has 24px vertical padding. The cap is
the Page width preference's default, Centred; Full width lifts it from all three together,
keeping the gutter, and pages with their own narrower cap keep it.

List pages follow one rhythm: a toolbar row (segmented status filter, search, sort on
the far right) 16px above a bordered table that fills the remaining height and scrolls
internally under a sticky header. Detail pages stack cards and bordered panels with
16–24px between them.

Spacing follows a 4px base: 4, 8, 12, 16, 24, 32. Table cells are 12px across and 10px
down; header cells 8px down. Forms reserve a one-line error slot under each field so
validation never shifts the layout.

The app targets desktop. Responsive variants are rare; layouts should hold at laptop
width (~1280px) and wrap toolbars rather than collapse into mobile patterns.

### Named Rules
**The Single Signal Rule.** A page leads with one primary view (a table, a waterfall, a
timeline). Supporting charts are small and inline, like the 14-day sparkline in a row,
never a grid of equal-weight panels.

## Elevation & Depth

Depth is mostly tonal: Stone Canvas below, Card White above, hairline borders between.
A subtle lift is allowed. Cards, inputs and outline buttons carry the faintest shadow
(`shadow-xs`), and cards add a 1px ring of Field Ink at 10%. Floating layers (popovers,
dropdown menus, dialogs, tooltips, toasts) are the only surfaces that clearly sit above
the page.

### Shadow Vocabulary
- **Rest lift** (`box-shadow: 0 1px 2px 0 rgb(0 0 0 / 0.05)`): cards, inputs, outline
  buttons. Barely visible; it separates a control from the canvas.
- **Floating** (the spartan popover/dialog shadow): menus, popovers, dialogs only.

### Named Rules
**The Earned Lift Rule.** A shadow may mark an interactive or floating surface. Static
content panels use a hairline border, not a shadow. Never stack shadows or use them as
decoration or glow.

## Shapes

Gently rounded, consistent corners derived from one `--radius` of 8px: controls at
6.4px, bordered panels and tables at 8px, cards at 11.2px, and badges and chips as
full pills. Status dots and avatars are circles. Borders are 1px Hairline everywhere;
there are no thick rules, dashed frames or decorative outlines. Charts are hand-built
SVG bars and stripes with square ends.

## Components

### Buttons
Quiet and exact: compact, medium-weight labels, minimal chrome.
- **Shape:** gently rounded (6.4px); 36px tall by default, 32px small, 24px extra-small.
- **Primary:** Signal Blue fill, white label, 10px horizontal padding. One per view at most.
- **Outline:** canvas fill with a hairline border and rest lift; hover fills with Stone Wash.
- **Ghost:** no fill until hover; used for header controls, icon buttons and menus.
- **Destructive:** Ember text on a 10% Ember tint, never solid red.
- **Hover / Focus:** hover darkens the fill (primary to 80%). Focus shows a solid 2px Signal
  Blue outline, offset 2px. Press nudges the button down 1px. Disabled is 50% opacity.

### Badges and chips
- **Badge:** a 20px pill with a 12px medium label. Outline badges name Environments
  and states ("muted").
- **Level badge:** uppercase semibold severity on its level's pale fill, with a border
  of the level colour at 30%.
- **Filter chip:** a mono `key = value ✕` pill in the Info palette. Clicking it removes
  that filter.

### Cards and panels
- **Card:** Card White, 11.2px corners, a 10% Field Ink ring, rest lift, 24px padding
  (16px when compact). Used for settings sections, forms and sign-in.
- **Data panel:** 8px corners, a hairline border, Card White or no fill, 16px padding.
  Holds tables, empty states and detail sections. This is far more common than the card.

### Inputs and fields
- **Style:** 36px tall (32px in toolbars), 6.4px corners, hairline stroke, transparent
  fill (in dark mode, a faint white wash), rest lift, Weathered Grey placeholder.
- **Focus:** the border turns Signal Blue inside a solid 2px Signal Blue outline.
- **Error:** Ember border and ring; the message appears in the reserved slot below.
- **Disabled:** 50% opacity, not-allowed cursor.

### Tables
The core component. Bordered, 8px-cornered container; sticky Stone Wash header in 12px
Weathered Grey; 14px body rows split by hairlines; numeric columns right-aligned with
tabular figures. A row is clickable as a whole and opens its detail. The first column
pairs a Body Strong title with a 12px metadata line below it. A selected row that opens a
side panel, such as a span in the trace waterfall, takes a Stone Wash fill and a 3px inset
Signal Blue bar on its leading edge, the one place a rule thicker than a hairline marks state.

### Navigation
- **Section nav:** inline text links in the header at 14px Weathered Grey, 6.4px
  corners. Hover turns the text Field Ink; the active section gets a Sand Accent fill.
- **Global filters:** a second header row with the project multi-select, Environment
  chips and the time-range picker. They persist in the URL across sections.

### Sparklines and stripes
Hand-rolled SVG: Signal Blue bars on a dotted baseline for event counts, per-day
level-coloured stripes for uptime, project hues for multi-project charts. No axes, no
gridlines, no chart library; details appear on hover in a popover or tooltip.

A timeline that a reader times events against, such as the Log Timeline, adds a time
axis: at most five 12px Weathered Grey labels with tabular figures, ending at "now" when
the chart ends at the present. It still has no gridlines. Buckets with
no records draw a dotted Weathered Grey baseline rather than nothing (ADR-0035).

## Do's and Don'ts

### Do:
- **Do** use only the semantic tokens in `ui/src/styles.css` (`bg-card`,
  `text-muted-foreground`, `--level-*`, `--project-*`) and give every new token a dark twin.
- **Do** keep Signal Blue for actions, selection, focus and links, and keep it to one
  accent.
- **Do** set machine-produced text (frames, logs, IDs, attributes, versions) in mono.
- **Do** show severity with the level badge and level colours, and nothing else.
- **Do** right-align numbers in tables with tabular figures.
- **Do** keep a visible, solid 2px Signal Blue focus outline (offset 2px, ≥3:1)
  on every interactive element
  (WCAG 2.2 AA and keyboard-first triage are commitments).
- **Do** use hairline-bordered panels for content and reserve shadows for cards,
  controls and floating layers.

### Don't:
- **Don't** build dashboard walls: grids of equal-weight charts, gauges and KPI tiles
  competing for attention.
- **Don't** bring SaaS marketing gloss into the app: gradients, glows, hero-size type,
  illustrations or decorative imagery.
- **Don't** make dark mode a neon terminal. No pure black, no green-on-black, no glowing
  text; it stays the navy-charcoal twin of the light theme.
- **Don't** use raw colours or Tailwind palette classes (`text-red-500`); `pnpm lint`
  rejects them.
- **Don't** introduce type above 1.25rem or a second typeface.
- **Don't** use solid red fills for destructive actions; use the Ember tint.
- **Don't** add a charting library; charts are hand-built SVG in `ui/src/app/shared/`.
