// Flat line SVG icon set (round 1055, UX batch item 5): 34 named icons,
// 64 SVG path elements, 24px-grid, ~2px stroke, single-colour
// currentColor icons. The SVG path data in this file is copied verbatim
// from Lucide (https://lucide.dev, ISC License) — not merely "in the
// Lucide style". Lucide is itself a fork of Feather Icons (MIT License).
// Full attributions: see NOTICE and THIRD-PARTY-NOTICES.md at the repo
// root. No new dependency; nothing is added to package.json.
// The old UI glyphs (emoji + text symbols such as ✦ 📎 🎙️ ⏹️ ➤ 📌 🔔
// 🧹 🗓 📅 🖼️ ▶️ ✦ × ✓ ↪ ↗ ★ ☆ ‹ › ＋) rendered differently on
// Android vs Apple and clashed with the flat dark UI, so every
// interface icon now comes from this module. Reaction emoji inside
// messages are message content, not interface icons, and are untouched.
// Every icon renders <svg data-icon="<name>" aria-hidden> so tests can
// pin a specific icon (e.g. svg[data-icon="check"]) without relying on
// the old glyph text.
import type { CSSProperties, JSX } from "react";

export type IconName =
  | "sparkles"
  | "paperclip"
  | "mic"
  | "square"
  | "send"
  | "check"
  | "x"
  | "bell"
  | "search"
  | "chevron-left"
  | "chevron-right"
  | "chevron-down"
  | "plus"
  | "pin"
  | "map-pin"
  | "star"
  | "reply"
  | "forward"
  | "arrow-up-right"
  | "pencil"
  | "trash"
  | "filter"
  | "calendar"
  | "link"
  | "play"
  | "image"
  | "message"
  | "ellipsis"
  | "logout"
  | "user"
  | "sun"
  | "globe"
  | "arrow-down"
  | "download";

const PATHS: Record<IconName, JSX.Element> = {
  sparkles: (
    <>
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
      <path d="M19 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z" />
    </>
  ),
  paperclip: (
    <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
  ),
  mic: (
    <>
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <path d="M12 19v3" />
    </>
  ),
  square: <rect x="7" y="7" width="10" height="10" rx="1" />,
  send: (
    <>
      <path d="m22 2-7 20-4-9-9-4Z" />
      <path d="M22 2 11 13" />
    </>
  ),
  check: <path d="M20 6 9 17l-5-5" />,
  x: (
    <>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </>
  ),
  bell: (
    <>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </>
  ),
  "chevron-left": <path d="m15 18-6-6 6-6" />,
  "chevron-right": <path d="m9 18 6-6-6-6" />,
  "chevron-down": <path d="m6 9 6 6 6-6" />,
  plus: (
    <>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </>
  ),
  pin: (
    <>
      <path d="M9 4h6l-1 7 3 3v2H7v-2l3-3-1-7z" />
      <path d="M12 16v5" />
    </>
  ),
  "map-pin": (
    <>
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </>
  ),
  star: (
    <path d="M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3 1.1-6.5L2.6 9.3l6.5-.9L12 2.5z" />
  ),
  reply: (
    <>
      <path d="M20 18v-2a4 4 0 0 0-4-4H8" />
      <path d="M9 17l-5-5 5-5" />
    </>
  ),
  forward: (
    <>
      <path d="M4 18v-2a4 4 0 0 1 4-4h12" />
      <path d="m15 13 5-5-5-5" />
    </>
  ),
  "arrow-up-right": (
    <>
      <path d="M7 7h10v10" />
      <path d="M7 17 17 7" />
    </>
  ),
  pencil: (
    <>
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </>
  ),
  trash: (
    <>
      <path d="M3 6h18" />
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </>
  ),
  filter: <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />,
  calendar: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4" />
      <path d="M8 2v4" />
      <path d="M3 10h18" />
    </>
  ),
  link: (
    <>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </>
  ),
  play: <path d="m6 3 14 9-14 9V3z" />,
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </>
  ),
  message: <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />,
  ellipsis: (
    <>
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  logout: (
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </>
  ),
  user: (
    <>
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
      <path d="M2 12h20" />
    </>
  ),
  "arrow-down": (
    <>
      <path d="M12 5v14" />
      <path d="m19 12-7 7-7-7" />
    </>
  ),
  download: (
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
      <path d="M12 15V3" />
    </>
  ),
};

export function Icon({
  name,
  size = 20,
  className,
  style,
  filled = false,
}: {
  name: IconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
  filled?: boolean;
}) {
  return (
    <svg
      data-icon={name}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke={filled ? "none" : "currentColor"}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      // Tailwind preflight sets svg { display: block }, which breaks an
      // icon out of its text line (round 1055: the header agent strip
      // wrapped icon-above-text and the room header grew 134px -> 144px
      // at 320px, failing round 780). Inline icons must stay inline.
      style={{ display: "inline-block", verticalAlign: "middle", ...style }}
    >
      {PATHS[name]}
    </svg>
  );
}
