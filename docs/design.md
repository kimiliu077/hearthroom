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
| `--muted` | `#5f6f63` | captions, timestamps, placeholders (≥4.5 on bg/panel/raised) |
| `--accent` | `#4f7d58` | primary action fill |
| `--accent-strong` | `#40684a` | primary hover (darker, keeps white text ≥4.5) |
| `--accent-text` | `#466e4e` | accent-colored text and links on bg/panel/raised |
| `--accent-contrast` | `#ffffff` | text on accent |
| `--focus` | `#466e4e` | keyboard focus ring (solid 3px, ≥3:1 on bg/panel/raised/menu) |
| `--warm` | `#a84e2a` | sparing warm highlight, welcome kicker |
| `--ai` | `#6553c4` | AI ✦ identity mark |
| `--danger` / `--danger-soft` | `#b13f3f` / `#fff1f0` | destructive text, unread badge fill / its backdrop |
| `--danger-line` | `#efc7c3` | border on danger-soft surfaces |
| `--warning` | `#8a6428` | caution text |
| `--avatar` | `#2a6f68` | human avatar fill (white initial, 5.88) |

Surface tints (round 1304, design review S11 — these lived as bare
hex in `globals.css`, outside this page; values unchanged, now
tokens): `--tint-neutral` `#f0f2ed` (other people's bubble),
`--tint-own` `#e8f0e4` / `--tint-own-line` `#d6e5d5` (own bubble,
unread border), `--tint-ai` `#efeafd` / `--tint-ai-line` `#ddd3f7`
(AI bubble), `--tint-summary` `#f2f7ef` / `-line` `#d5e3d5`,
`--tint-warm` `#fff8ee` / `-line` `#eadbc8`, `--tint-digest`
`#eef8f5` / `-line` `#cee4dd` (insight cards), `--tint-run`
`#f1f7ef` / `-line` `#cddfcd` (agent run card and thinking pill),
`--tint-quiet` `#fafbf8` (quiet run), `--tint-unread` `#edf5ea`,
`--tint-hover` `#dde5d6` (menu item hover), `--tint-selected`
`#edf3e9` (selected room). A new tint joins this table first;
no bare tint hex in a rule.

Native controls wear the system too (round 1304, S10):
checkboxes and radios take `accent-color: var(--accent)` in
`globals.css` — Add helper's checked box was browser blue, the
one blue element in a sage system. The font stack is the system
stack (`ui-sans-serif, system-ui, sans-serif`); an Inter
declaration nothing loaded was removed rather than left as a
fiction — loading a webfont is a separate decision, recorded
here first if it ever happens.

Contrast (round 1299, design review S1): every text token above
clears WCAG AA 4.5:1 on the backgrounds it sits on — muted
5.11/5.33/4.90 (bg/panel/raised), accent-text 5.59/5.83/5.36,
white on accent 4.77 (hover accent-strong 6.37), warm 5.31/5.54,
AI mark 5.61 on bg and 4.98 on the AI bubble tint, danger 4.68 on
the message-menu fill and white on danger 5.75 for the unread
badge. Accent as a fill is not accent as text: links and other
accent-colored words use `--accent-text`, never `--accent` or a
lighter tint. The per-message ✓/⋯ markers stay fully opaque
(muted at opacity 1, 5.11 on bg) — quiet comes from the
transparent, unfilled glyph, not from fading it. Placeholders use
`--muted` at full opacity. The focus ring is the same lesson
(round 1301, design review S2): a solid 3px `--focus` outline at
5.59/5.83/5.36/4.74 (bg/panel/raised/menu), never a translucent
tint — the old `#8bb994` at 70% opacity composited to ~1.66–1.71,
under the 3:1 essential-UI floor.

Legacy dark hex classes (`bg-[#171d29]`, `text-[#8d99ad]`,
`bg-[#8b7cf6]`, …) are remapped to these tokens by override rules
at the bottom of `globals.css`. Do not add new ones; write the
token (or a Tailwind arbitrary value referencing it) directly.
The stock migrates on touch — when you edit a surface, its hex
becomes tokens in the same change — and the out-of-system count
only goes down: the round 1304 probe pins ceilings for legacy
hex in `page.tsx`, non-token hex in `globals.css` (zero),
radius/shadow scatter and bounce, and fails if any count rises
above its ceiling. Lower the ceiling when a round migrates
more; never raise one to make a change fit.

## Shape and shadow

- Cards and dialogs: `--radius-card` (1.25rem). Controls and
  fields: `--radius-control` (0.85rem). Small buttons and menu
  items: `--radius-small` (0.65rem). Message bubbles:
  `--radius-bubble` (0.95rem). Pills and avatars-in-circles:
  fully round. (Round 1304 closed the globals.css scatter —
  welcome 1.75/1.35, composer 1, auth brand 0.8, menu 0.6,
  action/item 0.4, room title 0.5 — into these tiers; Tailwind
  `rounded-lg/xl/…` stock in `page.tsx` migrates on touch under
  the same only-down ceiling.)
- One soft shadow for raised surfaces:
  `--shadow-soft: 0 16px 45px rgba(56, 72, 60, 0.1)`. Menus use
  the smaller `0 8px 24px rgba(0, 0, 0, 0.25)`. Flat surfaces get
  a `--line` border instead of a shadow — the agent-run card's
  third shadow (`0 8px 24px rgba(56,72,60,.07)`) was removed in
  round 1304, not tokenized. No glows or gradients.

System notes (round 1304, design review S13): a message with
`kind="system"` (the demo welcome) renders as a quiet inset
note — left-aligned, `--panel-raised` bubble, Hearthroom name,
no sent tick, no edit/delete — whoever the stored sender is.
It used to wear the reader's own right-aligned bubble, and its
copy packed four features into one message; the welcome now
asks for one thing (try @Planner, then @Critic) and the other
features introduce themselves where they live. The wide-screen
account panel clears its account bar by a real gap with Sign
out on one line (`shrink-0`, name truncates) — at 1280px it
overlapped the bar and wrapped Sign out to two lines (S14).

## Small text: three tiers

Body text is 1rem, dense body 0.875rem (`text-sm`); headings use
the 1.125/1.25/1.5/1.875/2.25rem (18/20/24/30/36px) scale. Below
dense body, exactly three tiers — closed in round 1300 (design
review S3): the old 10px / 0.68rem / 0.7rem / 0.72rem / 0.8rem /
0.85rem spread (10 / 10.88 / 11.2 / 11.52 / 12.8 / 13.6px) is gone,
and bare `<small>` is pinned to meta in `globals.css` instead of
compounding at 80% of its parent (it rendered 9.6px inside
`text-xs` and 12.8px in 16px parents):

| Tier | Size | Use |
| --- | --- | --- |
| caption | 0.6875rem (11px, `text-[11px]`) | timestamps incl. room preview time, unread/poll counts, status and decision pills, proactive/run status, message ⋯ glyph, fine print |
| meta | 0.75rem (12px, `text-xs`, `<small>`) | secondary labels, panel meta, member role, agent label, section headings (uppercase, tracked) |
| control | 0.8125rem (13px) | small buttons (`.small-primary`), menu items, interactive chips and Add helper, agent-run actions, AI ✦ mark |

Nothing renders below 11px: body text stays at 12px or larger,
functional text (labels, timestamps, badges, controls) at 11px or
larger. New small text picks one of the three tiers — no new
in-between size.

## Primary button: one style

One primary action per view, styled one way: `--accent`
background, `--accent-contrast` (white) text, weight 600, 0.65rem radius,
padding `0.5rem 0.8rem` at control size (`.small-primary` in
`globals.css` is the reference; larger placements scale padding,
not colors). Hover deepens to `--accent-strong`. Everything else is
a bordered secondary (`.small-secondary`, same metrics, accent
border, no fill — invite Copy link / Copy code since round 1302,
so Invite stays the dialog's one filled button) or a plain text
link — never a second filled button competing beside the primary,
and never a new hex fill (the old `bg-[#8b7cf6]` buttons survive
only through the token remap).

Link-style controls keep the same padding floor (round 1302,
design review S5): `.link-action` in `globals.css` gives footer
links, Revoke, Remove/Transfer/Message, Use a code instead,
Advanced settings, Show password, menu items and the dialog ×
at least `0.5rem × 0.8rem` padding and a 32px minimum height
(`.compact-select` does the same for the member-role and
voice-speed selects) without a fill, so they still read as
links. They measured 16–24px tall with padding 0 before; Use a
code instead also sat flush against Invite and now takes its
own line with a real gap. Inline links inside a sentence (the
register Terms/Privacy words) stay unpadded on purpose.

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

## Self-check checklist

Adapted 2026-12-30 from Impeccable (pbakaus/impeccable) after
verification and screening against this system — the items below
are the ones that apply here. Impeccable itself is not installed:
no package, no hook, no live mode, no `npx` run. This page stays
the source of truth.

Two standing principles behind the list: discoverability beats
tidiness (Invite and Add helper stay easy to find, never buried
for a cleaner screen), and explanations lose duplicates but keep
first-run guidance (say it once where a newcomer needs it, then
stop repeating it).

Run through these when touching a surface:

1. Contrast meets WCAG AA: at least 4.5:1 for normal text, 3:1
   for large text and essential UI boundaries, checked against
   the actual background the text sits on.
2. No gray text on a colored background: on `--accent`, `--warm`,
   `--danger`, or any filled surface, text uses that surface's
   contrast color, never `--muted` or `--text-soft`.
3. Body text renders at 12px or larger; functional text (labels,
   timestamps, badges, controls) at 11px or larger. Nothing
   below 11px, per the three small-text tiers above.
4. Line height is at least 1.3 for reading text, and prose line
   length stays readable: a paragraph that stretches the full
   width of a wide panel gets a max-width instead of running on.
5. Padding has a floor: controls keep at least the primary
   button's `0.5rem × 0.8rem` inset and a 32px minimum height
   (`.link-action` / `.compact-select` for link-style controls
   and compact selects, round 1302), cards and dialogs keep a
   clear inset on every side. If text touches or crowds an edge
   at 390px, it fails.
6. Check for text overflow and occlusion, and for cards flush
   against a scroll edge: long names, unbroken words, and
   Chinese/English mixes must wrap or truncate cleanly, nothing
   may cover text, and a card cut by the scroll boundary must
   read as scrollable, not broken. The chat scroller carries
   `scroll-padding-top` and message rows `scroll-margin-top`
   (1rem, round 1303) so a jumped-to message head never sits
   flush against the top edge.
7. Headings do not skip levels: heading order follows the
   document outline (no jumping from a page title straight to a
   deep subheading for its size — size comes from the tiers).
   Every screen has one `h1` (auth brand, Rooms on the list, the
   room name in a room), dialogs and floating panels title with
   `h2`, and sections inside them (Highlights Pinned/Saved) sit
   one level below (round 1303). The Room info tab strip wraps
   to two rows rather than scrolling, so no tab hides past the
   edge; the overlay drawer closes on Escape; a DM is titled
   with the person's name alone (the full "Private chat with X"
   is the dialog's aria-label) and existing private chats list
   in the sidebar under Private chats.
8. `focus-visible` is visible on every interactive element —
   links and the mobile search input included: keyboard focus
   shows the solid 3px `--focus` ring (≥3:1 against the surface
   around it), never removed without a replacement. Beware
   `outline: none` in a later rule at equal specificity: it
   silently beats the global ring (the mobile search box lost
   its focus indication exactly that way).
9. Broken images and content stuck invisible are quality-floor
   failures: an image that fails to load shows its alt/fallback
   rather than a broken frame, and reveal-on-scroll or
   entrance-hidden content must end up visible even if the
   animation or observer never fires.
10. Motion stays quiet: no bounce or elastic easing, no
    transitioning layout properties (`width`, `height`, `top`,
    `left`, margins, padding — animate `transform`/`opacity`
    instead), and a pulsing dot means genuinely live data only,
    never decoration. The thinking dots are the worked example
    (round 1304): `.typing-dot` pulses opacity while a helper
    generates — genuinely live — after `animate-bounce` was
    removed; no exception was carved out for bounce.
11. No values from outside this system: colors, fonts, font
    sizes, and radii come from this page and the tokens in
    `globals.css` — tints, bubble radius and the avatar fill
    included since round 1304, native checkboxes via
    `accent-color`. If a surface truly needs a new value, add it
    to this page first, then use it. Legacy stock migrates on
    touch and the probe's out-of-system ceilings only go down.
12. The cream-palette rule does not apply to Hearthroom: the
    warm off-white `--bg` (`#fbfaf7`) is a deliberate choice
    that fits the shared-room feeling and was confirmed in
    audit. Do not "fix" it toward a cooler or grayer background
    on Impeccable's authority.
