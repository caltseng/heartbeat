# UI polish checklist

Run this on every UI change against the [UI language](ui-language.md) and the
[reference](reference/a-calm-home.png). Check each item on synthetic screenshots
at 1440x900 and 1920x1080 and record the pass in the pull request.

## Layout

- [ ] Edges align to the grid: sidebar, main and side panel columns, card edges and
  section headings line up.
- [ ] Spacing uses the token scale and is consistent between equivalent elements.
- [ ] Radii match the tokens: 16 cards, 12 inputs, 10 buttons, full pills.
- [ ] Nothing overlaps, overflows or scrolls horizontally.

## Text

- [ ] No text truncates or wraps inside buttons, chips, counts or nav items.
- [ ] Names and metadata that must truncate show an ellipsis and a full tooltip.
- [ ] Copy is plain, in sentence case, with at most one "Last updated" date.
- [ ] No internal jargon, debug notes or placeholder text.

## Avatars and icons

- [ ] No clipped avatars, photos or initials, including couple avatars.
- [ ] Only the reference interface icon set, at consistent size and stroke.
- [ ] The approved wordmark fits the sidebar; the approved icon is the favicon.
- [ ] Common actions are icon-first buttons with a tooltip and an accessible name.

## States

- [ ] Hover, focus and pressed states exist and are visible on every control.
- [ ] Current page is highlighted in navigation.
- [ ] Empty, loading and error states exist and follow the spec.

## Accessibility

- [ ] Text and icon contrast meets WCAG AA.
- [ ] Everything works by keyboard with a visible focus order.

## Desktop widths

- [ ] At 1440x900 and 1920x1080 the sidebar, main and side panel fit together;
  nothing is cut off.
- [ ] At 1920x1080 main uses the extra width without stretched or stranded content.

## Parity

- [ ] Side by side with the reference, the page matches its palette, type, spacing,
  component shapes and navigation.
- [ ] Any deliberate difference is listed in the pull request with a reason.

## Review

- [ ] An independent reviewer opened both screenshots and compared them with the
  reference.
- [ ] Every issue found was fixed, new screenshots were taken and the review was
  repeated until no polish issue remained.
