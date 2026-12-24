# Heartbeat UI language

Direction A, "Calm home", approved by the owner on 20 December 2026. Every page
follows this spec and the [polish checklist](polish-checklist.md).

![Calm home reference at 1440x900 with fictional people](reference/a-calm-home.png)

The [reference mock](reference/a-calm-home.html) (with [shared.js](reference/shared.js))
uses invented names only. Where the mock and this spec differ, this spec wins; see
[differences from the reference](#differences-from-the-reference).

## Principles

- **Obvious navigation.** Every page is one click from a labelled sidebar. The
  current page is always highlighted.
- **Home first.** Home is the default landing page and answers "what should I do
  now?". The default page may change later.
- **One way to see a person.** Selecting a person or group anywhere opens the same
  side panel.
- **Calm and warm.** Few colours, generous space, no badges unless they need action.
- **Polished, not just working.** Passing tests is not enough; see the checklist.

## Page map and navigation

The sidebar lists pages in this order, each with an icon and label:

| Page | Count | Purpose |
|---|---|---|
| Home | none | Reach out, tagging progress, Recently in touch, items needing a look |
| Reach out | none | Suggestions and exclusions |
| Connections | none | The connections map |
| People | everyone shown | Searchable directory |
| Tag | people still untagged | Quick tag |
| Review links | possible same-person links | Link review |
| **Data** group: Activity | none | Activity over time |
| **Data** group: Sources | warm dot when a source needs attention | Source freshness and import guide |

- Counts are pill badges on the right in `text-2` on `#efe8dc`. Hide a count when it is zero; never show
  an unknown count as zero.
- The current page uses the accent fill with white text and `aria-current="page"`.
- The bottom of the sidebar shows Sheet sync status, such as "Sheet synced · just now".
  When Tag has an inline Sheet connection control, don't repeat that connection
  status in the sidebar. Keep any separate pending-save warnings available.
- The page title repeats the page name, except Home, which greets the owner.

## Brand

![Approved Heartbeat wordmark](../assets/heartbeat-wordmark.png)

Use only the approved [wordmark](../assets/heartbeat-wordmark.png) and
[icon](../assets/heartbeat-icon.png) for the Heartbeat brand. Do not redraw,
recolor, or substitute them with text or a generic heart. Offline workspace
pages embed compact WebP copies of those same assets:
[wordmark](../assets/heartbeat-wordmark-embedded.webp) (324x60) and
[icon](../assets/heartbeat-icon-embedded.webp) (274x252). Keep the original
PNGs as the source artwork and keep their proportions. Show the wordmark up to
162 px wide in the sidebar and the icon in the collapsed top bar and as the
favicon on every workspace page.

## Layout grid

- Three columns at 1440 px: sidebar 228 px, main flexible, side panel 360 px.
- Main padding 24 px top and bottom, 28 px left and right; sections 24 px apart.
- Card grids use equal columns with 14 px gaps: three for Reach out, two for panels
  and tiles.
- The side panel is always present on wide screens. With nothing selected it shows
  a short empty state.
- Pages do not scroll horizontally. Main scrolls vertically; sidebar and panel stay fixed.
- Do not reserve a blank scrollbar gutter at the outside edge of the workspace.

## Narrow screens

Below 900 px wide:

- The sidebar collapses to a top bar with the approved icon, the current page
  name and a menu button that opens the full navigation, or to a bottom tab bar
  with Home, Connections, People, Tag and More. Counts and the Sources dot stay
  visible.
- Card grids become one column, with 16 px page padding.
- The side panel becomes a sheet that slides up from the bottom, with a drag handle,
  a close button and focus moved into it.
- Touch targets are at least 44 by 44 px.

## Design tokens

| Token | Value | Use |
|---|---|---|
| `bg` | `#f7f3ec` | Page background |
| `surface` | `#fffdf9` | Cards, panels, side panel |
| `sunken` | `#f4efe6` | Inset areas such as suggestions and notes |
| `line` | `#e9e1d3` | Borders; `line-soft` `#f1ebe1` for list dividers |
| `text` | `#1f2a29` | Body text; `text-2` `#3b4644` for secondary labels |
| `muted` | `#676c66` | Metadata, hints and section labels |
| `accent` | `#2f5d50` | Primary actions, current page; hover `#284f44` |
| `accent-soft` | `#e4eee8` | Secondary buttons; border `#cfe0d6` |
| `warm` | `#e0953a` | Attention; foregrounds: `warm-text`, `warm-icon` |

- **Type:** Segoe UI Variable, then Segoe UI, then the system UI font. Sizes: page
  title 24, panel title 20, section 16, body 14, metadata 12.5, section label
  11 uppercase. Weights: 400 body and metadata, 600 labels, buttons, chips and
  names, 700 titles, headings and initials.
- **Spacing:** multiples of 2 from 4 to 28; prefer 6, 12, 14, 16 and 24.
- **Radii:** 16 for cards, panels and tiles; 12 for inputs and notes; 10 for
  buttons and nav items; full for chips, counts and avatars.
- **Shadows:** cards use `0 1px 2px` and `0 2px 8px` at 4-5% warm brown. The side
  panel adds a soft left shadow. Nothing else casts a shadow.

## Components

Use the `ui-` classes from `src/contacts/preview/workspace-style.ts` on native
controls. Use `ui-input` for text, search and multiline fields, `ui-select`
for selects, `ui-check` for native checkboxes and radio buttons, `ui-file` for
file pickers, and `ui-disclosure` for text summaries. Use `ui-icon-button` on
icon-only summaries and `ui-link` on text links.

Tag choices use `ui-chip`, tag queues use `ui-toggle`, and clickable person
rows use `ui-row`; their page-specific classes are layout or script hooks.
Use `ui-chip-plain` when a pill already has an icon and `ui-quiet` for
low-emphasis buttons or disclosures. The shared palette follows the device's
color scheme. Graphiti owns the chart's camera-relative marks and member
pickers; Heartbeat's toolbar and filters still use the shared controls.

- **Button:** 36 px high, radius 10, icon then label, never wrapped or truncated.
  Primary is accent fill; secondary is accent-soft. One primary per section.
- **Icon button:** 34 px square, radius 10, 17 px icon, tooltip and accessible
  name. Use for contact methods, snooze, more, close, edit, zoom and fit.
  "Ghost" icon buttons drop the border for less important actions.
- **Chip:** 28 px pill with a colour dot. Inherited tags are dashed and muted.
  Selected tag choices are filled and checkmarked. Long labels wrap. "Edit tags" uses an accent-soft edit icon.
- **Card:** surface, line border, radius 16, 16 px padding, card shadow. Card
  actions sit at the bottom.
- **Panel:** a card with an icon title and an optional link on the right.
- **Tile:** single-row card with a 38 px tinted icon, a bold line, a muted line
  and a chevron. The whole tile is the link.
- **List row:** 48 px high, avatar, name with source below, date right-aligned.
- **Side panel:** avatar, name and "Last talked" line; contact icons left, Snooze
  and More right; a full-width "Mark reached out" button; then Tags, Where you
  talk and Chats sections; a note at the bottom.
- **Avatar:** circle with a photo or two white initials on a stable colour from the
  name. Initials are 38% of the size and never clipped. Colours: `#a76652`,
  `#607d64`, `#5a7997`, `#8b6b96`, `#937135`, `#4c7f81`, `#b05d72`, `#807563`,
  `#6074ae`, `#717c3f`.
- **Group avatar:** use the group initials when a map mark is too small for
  readable member tiles. Keep the mosaic at larger scales and in the group
  details, and prefer the group photo when available.
- **Couple avatar:** two avatars overlapping by at most a quarter of their size,
  with a surface-coloured ring. Both sets of initials stay fully readable.
- **Empty state:** a muted icon, one sentence saying what will appear and one
  action if there is one.
- **Loading state:** skeleton shapes matching the final layout; no layout shift.
- **Error state:** plain sentence saying what failed and a retry action.

## Icons

Use only the [reference icon set](reference/shared.js) for interface icons: 24 px
grid, 1.8 stroke, round caps and joins, no fill. Show icons at 16-18 px and
mark them `aria-hidden` when a label is present. Add a new icon by drawing it in
the same style, never by mixing in another set.

## Motion

- Hover and pressed changes take 120 ms; panels and sheets 200 ms ease-out.
- Respect `prefers-reduced-motion`: remove slides and fades.
- Never move the chart camera on hover or edits.

## Accessibility

- Text and icons meet WCAG AA contrast (4.5:1 text, 3:1 large text and icons).
- Every interactive element has a visible focus ring (2 px accent, 2 px offset),
  hover and pressed states, and an accessible name.
- All features work by keyboard; Ctrl K focuses search; Escape closes the panel.
- Colour is never the only signal; pair dots with text or tooltips.

## Differences from the reference

These changes keep the reference look while meeting contrast and polish rules:

- `muted` is `#676c66` instead of `#6d726c`, and section labels use it instead of
  `#9a9b94`; the originals fall below 4.5:1 on the page and inset backgrounds.
- Avatar colours are darker versions of the reference colours so white initials
  reach 4.5:1.
- Counts use `text-2` instead of muted grey.
- Couple avatars overlap less so the back initials stay readable.
- The reference uses in-between font weights such as 570, 650 and 720; use the
  three weights above.

## Copy

- Plain, short and friendly: "It has been a while", "Mark reached out".
- Sentence case for labels and headings.
- Show at most one "Last updated" date and no internal notes or jargon.
- Display saved activity days in readable form (for example, "Nov 24, 2026");
  keep ISO values in machine-readable date attributes and data only.
- Prefer counts and times people understand: "120 to go · about 15 minutes".
