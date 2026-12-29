"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { formatMoment } from "../../../format-time";

// Public view for a shared message link (round 10 round 13): opening a
// share URL used to return raw API JSON because no frontend route
// existed. The copied link now points at this page (the web origin),
// which fetches the anonymous endpoint and renders the message.
// Attachments are not shared (by design: the API omits them).
const API = process.env.NEXT_PUBLIC_API_URL || (
  typeof window !== "undefined"
    ? `${window.location.protocol}//${window.location.hostname}:8000`
    : "http://127.0.0.1:8000"
);
// Same naive-timestamp guard as page.tsx: a datetime without an offset
// is UTC from the server, not browser-local time.
function parseServerTime(s: string): number {
  if (!s) return 0;
  if (/([+-]\d{2}:?\d{2}|Z)$/.test(s)) return new Date(s).getTime();
  return new Date(`${s}Z`).getTime();
}

export default function SharedMessagePage() {
  const pathname = usePathname();
  const token = pathname?.split("/").pop() || "";
  const [state, setState] = useState<{ status: "loading" | "error" | "ok"; data?: any }>({ status: "loading" });
  useEffect(() => {
    if (!token) return;
    fetch(`${API}/shared/messages/${token}`)
      .then(async (r) => {
        if (!r.ok) throw new Error("gone");
        setState({ status: "ok", data: await r.json() });
      })
      .catch(() => setState({ status: "error" }));
  }, [token]);
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col items-center justify-center gap-4 p-6 text-[#1d2822]">
      <h1 className="text-xl font-semibold">Hearthroom</h1>
      {state.status === "loading" && <p className="text-sm text-[#5a6b60]">Loading…</p>}
      {state.status === "error" && (
        <p className="rounded-2xl border border-[#e2e8e4] bg-white p-5 text-center text-sm">
          This share link has expired or is unavailable. / 此分享链接已过期或不可用。
        </p>
      )}
      {state.status === "ok" && (
        <article className="w-full rounded-2xl border border-[#e2e8e4] bg-white p-5 shadow-sm">
          <p className="text-xs text-[#5a6b60]">
            {state.data.sender_type === "agent" ? "From an AI helper · 来自 AI 助手" : "From a room member · 来自房间成员"}
            {" · "}
            {formatMoment(parseServerTime(state.data.created_at), undefined, "datetime")}
          </p>
          <p className="mt-3 whitespace-pre-wrap break-words">{state.data.content}</p>
          <p className="mt-3 text-xs text-[#5a6b60]">
            Link expires {formatMoment(parseServerTime(state.data.expires_at), undefined, "datetime")} · 链接将于此时间过期
          </p>
        </article>
      )}
    </main>
  );
}
