# Keyboard focus is one solid outline, drawn by `styles.css` over the components' ring classes

The vendored spartan Helm components and the page templates show focus as a 3px box-shadow ring at 50% Signal Blue (`focus-visible:ring-3 focus-visible:ring-ring/50`) with `outline-none`. On a white card that ring measures 2.25:1 in light and 2.30:1 in dark, below the 3:1 that WCAG 2.2 AA 1.4.11 requires and PRODUCT.md commits to. A solid 2px `--ring` outline offset 2px measures 5.65:1 on cards (4.53:1 on the sidebar, the lowest pairing) in light and 5.41:1 in dark.

## Decisions

- **Focus is a solid 2px `--ring` outline, offset 2px.** The `focus-outline` utility in `ui/src/styles.css` defines it once. `@layer base` gives it to every `:focus-visible` element that does not opt out.
- **An unlayered rule in `styles.css` redraws the components' rings as that outline.** The rule matches elements whose classes carry a `focus-visible:ring…` utility, plus four Helm parts that draw focus on a container: combobox chips, the input group, the radio indicator and the calendar day. It applies `focus-outline` and sets `--tw-ring-color: transparent`. Unlayered declarations outrank every cascade layer, so it beats each element's `outline-none` and its ring colour without `!important`.
- **`outline-none` without a ring class still means no indicator.** The `<main>` element that the router focuses after navigation relies on this.
- **Invalid fields keep their red ring while focused.** The rule leaves `--tw-ring-color` alone on `aria-invalid` and `data-matches-spartan-invalid` elements, so the outline is added beside the ring.
- **Inset rings get an inset outline.** `focus-visible:ring-inset` maps to `outline-offset: -2px`, so the outline isn't clipped inside scrolling lists. Other controls inside a clipping container add `focus-visible:-outline-offset-2`.

## Considered options

- **Editing every Helm component and template to use the outline.** Rejected for now. It touches most vendored components and every page that writes its own ring, and each spartan upgrade would reintroduce the ring. Revisit if the class-matching rule starts missing new components.
- **Raising the ring to full opacity.** Rejected. A 3px solid ring on the border reads heavier than an offset 2px outline, and it touches the control, so it blends into a `--ring`-coloured primary button.

## Consequences

- A new Helm component whose focus ring sits on the focused element is covered automatically. One that draws focus on an ancestor or descendant needs a selector added to the rule.
- The `focus-visible:ring-*` classes in templates no longer decide how focus looks; they mark which elements get the outline.
