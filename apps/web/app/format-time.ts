// One timestamp formatter for every surface (design batch 1).
// Three tiers, never seconds:
//   "time"     message / DM / agent-run clocks — "2:05 PM", "14:05"
//   "datetime" notifications, highlights, events, due dates,
//              expiries with a clock, edit history, share links
//              — "12/29/2026, 2:05 PM", "2026/12/29 14:05"
//   "date"     expiry dates and old relative-time fallbacks
//              — "12/29/2026", "2026/12/29"
// `language` is the UI language; pages without one (admin, public
// share view) pass undefined and get the browser locale in the
// same shapes. Callers convert server strings to epoch ms first
// (parseServerTime in page.tsx) so naive-UTC handling stays put.
export type MomentTier = "time" | "datetime" | "date";

export function formatMoment(ms: number, language: "en" | "zh" | undefined, tier: MomentTier): string {
  const loc = language === "zh" ? "zh-CN" : language === "en" ? "en-US" : undefined;
  const dt = new Date(ms);
  if (tier === "time") return dt.toLocaleTimeString(loc, { hour: "numeric", minute: "2-digit" });
  if (tier === "date") return dt.toLocaleDateString(loc);
  return dt.toLocaleString(loc, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
}
