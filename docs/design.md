# Design

One page of settled choices so new screens look like the rest of
Hearthroom. This records the current system; it is not a token
refactor. When you touch a surface, bring what you touched in line
with this page and leave the rest alone.

## Palette

Light only, quiet shared-room feeling. Semantic tokens live in
`apps/web/app/globals.css` (`:root`); use the token, not a hex.

| Token | Value | Use |
| --- | --- | --- |
| `--bg` | `#fbfaf7` | page background |
| `--panel` | `#ffffff` | cards, panels, dialogs |
| `--panel-raised` | `#f4f6f1` | inset areas, hover fills |
| `--line` | `#e3e7df` | borders and dividers |
| `--text` | `#1d2822` | primary text |
| `--text-soft` | `#4f5d53` | secondary text |
| `--muted` | `#768279` | captions, timestamps, placeholders |
| `--accent` | `#5f8f68` | primary actions, links, focus |
| `--accent-strong` | `#739f79` | primary hover |
| `--accent-contrast` | `#102419` | text on accent |
| `--warm` | `#d77d59` | sparing warm highlight |
| `--danger` / `--danger-soft` | `#b13f3f` / `#fff1f0` | destructive text / its backdrop |
| `--warning` | `#8a6428` | caution text |

Legacy dark hex classes (`bg-[#171d29]`, `text-[#8d99ad]`,
`bg-[#8b7cf6]`, …) are remapped to these tokens by override rules
at the bottom of `globals.css`. Do not add new ones; write the
token (or a Tailwind arbitrary value referencing it) directly.

## Shape and shadow

- Cards and dialogs: `--radius-card` (1.25rem). Controls and
  fields: `--radius-control` (0.85rem). Small buttons and menu
  items: 0.65rem. Pills and avatars-in-circles: fully round.
- One soft shadow for raised surfaces:
  `--shadow-soft: 0 16px 45px rgba(56, 72, 60, 0.1)`. Menus use
  the smaller `0 8px 24px rgba(0, 0, 0, 0.25)`. Flat surfaces get
  a `--line` border instead of a shadow. No glows or gradients.

## Small text: three tiers

Body text is 1rem, dense body 0.875rem (`text-sm`). Below that,
exactly three tiers — the old 10px / 11px / 0.68rem / 0.7rem /
0.72rem / 0.75rem / `text-xs` spread collapses to:

| Tier | Size | Use |
| --- | --- | --- |
| caption | 0.6875rem (11px) | timestamps, badges, fine print |
| meta | 0.75rem (12px, `text-xs`) | secondary labels, panel meta, section headings (uppercase, tracked) |
| control | 0.8125rem (13px) | small buttons, menu items, chips |

Nothing renders below 11px. Migrate on touch: when editing a
surface, move its small text to the nearest tier.

## Primary button: one style

One primary action per view, styled one way: `--accent`
background, `--accent-contrast` text, weight 600, 0.65rem radius,
padding `0.5rem 0.8rem` at control size (`.small-primary` in
`globals.css` is the reference; larger placements scale padding,
not colors). Hover lifts to `--accent-strong`. Everything else is
a bordered secondary or a plain text link — never a second filled
button competing beside the primary, and never a new hex fill
(the old `bg-[#8b7cf6]` buttons survive only through the token
remap).

## Timestamps: three tiers, no seconds

All date/time display goes through `formatMoment` in
`apps/web/app/format-time.ts`:

- `time` — message, DM and agent-run clocks: `2:05 PM` / `14:05`.
- `datetime` — notifications, highlights, events, due dates,
  expiries with a clock, edit history, share links:
  `12/29/2026, 2:05 PM` / `2026/12/29 14:05`.
- `date` — expiry dates, old relative-time fallback:
  `12/29/2026` / `2026/12/29`.

Relative labels (`just now`, `5m ago`, `Yesterday`) stay for the
room list. No surface shows seconds; no surface formats its own
date string.

## Copy voice

- Say it the way a person in the room would. Short labels, plain
  verbs ("Add AI helper", "Mark all read"), no marketing filler,
  no explaining the interface to itself.
- One label per thing: if a field has a visible label, the
  placeholder does not repeat it.
- Empty states are one quiet line, not a section with a heading
  and nothing under it. Sections with nothing in them do not
  render.
- Counts read naturally: "1 person", no "0 helpers" when there
  are none.
- Necessary explanations (password safety, link expiry, privacy)
  stay, shortened — never deleted for tidiness.
- English and Chinese copy ship together; neither is an
  afterthought translation of the other.
- AI presence is labeled plainly (helper names, ✦ where it marks
  AI identity or an AI-triggering action); ✦ is not decoration.
