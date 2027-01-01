"use client";
import { createContext, FormEvent, Fragment, useContext, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { Icon } from "./icons";
import { formatMoment } from "./format-time";
// Keep the development cookie host aligned with the host used in the browser.
// `localhost` and `127.0.0.1` are different cookie hosts, so mixing them makes
// login appear successful while authenticated actions fail with 401.
const API = process.env.NEXT_PUBLIC_API_URL || (
  typeof window !== "undefined"
    ? `${window.location.protocol}//${window.location.hostname}:8000`
    : "http://127.0.0.1:8000"
);
type Obj = Record<string, any>;
type Panel = "people" | "memory" | "decisions" | "actions" | "polls" | "events";
type Language = "en" | "zh";
const LanguageContext = createContext<{ language: Language; setLanguage: (language: Language) => void; t: (key: string) => string }>({ language: "en", setLanguage: () => {}, t: (key) => key });
const copy: Record<string, string> = {
  "app.name": "Hearthroom", "app.tagline": "A shared space for friends, family, and helpful AI.", "app.tagline.zh": "朋友、家人和 AI 助手共享的温暖空间。",
  "auth.name": "Display name", "auth.name.zh": "昵称", "auth.email": "Email", "auth.email.zh": "邮箱", "auth.password": "Password (7+ characters)", "auth.password.zh": "密码（至少 7 个字符）", "auth.password.help": "Use a unique password. Hearthroom will never ask for your Google password.", "auth.password.help.zh": "请使用独立密码。Hearthroom 永远不会索要你的 Google 密码。", "auth.invite": "Invitation code", "auth.invite.zh": "邀请码", "auth.invite.help": "Paste the private code you received, or open its invitation link.", "auth.invite.help.zh": "粘贴收到的专属邀请码，或直接打开邀请链接自动填写。", "auth.invite.loaded": "Invitation loaded", "auth.invite.loaded.zh": "已载入邀请码", "auth.create": "Create account", "auth.create.zh": "创建账号", "auth.signin": "Sign in", "auth.signin.zh": "登录", "auth.switch.signin": "Already registered? Sign in", "auth.switch.signin.zh": "已有账号？登录", "auth.switch.create": "Need an account? Register", "auth.switch.create.zh": "还没有账号？注册",
  "room.new": "New room", "room.new.zh": "新建房间", "room.title": "Rooms", "room.title.zh": "房间", "room.invite": "Invite people", "room.invite.zh": "邀请家人朋友", "room.info": "Room info", "room.info.zh": "房间信息", "room.notify": "Turn on notifications", "room.notify.zh": "开启通知", "room.people": "people", "room.people.zh": "人", "room.helpers": "helpers", "room.helpers.zh": "助手",
  "room.start": "Start the conversation", "room.start.zh": "开始聊天", "room.empty": "Share an idea, ask for help, or mention an AI helper with @.", "room.empty.zh": "分享想法、寻求帮助，或使用 @ 邀请 AI 助手。", "message.search": "Search messages", "message.search.zh": "搜索消息", "message.placeholder": "Share a thought", "message.placeholder.zh": "分享一个想法", "message.send": "Send", "message.send.zh": "发送", "message.save": "Save", "message.save.zh": "保存", "message.reply": "Reply", "message.reply.zh": "回复", "message.edit": "Edit", "message.edit.zh": "编辑", "message.delete": "Delete", "message.delete.zh": "删除", "message.attach": "Attach a photo or file", "message.attach.zh": "添加照片或文件",
  "panel.people": "People", "panel.people.zh": "成员", "panel.memory": "Remember", "panel.memory.zh": "记忆", "panel.plans": "Plans", "panel.plans.zh": "计划", "panel.next": "Next", "panel.next.zh": "下一步", "panel.vote": "Vote", "panel.vote.zh": "投票", "panel.events": "Events", "panel.events.zh": "活动", "private.title": "Private chat with", "private.title.zh": "与以下成员私聊：", "private.placeholder": "Write a private message", "private.placeholder.zh": "写一条私聊消息", "private.start": "Start a private conversation.", "private.start.zh": "开始一段私聊。",
  "language.en": "English", "language.zh": "中文", "language.switch": "中文", "language.switch.zh": "English", "welcome.title": "Make plans together", "welcome.title.zh": "一起做计划", "welcome.body": "Create a room for people you care about, or try a ready-made room with helpful AI, shared memories, a plan, and a next step.", "welcome.body.zh": "为在乎的人创建房间，或体验一个包含 AI、共享记忆、计划和下一步的示例房间。", "welcome.demo": "Try a shared plan", "welcome.demo.zh": "试试共享计划", "welcome.create": "Create empty room", "welcome.create.zh": "创建空房间", "message.translate": "Translate", "message.translate.zh": "翻译", "message.translating": "Translating…", "message.translating.zh": "翻译中…", "message.voice": "Play voice note", "message.voice.zh": "播放语音", "message.voiceSpeed": "Playback speed", "message.voiceSpeed.zh": "播放速度", "notify.blocked": "Notifications are blocked. Enable them in browser settings.", "notify.blocked.zh": "通知已被浏览器阻止，请在浏览器设置中开启。", "account.export": "Download my data", "account.export.zh": "下载我的数据", "account.delete": "Delete account", "account.delete.zh": "删除账号"
};
const suggestionTitlesZh: Record<string, string> = {
  "Summarize this room": "总结这个房间",
  "Ask for next steps": "问下一步建议",
  "Find the open question": "找出未决问题",
  "Help answer the latest question": "回答最新问题",
};
const displaySuggestionTitle = (title: string, language: Language) =>
  language === "zh" ? suggestionTitlesZh[title] || title : title;
const suggestionPromptsZh: Record<string, string> = {
  summary: "请简要总结一下这个房间里的决定和下一步。",
  plan: "把最近的讨论变成三条切实可行的下一步。",
  question: "我们还有什么重要问题没回答？",
  answer: "请用两个简单的选项帮家人回答最新问题。",
};
const displaySuggestionPrompt = (s: Obj, language: Language) =>
  language === "zh" ? suggestionPromptsZh[s.id] || s.prompt : s.prompt;
const displayRoleDescription = (role: string, language: Language) =>
  language === "zh" && role === "Collaborator" ? "协作者" : role;
function useI18n() { return useContext(LanguageContext); }
// The API stores instants in UTC, but sqlite drops the timezone on read,
// so the server can return a datetime with no offset ("2026-11-08T08:10:24")
// that `new Date` would read as LOCAL time — 8h late in a US browser, which
// is why event reminders never fired (the timer's fireAt landed hours in the
// future). A missing offset is a UTC instant; one already present is kept.
function parseServerTime(s: string): number {
  return new Date(/([+-]\d{2}:?\d{2}|Z)$/.test(s) ? s : `${s}Z`).getTime();
}
// Own-message alignment (design batch 2): own messages sit on the
// right with no avatar or name; other humans and AI helpers stay on
// the left. This one switch is the revert point — set it to false
// and own messages return to the left-aligned grouped layout (the
// AI name/✦/tint distinction below stays either way).
const OWN_MESSAGES_ALIGN_RIGHT = true;
// Message grouping (design batch 2): a burst from one sender reads
// as one group, so only the first message carries the avatar, name
// and time head. Same sender (human or agent alike) within five
// minutes on the same local calendar day groups; a sender change,
// a longer gap, or a new day starts a fresh head.
function sameMessageGroup(prev: Obj | undefined, m: Obj): boolean {
  // A system note (the demo welcome) is stored with the reader as
  // sender; it must not group with the reader's first real message
  // and swallow its head (round 1304).
  if (!prev || prev.kind === "system" || m.kind === "system") return false;
  if (prev.sender_id !== m.sender_id || prev.sender_type !== m.sender_type) return false;
  const a = parseServerTime(prev.created_at);
  const b = parseServerTime(m.created_at);
  if (!(b >= a) || b - a > 5 * 60_000) return false;
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}
// Relative "x minutes ago" label for the room-list preview (round
// 1053, UX batch item 3). Computed from Date.now() at render; the
// list re-renders on the 10s loadGroups poll, so the label refreshes
// at least that often — no extra timer.
function relativeTime(iso: string, language: Language): string {
  const diff = Math.max(0, Date.now() - parseServerTime(iso));
  const min = Math.floor(diff / 60000);
  if (min < 1) return language === "zh" ? "刚刚" : "just now";
  if (min < 60) return language === "zh" ? `${min}分钟前` : `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return language === "zh" ? `${h}小时前` : `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return language === "zh" ? "昨天" : "Yesterday";
  if (d < 7) return language === "zh" ? `${d}天前` : `${d}d ago`;
  return formatMoment(parseServerTime(iso), language, "date");
}
async function call(path: string, token: string, init: RequestInit = {}) {
  const r = await fetch(API + path, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(token && token !== "cookie" ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!r.ok) {
    let d: any = {};
    try {
      d = await r.json();
    } catch {}
    const detail = d.detail;
    const message = typeof detail === "string" ? detail
      : Array.isArray(detail) ? detail.map((x: any) => (x && x.msg ? `${(x.loc || []).join(".")}: ${x.msg}` : JSON.stringify(x))).join("; ")
      : detail ? JSON.stringify(detail)
      : `Request failed (${r.status})`;
    const err: any = new Error(message);
    // Callers that retry (e.g. send on a transient 5xx) need the status;
    // the message alone does not carry it.
    err.status = r.status;
    throw err;
  }
  return r.status === 204 ? null : r.json();
}
// Shown when the realtime socket drops; cleared when a socket reconnects
// or a refresh succeeds, by exact match so other error text is untouched.
// Both languages: the stored text is whichever language was active when
// the socket dropped (round 9 round 8 — before this the banner was
// English-only in zh mode, unlike the offline-saved confirmation below).
const WS_INTERRUPTED_EN = "Realtime connection interrupted. Messages still work; reconnecting shortly.";
const WS_INTERRUPTED_ZH = "实时连接已中断。消息仍可发送，正在重新连接。";
// The offline-queue confirmation, in both languages (the stored text is
// whichever language was active when the message was queued).
const OFFLINE_SAVED_EN = "Saved on this device and will send when you are back online.";
const OFFLINE_SAVED_ZH = "已保存到本机，网络恢复后自动发送。";
// Banner priority (round 9 round 7): WS_INTERRUPTED and the offline-saved
// confirmation say something more specific than a poll's generic
// "Failed to fetch". During an outage the 2s poll kept overwriting them,
// so the banner flapped between three texts and the saved confirmation
// was only visible for ~1.5s. Poll failures and WS events must not
// clobber a priority banner; a successful refresh clears it instead.
const isPriorityBanner = (cur: string) => cur === WS_INTERRUPTED_EN || cur === WS_INTERRUPTED_ZH || cur === OFFLINE_SAVED_EN || cur === OFFLINE_SAVED_ZH;
function isQuietTime(preferences: Obj) {
  const quiet = preferences?.quiet_hours;
  if (!quiet?.start || !quiet?.end) return false;
  const minutes = (value: string) => {
    const [hours, mins] = value.split(":").map(Number);
    return hours * 60 + mins;
  };
  const now = new Date();
  const current = now.getHours() * 60 + now.getMinutes();
  const start = minutes(quiet.start), end = minutes(quiet.end);
  return start < end ? current >= start && current < end : current >= start || current < end;
}

// Rename-room drafts park per (me, room) outside the dialog:
// opening the dialog used to reset the field to the current
// room name, silently dropping a typed-but-unsaved rename
// when the dialog was closed and reopened (round 1263). The
// base name is kept so a draft typed against an older room
// name never resurfaces after the room was renamed elsewhere.
const renameRoomDrafts = new Map<string, { base: string; draft: string }>();
// Display-name drafts park per account the same way:
// opening the inline edit used to reset the field to the
// current display name, silently dropping a typed-but-
// unsaved rename when the edit was closed and reopened
// (round 1264). The base name is kept so a draft typed
// against an older display name never resurfaces after
// the name was changed elsewhere.
const displayNameDrafts = new Map<string, { base: string; draft: string }>();

export default function Home() {
  const [token, setToken] = useState("");
  const [language, setLanguageState] = useState<Language>("en");
  const [me, setMe] = useState<Obj | null>(null);
  const [groups, setGroups] = useState<Obj[]>([]);
  const [gid, setGid] = useState("");
  const [messages, setMessages] = useState<Obj[]>([]);
  // Which room the installed message list belongs to: a
  // restored reply target must not be judged against the
  // previous room's list (or the empty list) before this
  // room's refresh lands (round 1266).
  const messagesGidRef = useRef("");
  const [readReceipts, setReadReceipts] = useState<Record<string, boolean>>({});
  const [ctx, setCtx] = useState<Obj>({
    members: [],
    agents: [],
    memories: [],
    decisions: [],
    actions: [],
    polls: [],
  });
  const [text, setText] = useState("");
  const [summary, setSummary] = useState("");
  const [quietSummary, setQuietSummary] = useState("");
  // Generating flags are per room, like the parked cards: a
  // single Home-level boolean cleared on every switch lost the
  // generating state (and the duplicate-request guard) when the
  // user left a room mid-generation and came back.
  const [summaryLoadingRooms, setSummaryLoadingRooms] = useState<Record<string, boolean>>({});
  const [quietSummaryLoadingRooms, setQuietSummaryLoadingRooms] = useState<Record<string, boolean>>({});
  const summaryLoading = !!summaryLoadingRooms[gid];
  const quietSummaryLoading = !!quietSummaryLoadingRooms[gid];
  const [notifications, setNotifications] = useState<Obj>({ items: [], unread_count: 0 });
  const [showNotifications, setShowNotifications] = useState(false);
  const [showRoomMenu, setShowRoomMenu] = useState(false);
  const roomMenuRef = useRef<HTMLDivElement | null>(null);
  const roomMenuToggleRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!showRoomMenu) return;
    // The room menu sits above the pinned tray: one Escape
    // dismisses only the menu, mirroring the Back handler —
    // capture + stopPropagation keeps the keypress from also
    // reaching the tray underneath (round 1119).
    const onKey = (e: KeyboardEvent) => { if (e.key !== "Escape") return; e.stopPropagation(); setShowRoomMenu(false); };
    // Click-away close without a covering overlay: an overlay would sit
    // above the header toggle itself and break re-clicking it to close
    // (and would swallow one click from every other header button).
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (roomMenuRef.current?.contains(t)) return;
      if (roomMenuToggleRef.current?.contains(t)) return;
      setShowRoomMenu(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onDown);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("mousedown", onDown); };
  }, [showRoomMenu]);
  const [showHighlights, setShowHighlights] = useState(false);
  const [highlights, setHighlights] = useState<Obj>({ pinned: [], saved: [] });
  const [digest, setDigest] = useState<Obj | null>(null);
  const [suggestions, setSuggestions] = useState<Obj[]>([]);
  const [showTray, setShowTray] = useState(false);
  const [trayPinned, setTrayPinned] = useState(false);
  const [showMobileSearch, setShowMobileSearch] = useState(false);
  const trayTimer = useRef<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  // Sends waiting in the offline queue for the open room. The queue
  // itself lives in localStorage (written by the send paths, drained
  // by flushOffline), so this mirrors its length for display only —
  // the strip above the composer keeps the not-sent state prominent
  // until the flush lands, even after the banner is dismissed.
  const [pendingSendCount, setPendingSendCount] = useState(0);
  const [authNotice, setAuthNotice] = useState("");
  // Busy is per room: a send still in flight in one room must not
  // disable the Send button of the room the user switched to.
  const [busyRooms, setBusyRooms] = useState<Record<string, boolean>>({});
  const busy = !!busyRooms[gid];
  // Synchronous twin of busyRooms for send(): the button reads
  // busy, but the composer's Enter handler does not, so a second
  // Enter during a slow POST used to send the message twice
  // (round 1175).
  const sendInFlightRef = useRef<Record<string, boolean>>({});
  // Message edit saves queue per message (round 1228): the
  // per-room send guard alone swallowed a changed second
  // save while the first PATCH was pending.
  const editSaveQueueRef = useRef<Map<string, { promise: Promise<void>; bodyKey: string }>>(new Map());
  const [panel, setPanel] = useState<Panel>("people");
  // The drawer is in-grid at ≥1208px but a fixed overlay below it, so it
  // only opens by default where it does not cover the thread: at 851–
  // 1207px a fresh load with the drawer open hid Send, the tray toggle
  // and the notification bell behind the overlay (the resize effect
  // below only closes on a downward crossing, never on first load).
  const [showContext, setShowContext] = useState(() =>
    typeof window === "undefined" ? true : window.innerWidth > 1207
  );
  const [showSidebar, setShowSidebar] = useState(true);
  // The drawer is in-grid at ≥1208px but a fixed overlay below it. If the
  // window shrinks across that boundary with the drawer open (a desktop
  // browser dragged narrow, DevTools responsive mode), the overlay covers
  // the thread and intercepts clicks. Auto-close on the downward crossing
  // only, so a drawer the user deliberately opened on a narrow screen
  // stays open through later small resizes.
  const prevWidthRef = useRef(typeof window === "undefined" ? 0 : window.innerWidth);
  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      if (prevWidthRef.current > 1207 && w <= 1207) setShowContext(false);
      prevWidthRef.current = w;
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const [registering, setRegistering] = useState(false);
  const [inviteToken, setInviteToken] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  // The inspect call for the ?invite= token failed (revoked or expired):
  // without this the form still shows "✓ Invitation loaded" for a dead
  // link, because inviteToken alone used to imply success.
  const [inviteInvalid, setInviteInvalid] = useState(false);
  const [authEmail, setAuthEmail] = useState("");
  const [prefillPassword, setPrefillPassword] = useState("");
  const [search, setSearch] = useState("");
  const [reply, setReply] = useState<Obj | null>(null);
  const [editing, setEditing] = useState<Obj | null>(null);
  // Unsaved edit drafts belong to their message (round 1241):
  // switching the edit target overwrote the composer with the
  // next message's content and the changed text was lost.
  const editDraftsRef = useRef<Record<string, string>>({});
  const [runs, setRuns] = useState<
    Record<string, { status: string; content: string; error?: string; startedAt?: number; trigger?: string; messageId?: string; gid?: string }>
  >({});
  // A generation is in progress: while one runs, the suggestion tray must
  // stay out of the way — it is an absolute overlay above the composer and
  // covers the run card's Stop button exactly when the user most wants it.
  // Runs carry the room they belong to: a generation in another
  // room must not suppress this room's tray (it has no card here
  // whose Stop button needs protecting), and its unanchored card
  // must not render at the end of this room's list.
  const runActive = Object.values(runs).some((r) => r.status === "Generating" && r.gid === gid);
  const [dialog, setDialog] = useState<"invite" | "agent" | null>(null);
  const [shareLinksOpen, setShareLinksOpen] = useState(false);
  // In-flight share-links fetch, shared across dialog
  // mounts (round 1210): the dialog unmounts on close,
  // so reopening while its GET was still in flight
  // mounted a second copy that fired a second fetch.
  const shareLinksLoadRef = useRef<{ gid: string; promise: Promise<Obj[]> } | null>(null);
  const [createRoomOpen, setCreateRoomOpen] = useState(false);
  const [createRoomName, setCreateRoomName] = useState("");
  const [createRoomError, setCreateRoomError] = useState("");
  const [renameRoomOpen, setRenameRoomOpen] = useState(false);
  const [renameRoomName, setRenameRoomName] = useState("");
  const [renameRoomError, setRenameRoomError] = useState("");
  // Rename saves run in submit order (round 1222): the form
  // stays open while its PATCH is in flight, so saving Alpha
  // (slow) then changing to Beta and saving again let Alpha
  // land last and silently become the room name.
  const renameSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  // Serialize display-name saves the same way: the form stays
  // open while its PATCH is in flight, so a second save must
  // land after the first, not race it.
  const displayNameSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  // Serialize feedback re-rates per message: voting Helpful
  // (slow) then Not helpful must land in click order.
  const feedbackQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const [lightbox, setLightbox] = useState<{ src: string; mid: string | null } | null>(null);
  const [displayNameEditing, setDisplayNameEditing] = useState(false);
  const [displayNameDraft, setDisplayNameDraft] = useState("");
  useEffect(() => {
    if (!lightbox) return;
    // The lightbox is the topmost overlay (it can sit above the DM
    // dialog): one Escape dismisses only it, mirroring the Back
    // handler. Capture phase + stopPropagation keeps the same
    // keypress from also reaching the DM dialog's own Escape
    // handler underneath (round 1116).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setLightbox(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [lightbox]);
  // If the room message behind an open lightbox is deleted (or leaves
  // the list) while the lightbox sits open, close it instead of still
  // showing the deleted picture (round 1046). DM lightboxes carry no
  // message id and are never auto-closed: DMs have no delete UI.
  useEffect(() => {
    if (!lightbox?.mid) return;
    const mid = lightbox.mid;
    if (!messages.some((m) => m.id === mid)) setLightbox(null);
  }, [messages, lightbox]);
  // If the message behind an open reply strip is deleted while the
  // draft sits open, close the strip instead of still offering a reply
  // to a deleted message (round 1047). Same stale-snapshot family as
  // the lightbox above: reply is a room-level snapshot, deletion only
  // filters the messages list, nothing tied the two together.
  useEffect(() => {
    if (!reply) return;
    if (messagesGidRef.current !== gid) return;
    const rid = reply.id;
    if (!messages.some((m) => m.id === rid)) setReply(null);
  }, [messages, reply, gid]);
  // If the message being edited is deleted while the edit banner sits
  // open, close the banner instead of still offering to save an edit
  // to a deleted message (round 1048). Same stale-snapshot family as
  // the lightbox (round 1046) and reply strip (round 1047) above:
  // editing is a room-level snapshot, deletion only filters the
  // messages list, nothing tied the two together. The delete can only
  // arrive from another session of the same account, since the
  // Edit/Delete menu items only render for your own messages. Also
  // clear the composer, mirroring the banner's own × button: the
  // prefilled text is the deleted message's content, not a user
  // draft, and leaving it would let the user re-send a deleted
  // message as a new one.
  useEffect(() => {
    if (!editing) return;
    const eid = editing.id;
    if (!messages.some((m) => m.id === eid)) { delete editDraftsRef.current[eid]; setEditing(null); setText(""); }
  }, [messages, editing]);
  // Composer drafts belong to their room (round 1098): the text
  // state is Home-level and switching rooms is a bare setGid, so a
  // draft typed in one room used to follow the user into every
  // other room's composer, sendable to the wrong room. Keep one
  // draft per room: on a switch, park the outgoing room's text
  // and restore the incoming room's. An open edit is not a draft
  // (its text is the message's own content), so it is dropped on
  // switch instead of parked. The reply target parks with its
  // draft (round 1266): dropping it restored the typed reply
  // without its quote target, so sending posted a plain message.
  const draftsRef = useRef<Record<string, string>>({});
  const repliesRef = useRef<Record<string, Obj | null>>({});
  const draftGidRef = useRef("");
  const textRef = useRef("");
  const replyRef = useRef<Obj | null>(null);
  const editingRef = useRef<Obj | null>(null);
  useEffect(() => { textRef.current = text; }, [text]);
  useEffect(() => { replyRef.current = reply; }, [reply]);
  useEffect(() => { editingRef.current = editing; }, [editing]);
  useEffect(() => {
    const prev = draftGidRef.current;
    if (prev === gid) return;
    if (prev && !editingRef.current) draftsRef.current[prev] = textRef.current;
    if (prev) repliesRef.current[prev] = editingRef.current ? null : replyRef.current;
    if (editingRef.current) editDraftsRef.current[editingRef.current.id] = textRef.current;
    draftGidRef.current = gid;
    if (editingRef.current) setEditing(null);
    setReply(gid ? (repliesRef.current[gid] ?? null) : null);
    setText(gid ? (draftsRef.current[gid] ?? "") : "");
  }, [gid]);
  // UX batch item 2 (round 1052): the composer starts at one row and
  // grows with the text up to ~5 rows, then scrolls internally instead
  // of growing further. The height is inline so it follows the text
  // on every keystroke and snaps back to one row when send clears it.
  // Empty is special-cased to one row: measuring alone can leave a
  // two-row box after every send if the placeholder wraps at 390px.
  useEffect(() => {
    const el = composer.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const lineHeight = parseFloat(cs.lineHeight) || 24;
    const padding = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const oneRow = lineHeight + padding;
    const maxHeight = lineHeight * 5 + padding;
    if (!text) {
      el.style.height = `${oneRow}px`;
      el.style.overflowY = "hidden";
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [text]);
  useEffect(() => {
    if (!renameRoomOpen) return;
    // Modal dialogs sit above floating panels (tray, notifications):
    // one Escape dismisses only the dialog, mirroring the Back
    // handler — capture + stopPropagation keeps the keypress from
    // also reaching the panel underneath (round 1117).
    const onKey = (e: KeyboardEvent) => { if (e.key !== "Escape") return; e.stopPropagation(); setRenameRoomOpen(false); };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [renameRoomOpen]);
  useEffect(() => {
    if (!createRoomOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key !== "Escape") return; e.stopPropagation(); setCreateRoomOpen(false); };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [createRoomOpen]);
  // Same for the invite / add-helper dialogs (both share the `dialog`
  // state): Escape must dismiss them, like the create-room dialog.
  useEffect(() => {
    if (!dialog) return;
    const onKey = (e: KeyboardEvent) => { if (e.key !== "Escape") return; e.stopPropagation(); setDialog(null); };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dialog]);
  // Same for the notifications panel: Escape must dismiss it too (the
  // round-6 Escape pass covered the dialogs and menus, not this panel),
  // or it stays floating over the thread behind whatever opens next.
  useEffect(() => {
    if (!showNotifications) return;
    // The panel sits above the pinned tray: one Escape dismisses
    // only the panel (capture + stopPropagation, round 1119).
    const onKey = (e: KeyboardEvent) => { if (e.key !== "Escape") return; e.stopPropagation(); setShowNotifications(false); };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [showNotifications]);
  // Same for the Highlights panel: every other floating panel closes
  // on Escape; Highlights did not (round 9 round 3).
  useEffect(() => {
    if (!showHighlights) return;
    // The panel sits above the pinned tray: one Escape dismisses
    // only the panel (capture + stopPropagation, round 1119).
    const onKey = (e: KeyboardEvent) => { if (e.key !== "Escape") return; e.stopPropagation(); setShowHighlights(false); };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [showHighlights]);
  // Same for the quick-suggestions tray: every other floating panel
  // (notifications, room menu, dialogs, DM) closes on Escape, the tray
  // did not — it could only be closed with its × button or the ✦ toggle.
  useEffect(() => {
    if (!showTray) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setShowTray(false); setTrayPinned(false); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showTray]);
  // Room info drawer Escape (round 1303, design review S7): at
  // overlay widths the drawer covered the thread with no keyboard
  // exit. It is the bottom overlay layer, so this is a bubble
  // listener: dialogs/panels above it capture + stopPropagation,
  // and it stands down while the tray or a reply/edit is open so
  // one Escape still dismisses only the topmost thing. At desktop
  // widths the drawer is a persistent in-grid panel, not an
  // overlay, and Escape leaves it alone.
  useEffect(() => {
    if (!showContext) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || window.innerWidth > 1207) return;
      if (showTray || reply || editing) return;
      setShowContext(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showContext, showTray, reply, editing]);
  const [directTarget, setDirectTarget] = useState<Obj | null>(null);
  // Private chats list for the sidebar (round 1303, design review
  // S9): the only DM entry used to be Room info -> People ->
  // Message, three levels deep with no way back to an existing
  // thread. The list reloads when the DM dialog closes, on room
  // switches and on sign-in; a failed load just leaves the
  // section unrendered instead of bannering over the room list.
  const [directThreads, setDirectThreads] = useState<Obj[]>([]);
  const meId = me?.id;
  useEffect(() => {
    if (!token || !meId || directTarget) return;
    let live = true;
    call("/direct-threads", token, { method: "GET" })
      .then((rows) => { if (live && Array.isArray(rows)) setDirectThreads(rows); })
      .catch(() => { /* supplementary list: stay silent */ });
    return () => { live = false; };
  }, [token, meId, directTarget, gid]);
  const [attachment, setAttachment] = useState<Obj | null>(null);
  // True while an attachment upload is in flight in this room:
  // sending in that window would silently drop the attachment (it
  // has no id yet), so Send and Enter are blocked until the 📎
  // chip appears. Counted per room, like busy: an upload started
  // in another room must not show "Uploading…" here or disable
  // this room's Send — its chip parks in the staging room, and
  // this room's send cannot drop it.
  const [uploadingRooms, setUploadingRooms] = useState<Record<string, number>>({});
  const uploadingAttachment = !!uploadingRooms[gid];
  const filePicker = useRef<HTMLInputElement>(null);
  // A staged attachment belongs to its room, like the draft text:
  // the chip state is Home-level, so a file staged in one room used
  // to follow the user into every other room's composer, sendable
  // to the wrong room. Park the outgoing room's chip on a switch
  // and restore the incoming room's. An upload that finishes after
  // a switch parks its chip in the room it was staged for instead
  // of surfacing in the room now on screen (uploadAttachment).
  const attachmentsRef = useRef<Record<string, Obj | null>>({});
  // Latest pick wins per room (round 1217): a slow
  // first upload landing after a second pick must
  // not replace the second pick's chip.
  const uploadSeqRef = useRef<Record<string, number>>({});
  const attachmentGidRef = useRef("");
  const attachmentRef = useRef<Obj | null>(null);
  useEffect(() => { attachmentRef.current = attachment; }, [attachment]);
  useEffect(() => {
    const prev = attachmentGidRef.current;
    if (prev === gid) return;
    if (prev) attachmentsRef.current[prev] = attachmentRef.current;
    attachmentGidRef.current = gid;
    setAttachment(gid ? (attachmentsRef.current[gid] ?? null) : null);
  }, [gid]);
  // The room summary / quiet-summary cards belong to their room,
  // like the draft and the staged attachment: both are Home-level
  // states with no room tag, so a summary generated in one room
  // used to follow the user into every other room, displayed as
  // that room's own summary (and the summary card has no dismiss
  // button, so it never went away). Park the outgoing room's
  // cards on a switch and restore the incoming room's; a request
  // that finishes after a switch parks its card in the room it
  // was generated for (requestSummary / requestQuietSummary).
  // The digest card is transient and refetched on demand, so it
  // simply closes on a switch instead of flashing the previous
  // room's numbers until its 2s refresh lands.
  const summariesRef = useRef<Record<string, { summary: string; quietSummary: string }>>({});
  const summaryGidRef = useRef("");
  const summaryRef = useRef("");
  const quietSummaryRef = useRef("");
  useEffect(() => { summaryRef.current = summary; }, [summary]);
  useEffect(() => { quietSummaryRef.current = quietSummary; }, [quietSummary]);
  useEffect(() => {
    const prev = summaryGidRef.current;
    if (prev === gid) return;
    if (prev) summariesRef.current[prev] = { summary: summaryRef.current, quietSummary: quietSummaryRef.current };
    summaryGidRef.current = gid;
    const parked = gid ? summariesRef.current[gid] : undefined;
    setSummary(parked?.summary ?? "");
    setQuietSummary(parked?.quietSummary ?? "");
    setDigest(null);
  }, [gid]);
  // Message search is transient view state, so unlike the draft /
  // attachment / summary cards it clears on a switch instead of
  // parking: the query is a single Home-level state, and leaving it
  // set filtered the next room's messages server-side (?q=) while
  // the mobile search row had already closed on the way out, so a
  // populated room looked empty with no visible cause. Clearing
  // here also keeps a notification jump's target unfiltered.
  useEffect(() => {
    setSearch("");
    setShowMobileSearch(false);
  }, [gid]);
  // Android system Back / swipe-back (round 1051): the app never used
  // the History API, so entering a room, opening a dialog or a panel
  // only changed React state and the history stack never moved — Back
  // had nowhere to go but out of the app. The wiring below is purely
  // additive on top of setGid: it never changes what setGid does, it
  // only mirrors the navigation in history. Stack shape, top last:
  //   [rooms] -> [room] -> [overlay]
  // Back then pops one layer at a time: an open overlay closes first,
  // then the room exits to the list, then the browser exits (default).
  // Deliberately NO programmatic history.back() anywhere: traversing
  // back to the initial navigation entry swaps the document (reload
  // or bfcache restore, sometimes to about:blank), which destroys the
  // execution context mid-flow — the gate proved it (round 1051:
  // createRoom followed by an immediate page.evaluate died with
  // "Execution context was destroyed", and page.reload died with
  // ERR_ABORTED / frame detached). So the UI never traverses: closing
  // an overlay or leaving a room only changes React state and, when
  // it owns the top entry, rewrites that entry in place with
  // replaceState. A buried entry is harmless: a later user Back pops
  // whatever is on top and the popstate handler acts on the live
  // React state (topmost open layer, else the room), not on the
  // popped entry's state.
  // Next.js App Router rule (round 1051 root cause): its popstate
  // handler reloads the page when the landed-on entry's state lacks
  // __NA (app-router.js handlePopState). A bare {cr:...} state
  // therefore reloads the document on every Back — that was the
  // whole 26-failure gate. So every state we write MUST carry Next's
  // own fields (__NA + __PRIVATE_NEXTJS_INTERNALS_TREE), copied from
  // the current entry; the mount effect never writes at all, so the
  // base entry stays Next-owned and every later push inherits from
  // it. With __NA present a Back goes through traverse() to the same
  // URL+tree (a no-op) instead of a reload.
  const prevGidRef = useRef("");
  const roomPushedRef = useRef(false);
  const overlayPushedRef = useRef(false);
  // Merge Next's router fields from the current entry into a state
  // we write, so a Back landing on it is router-handled, not reloaded.
  const nextState = (extra: Record<string, unknown>) => {
    const s: any = typeof window !== "undefined" ? window.history.state : null;
    const out: Record<string, unknown> = { ...extra };
    if (s && typeof s === "object") {
      if (s.__NA) out.__NA = s.__NA;
      if (s.__PRIVATE_NEXTJS_INTERNALS_TREE) out.__PRIVATE_NEXTJS_INTERNALS_TREE = s.__PRIVATE_NEXTJS_INTERNALS_TREE;
    }
    return out;
  };
  // Topmost open overlay layer first: the lightbox sits above the DM
  // dialog, dialogs sit above floating panels, the narrow-screen
  // context drawer sits at the bottom. The reply/edit strips are not
  // overlays (they live in the composer) and the digest is an inline
  // card, so neither takes a history layer.
  const overlayKinds = (): string[] => {
    const kinds: string[] = [];
    if (lightbox) kinds.push("lightbox");
    if (dialog) kinds.push("dialog");
    if (shareLinksOpen) kinds.push("shareLinks");
    if (createRoomOpen) kinds.push("createRoom");
    if (renameRoomOpen) kinds.push("renameRoom");
    if (directTarget) kinds.push("dm");
    if (showNotifications) kinds.push("notifications");
    if (showHighlights) kinds.push("highlights");
    if (showRoomMenu) kinds.push("roomMenu");
    if (showTray) kinds.push("tray");
    if (showMobileSearch) kinds.push("mobileSearch");
    if (showContext && typeof window !== "undefined" && window.innerWidth <= 1207) kinds.push("context");
    return kinds;
  };
  const overlayOpen = overlayKinds().length > 0;
  const closeOverlayKind = (kind: string) => {
    if (kind === "lightbox") setLightbox(null);
    else if (kind === "dialog") setDialog(null);
    else if (kind === "shareLinks") setShareLinksOpen(false);
    else if (kind === "createRoom") setCreateRoomOpen(false);
    else if (kind === "renameRoom") setRenameRoomOpen(false);
    else if (kind === "dm") setDirectTarget(null);
    else if (kind === "notifications") setShowNotifications(false);
    else if (kind === "highlights") setShowHighlights(false);
    else if (kind === "roomMenu") setShowRoomMenu(false);
    else if (kind === "tray") { setShowTray(false); setTrayPinned(false); }
    else if (kind === "mobileSearch") { setSearch(""); setShowMobileSearch(false); }
    else if (kind === "context") setShowContext(false);
  };
  const closeAllOverlays = () => {
    overlayKinds().forEach((kind) => closeOverlayKind(kind));
  };
  // Leave the room from a UI button (the header ‹ / brand button):
  // the state change happens synchronously here; the gid effect
  // rewrites the top history entry in place, so the button and Back
  // stay in sync instead of each keeping their own idea of "back".
  // No traversal here: a programmatic back() can land on the initial
  // navigation entry and swap the document mid-flow (round 1051).
  const goBackToRooms = () => {
    setShowSidebar(true);
    setShowContext(false);
    setGid("");
  };
  // Remember a room/overlay entry a restored (back/forward or reload)
  // document already sits on, so the first navigation after the
  // restore replaces instead of pushing a second room entry on top of
  // the restored one. This effect only READS: it never writes, so the
  // base entry stays Next-owned (with its __NA + tree — writing a
  // bare state here would strip those and make every later Back
  // reload the page, round 1051). A state that already carries a
  // marker means this is a restored document, not a fresh load.
  // Auto-select suppression is much narrower than a marker check:
  // only a document that arrived via a back/forward navigation onto
  // an unmarked (initial) entry suppresses it — that is a Back that
  // landed on the initial entry and reloaded the document instead of
  // restoring it from bfcache. An explicit reload (type "reload",
  // e.g. round 1006's list reload) must still auto-select, and so
  // must a fresh load (type "navigate"); suppressing on the rooms
  // marker broke round 1006, whose member reloads from the list and
  // is expected back in room A. The ref is cleared on sign-out, so
  // signing back in on the same document auto-selects again.
  const suppressAutoSelectRef = useRef(false);
  useEffect(() => {
    try {
      const s: any = window.history.state;
      if (s && typeof s === "object" && s.cr === "room") roomPushedRef.current = true;
      if (s && typeof s === "object" && s.cr === "overlay") overlayPushedRef.current = true;
      const navType = (performance.getEntriesByType("navigation")[0] as any)?.type;
      if (navType === "back_forward" && (!s || typeof s !== "object" || !("cr" in s))) suppressAutoSelectRef.current = true;
    } catch { /* history unavailable: back stays default behaviour */ }
  }, []);
  // Mirror room entry/exit in history. Room-to-room switches replace
  // the single room entry, so Back from any room still lands on the
  // list in one press. Leaving the room also drops any open overlay
  // state (its UI unmounts with the room) and rewrites the top entry
  // in place to "rooms" when it is still ours — without the rewrite
  // a reload on the list would see a "room" entry and auto-select
  // the first room back. When a Back already consumed the entry
  // (roomPushedRef cleared first, see the popstate handler) the top
  // entry is not ours, so nothing is rewritten.
  const prevOverlayRef = useRef(false);
  useEffect(() => {
    const prev = prevGidRef.current;
    prevGidRef.current = gid;
    if (prev === gid) return;
    try {
      if (gid && !prev) {
        if (roomPushedRef.current) window.history.replaceState(nextState({ cr: "room", gid }), "");
        else { window.history.pushState(nextState({ cr: "room", gid }), ""); roomPushedRef.current = true; }
      } else if (gid && prev) {
        if (roomPushedRef.current) window.history.replaceState(nextState({ cr: "room", gid }), "");
        else { window.history.pushState(nextState({ cr: "room", gid }), ""); roomPushedRef.current = true; }
      } else if (!gid && prev) {
        closeAllOverlays();
        if (roomPushedRef.current) {
          roomPushedRef.current = false;
          window.history.replaceState(nextState({ cr: "rooms" }), "");
        }
      }
    } catch { /* ignore */ }
    // closeAllOverlays intentionally not a dep: it reads the current
    // render's overlay state, and re-running on overlay changes would
    // re-enter the gid transition.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gid]);
  // Mirror overlay open in history: opening pushes one layer. Closing
  // it from the UI deliberately does NOT traverse: the entry stays on
  // the stack (possibly buried under the room entry) and a later user
  // Back absorbs it — the popstate handler closes whatever layer is
  // actually open at that moment. Traversing on close is what broke
  // the gate (round 1051): back() could land on the initial entry
  // and swap the document out from under the next action. Two layers
  // never push twice — the OR only transitions when the last one
  // closes — so a panel opened from another panel still costs a
  // single Back press.
  useEffect(() => {
    const was = prevOverlayRef.current;
    prevOverlayRef.current = overlayOpen;
    if (overlayOpen === was) return;
    try {
      if (overlayOpen) {
        if (!overlayPushedRef.current) { window.history.pushState(nextState({ cr: "overlay" }), ""); overlayPushedRef.current = true; }
      }
    } catch { /* ignore */ }
  }, [overlayOpen]);
  // System Back: pop one layer. An overlay entry was popped, so close
  // only the topmost layer and stay in the room; if another layer is
  // still open it gets a fresh entry so the next Back closes that one
  // instead of leaving the room. A room entry was popped, so leave to
  // the list. Already on the list, do nothing — the browser exits.
  // No programmatic back() exists anywhere now, so every popstate
  // here is a real user Back.
  useEffect(() => {
    const onPop = () => {
      const kinds = overlayKinds();
      if (kinds.length) {
        overlayPushedRef.current = false;
        closeOverlayKind(kinds[0]);
        if (kinds.length > 1) {
          try { window.history.pushState(nextState({ cr: "overlay" }), ""); overlayPushedRef.current = true; } catch { /* ignore */ }
        }
        return;
      }
      if (gid) {
        roomPushedRef.current = false;
        setGid("");
        setShowSidebar(true);
        setShowContext(false);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // overlayKinds intentionally not a dep: it is rebuilt every render
    // from the overlay states already listed, which would re-register
    // the listener on every render for no benefit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gid, lightbox, dialog, shareLinksOpen, createRoomOpen, renameRoomOpen, directTarget, showNotifications, showHighlights, showRoomMenu, showTray, showMobileSearch, showContext]);
  const messageScroll = useRef<HTMLDivElement>(null);
  // Stick-to-bottom: the list only follows new messages while the user is
  // already near the bottom. Scrolling up to read history must never yank
  // the view back down (the old effect scrolled on every messages/runs
  // change, and the 2s poll alone re-fired it constantly).
  const [stuck, setStuck] = useState(true);
  // Mirror of `stuck` that updates synchronously: the follow effect can
  // otherwise run with a stale `stuck=true` in the same tick a scroll
  // already left the bottom, yanking the user back (P2-5).
  const stuckRef = useRef(true);
  const setStuckBoth = (v: boolean | ((prev: boolean) => boolean)) => {
    const next = typeof v === "function" ? v(stuckRef.current) : v;
    stuckRef.current = next;
    setStuck(next);
  };
  // scrollTop where the bottom last was, recorded by scrollToBottom
  // (synchronous for behavior:"auto"). The follow effect below uses it
  // to tell the two ways the view can end up away from the bottom
  // apart: the user scrolled up (scrollTop dropped below this value)
  // versus new messages appended below a view that was at the bottom
  // (scrollTop unchanged, content grew). Reset per room, like the
  // entry-jump state.
  const lastBottomTopRef = useRef(0);
  // "Where you left": first unread message + count, captured on room entry.
  const [unread, setUnread] = useState<{ firstId: string; count: number; jump?: boolean } | null>(null);
  // Notification click target: {gid, messageId} to scroll to once the
  // (possibly different) room's messages have rendered. Consumed by the
  // effect below; it clears itself once scrolled, after 10s, or when the
  // user navigates to another room.
  const [notifScrollTarget, setNotifScrollTarget] = useState<{ gid: string; messageId: string; at: number } | null>(null);
  // Newest message id seen while at the bottom; the live-unread effect
  // below uses it as the boundary for messages that arrived while the
  // user reads history.
  const lastSeenIdRef = useRef<string | null>(null);
  const lastMarkedIdRef = useRef<string | null>(null);
  const entryJumpDoneRef = useRef(false);
  // undefined = read-state not fetched yet for this room; null = never read.
  const entryReadAtRef = useRef<string | null | undefined>(undefined);
  // Set while the unread divider scrolls itself into view: that programmatic
  // scroll must not read as "the user reached the bottom", or it would
  // immediately clear the very divider it just revealed (single-unread
  // rooms land within the 120px near-bottom threshold).
  const suppressScrollRef = useRef(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  // Set by cancelVoice(): stopVoice() triggers onstop, which sends by
  // default — the flag tells onstop to drop the take instead.
  const discardVoiceRef = useRef(false);
  const voiceChunks = useRef<Blob[]>([]);
  const voiceRecognition = useRef<any>(null);
  const notificationPrefs = useRef<Obj>({});
  const pendingReads = useRef<Set<string>>(new Set());
  // Latest messages/runs for the WebSocket handlers, which otherwise see
  // stale closures, and the queue of @ messages that arrived while their
  // agent was already running (their runs start later, so the handler
  // cannot just take the latest human message for them).
  const messagesRef = useRef<Obj[]>([]);
  const runsRef = useRef<typeof runs>({});
  // Current language for the long-lived WebSocket effect, which otherwise
  // sees the language from room entry: the disconnect banner must be in
  // the language active when the socket drops, not when it opened
  // (round 9 round 8 — otherwise switching to zh mid-room still yields
  // the English banner). Mirrored at render like messagesRef/runsRef.
  const languageRef = useRef(language);
  languageRef.current = language;
  const pendingMentionsRef = useRef<Record<string, string[]>>({});
  // Stop-while-sending: Stop can only cancel a generation that already
  // exists. If the message POST is still in flight there is nothing to
  // cancel, so the stop is remembered here (agent id -> the in-flight
  // send's client_request_id) and send() re-issues the cancel the moment
  // the POST lands — otherwise the reply arrives after the card is gone.
  // pendingSendRef tracks @-sends still in flight by the same key.
  const pendingSendRef = useRef<Record<string, string>>({});
  const stoppedWhileSendingRef = useRef<Record<string, string>>({});
  messagesRef.current = messages;
  runsRef.current = runs;
  const readTimer = useRef<number | null>(null);
  const refreshInFlight = useRef(false);
  const refreshQueued = useRef(false);
  const contextVersion = useRef(0);
  const autoSelectedRoom = useRef(false);
  // Sign-out guard (round 10 round 150): after signOut() runs, in-flight
  // polls can still resolve with a 401 ("Session revoked" while the row
  // is gone, then "Authentication required" once the cookie is gone)
  // and fail()/failUnlessPriority() would banner the sign-in screen
  // with it. Swallow those stragglers; auth() clears the flag on the
  // next sign-in attempt.
  const signingOutRef = useRef(false);
  // One auth submit at a time (round 1166): a double-tap on
  // Create account fired two register calls, and the second
  // one's 409 bannered the signed-in app.
  const authSubmittingRef = useRef(false);
  // One room creation at a time (round 1167): a double-tap on
  // Create in the new-room dialog fired two POST /groups and
  // left two identical rooms in the list.
  const createGroupSubmittingRef = useRef(false);
  // Room creates queue in submit order (round 1237): the
  // boolean alone swallowed a second, differently named
  // room submitted while the first create was in flight.
  const createGroupQueueRef = useRef<{ promise: Promise<boolean>; bodyKey: string } | null>(null);
  // One room deletion at a time (round 1193): reopening the
  // room menu while the first DELETE was in flight and
  // confirming again fired a second DELETE, whose error
  // bannered the successful deletion.
  // Per room (round 1239): a global boolean also swallowed
  // deleting a second room while the first delete was in
  // flight, so that room silently survived.
  const deleteRoomSubmittingRef = useRef<Set<string>>(new Set());
  // One room leave at a time (round 1194): reopening the
  // room menu while the first DELETE members call was in
  // flight and confirming again fired a second DELETE,
  // whose error bannered the successful leave.
  // Per room (round 1240): a global boolean also swallowed
  // leaving a second room while the first leave was in
  // flight, so the member silently stayed in that room.
  const leaveRoomSubmittingRef = useRef<Set<string>>(new Set());
  // One account deletion at a time (round 1195): clicking
  // Delete account again while the first DELETE was in
  // flight prompted for the password a second time and
  // fired a second DELETE at the account being deleted.
  const deleteAccountSubmittingRef = useRef(false);
  // One account export at a time (round 1196): clicking
  // Export data again while the first export was in
  // flight fired a second export and downloaded the
  // data dump a second time.
  const exportAccountSubmittingRef = useRef(false);
  // One digest fetch at a time (round 1202): reopening
  // the room menu and tapping Today digest again while
  // the first GET was in flight fired a second GET; the
  // 2s card poll shares the guard so a slow fetch never
  // stacks poll requests either. A tap for the
  // other period while one is in flight queues
  // that period instead of being swallowed, so
  // the latest tap wins (round 1216).
  const digestSubmittingRef = useRef(false);
  const digestInFlightPeriodRef = useRef<"day" | "week" | null>(null);
  const digestQueuedPeriodRef = useRef<"day" | "week" | null>(null);
  // One highlights fetch at a time (round 1203): closing
  // and reopening the panel while the pinned/saved GETs
  // were in flight fired a second pair of GETs; the 2s
  // panel poll shares the guard so a slow fetch never
  // stacks poll requests either.
  const highlightsSubmittingRef = useRef(false);
  // One room-list fetch at a time (round 1213): the 10s
  // poll stacked overlapping GETs when one was slower
  // than the interval. A call that lands while one is
  // in flight queues exactly one rerun after it (same
  // pattern as refresh), so manual reloads after
  // creating/leaving a room still land fresh data.
  const groupsLoadInFlightRef = useRef<{ gen: number } | null>(null);
  const groupsLoadQueuedRef = useRef(false);
  // Same one-fetch-at-a-time guard for the 15s
  // notification poll (round 1214), per generation
  // for the same sign-out reason as loadGroups.
  const notifLoadInFlightRef = useRef<{ gen: number } | null>(null);
  const notifLoadQueuedRef = useRef(false);
  // One mark-all-read at a time (round 1204): tapping
  // Mark all read again while the read-all POST was in
  // flight fired a second POST and a second reload.
  const markAllReadSubmittingRef = useRef(false);
  // One download per attachment at a time (round 1198): tapping
  // an attachment again while the HEAD pre-check was in flight
  // fired a second HEAD and downloaded the same file again.
  const downloadSubmittingRef = useRef<Set<string>>(new Set());
  // Bumped on sign-out so insight requests still in flight for the
  // outgoing account drop their result instead of installing it
  // into the next account on a shared browser.
  const sessionGenRef = useRef(0);
  const refreshParams = useRef({ gid, token, search });
  refreshParams.current = { gid, token, search };
  useEffect(() => { notificationPrefs.current = ctx.notifications || {}; }, [ctx.notifications]);
  useEffect(() => {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js");
  }, []);
  useEffect(() => {
    if (!inviteToken || inviteToken.length < 20) { setInviteEmail(""); return; }
    let cancelled=false;
    const timer=window.setTimeout(() => {
      void call("/auth/invitations/inspect","",{method:"POST",body:JSON.stringify({invite_token:inviteToken})})
        .then((invitation) => {
          if (cancelled) return;
          setInviteEmail(invitation.email);
          setInviteInvalid(false);
          setAuthEmail(invitation.email);
        })
        .catch(() => { if (!cancelled) { setInviteEmail(""); setInviteInvalid(true); } });
    },250);
    return () => { cancelled=true; window.clearTimeout(timer); };
  }, [inviteToken]);
  // Sends queued offline messages once the server is reachable again.
  // Returns true when at least one queued message was sent. Runs on the
  // online event, on room entry, and after every successful refresh — the
  // last one matters when the server (not the browser) was down, because
  // no online event fires for that recovery.
  const flushOffline = async (): Promise<boolean> => {
    if (!token || !me?.id || !navigator.onLine) return false;
    // A flush still in flight at sign-out must not keep
    // posting the outgoing account's queue under the next
    // account's cookie (round 1161): stop the loop and
    // leave the stored queue alone once the session moves.
    const gen = sessionGenRef.current;
    let pending: Obj[]=[]; try { const parsed=JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"); pending=Array.isArray(parsed) ? parsed.slice(-100) : []; } catch { pending=[]; }
    if (!pending.length) return false;
    const remaining: Obj[]=[];
    const now=Date.now();
    for (const item of pending) {
      if (gen !== sessionGenRef.current) return false;
      if (!item.owner_id || now-Number(item.created_at || 0)>7*24*60*60*1000) continue;
      if (item.owner_id!==me.id) { remaining.push(item); continue; }
      try {
        // Queued direct messages carry thread_id instead of gid. A DM
        // voice take also carries its audio as a base64 data URL: like
        // the room voice branch below, re-upload it first (into the
        // thread, not a room) and post with the new attachment id —
        // without this the take's payload posts with attachment_id null
        // and the audio is silently dropped (round 10 round 4).
        if (item.thread_id && item.voice) {
          const blob = await (await fetch(item.voice.dataUrl)).blob();
          const file = new File([blob], item.voice.name || "voice.webm", { type: item.voice.type || "audio/webm" });
          const form = new FormData(); form.append("file", file); form.append("thread_id", item.thread_id);
          const response = await fetch(`${API}/attachments`, { method: "POST", credentials: "include", headers: { ...(token && token !== "cookie" ? { Authorization: `Bearer ${token}` } : {}) }, body: form });
          if (!response.ok) throw new Error("Upload failed");
          const attachment = await response.json();
          await call(`/direct-threads/${item.thread_id}/messages`,token,{method:"POST",body:JSON.stringify({ ...item.payload, attachment_id: attachment.id })});
        }
        else if (item.thread_id) await call(`/direct-threads/${item.thread_id}/messages`,token,{method:"POST",body:JSON.stringify(item.payload)});
        else if (item.voice) {
          // A queued voice take carries its audio as a base64 data URL:
          // re-upload it first (into the take's own room, without
          // touching the composer's upload state), then post the
          // message with the new attachment id (round 9 round 8).
          const blob = await (await fetch(item.voice.dataUrl)).blob();
          const file = new File([blob], item.voice.name || "voice.webm", { type: item.voice.type || "audio/webm" });
          const attachment = await uploadAttachment(file, item.gid, false);
          await call(`/groups/${item.gid}/messages`,token,{method:"POST",body:JSON.stringify({ ...item.payload, attachment_id: attachment.id })});
        }
        else await call(`/groups/${item.gid}/messages`,token,{method:"POST",body:JSON.stringify(item.payload)});
      } catch { remaining.push(item); }
    }
    if (gen !== sessionGenRef.current) return false;
    if (remaining.length) localStorage.setItem("cr_offline_messages",JSON.stringify(remaining)); else localStorage.removeItem("cr_offline_messages");
    return pending.length !== remaining.length;
  };
  useEffect(() => {
    const flush = () => { void flushOffline().then((sent) => { if (sent) void refresh(); }); };
    window.addEventListener("online",flush); void flush(); return () => window.removeEventListener("online",flush);
  }, [token, gid, me?.id]);
  useEffect(() => {
    const sync = () => {
      let count = 0;
      try {
        const parsed = JSON.parse(localStorage.getItem("cr_offline_messages") || "[]");
        if (Array.isArray(parsed)) count = parsed.filter((item: Obj) => item && item.owner_id === me?.id && item.gid === gid).length;
      } catch { count = 0; }
      setPendingSendCount((cur) => (cur === count ? cur : count));
    };
    sync();
    const timer = window.setInterval(sync, 1000);
    return () => window.clearInterval(timer);
  }, [gid, me?.id]);
  useEffect(() => {
    // Migrate old browser sessions away from script-readable credentials.
    // The API's HttpOnly cookie is the only browser session credential.
    localStorage.removeItem("cr_user");
    localStorage.removeItem("cr_access_token");
    const url=new URL(window.location.href);
    const invitation=url.searchParams.get("invite") || "";
    const authMode=url.searchParams.get("mode") || "";
    const verified=url.searchParams.get("verified") === "1";
    if (invitation) {
      setInviteToken(invitation);
      url.searchParams.delete("invite");
      // An invitation link is a registration flow: the invited user
      // does not have an account yet, so show Create account.
      setRegistering(true);
    } else if (authMode === "register") {
      setRegistering(true);
    } else if (authMode === "signin" || verified) setRegistering(false);
    // After a password reset, the reset page stores the new credentials
    // in sessionStorage (same tab only, never in the URL or localStorage)
    // and redirects here. Prefill sign-in once, then clear it immediately.
    try {
      const prefillRaw = sessionStorage.getItem("cr_signin_prefill");
      if (prefillRaw) {
        sessionStorage.removeItem("cr_signin_prefill");
        const prefill = JSON.parse(prefillRaw);
        if (prefill.email) setAuthEmail(prefill.email);
        if (prefill.password) setPrefillPassword(prefill.password);
        if (prefill.message) setAuthNotice(prefill.message);
      }
    } catch {}
    if (verified) setAuthNotice("Email verified. Sign in to continue.");
    url.searchParams.delete("mode");
    url.searchParams.delete("verified");
    if (invitation || authMode || verified) window.history.replaceState({},"",`${url.pathname}${url.search}${url.hash}`);
    const savedLanguage = localStorage.getItem("cr_language") as Language | null;
    fetch(`${API}/auth/me`, { credentials: "include" })
      .then((r) => r.ok ? r.json() : null)
      .then((current) => { if (current) { setMe(current); setToken("cookie"); } })
      .catch(() => {});
    if (savedLanguage === "en" || savedLanguage === "zh") setLanguageState(savedLanguage);
  }, []);
  const setLanguage = (next: Language) => { setLanguageState(next); localStorage.setItem("cr_language", next); };
  const t = (key: string) => copy[`${key}.${language}`] || copy[key] || key;
  const i18n = { language, setLanguage, t };
  const loadGroups = () => {
    if (!token) return;
    // A poll still in flight at sign-out lands in whoever signed
    // in next on the shared browser: drop it when the session
    // generation moved on (round 1128, same guard as summary).
    // The in-flight guard is per generation too: the next
    // account must not queue behind the previous account's
    // held poll or its own room list never loads.
    const gen = sessionGenRef.current;
    if (groupsLoadInFlightRef.current?.gen === gen) { groupsLoadQueuedRef.current = true; return; }
    const entry = { gen };
    groupsLoadInFlightRef.current = entry;
    groupsLoadQueuedRef.current = false;
    return call("/groups", token)
      .then((x) => {
        if (gen !== sessionGenRef.current) return;
        setGroups(x);
        // Auto-select the first room on first load only. This must read
        // the CURRENT room through the functional updater, not the `gid`
        // captured when loadGroups was created: on an invite-link reload
        // the invite accept can set the room before this promise
        // resolves, and the stale closure would then override it back
        // to the first room (the link is already consumed, so the user
        // could not retry). It must also stay off when this document
        // arrived via a back/forward navigation onto the initial
        // entry (round 1051): without the check a Back that reloaded
        // the document would auto-select the first room and drag the
        // user back into the room Back just left. An explicit reload
        // still auto-selects (round 1006 pins that).
        if (x.length && !autoSelectedRoom.current && !suppressAutoSelectRef.current) {
          autoSelectedRoom.current = true;
          setGid((cur: string) => cur || x[0].id);
        }
      })
      .catch((e) => { if (gen === sessionGenRef.current && navigator.onLine) failUnlessPriority(e); })
      .finally(() => {
        if (groupsLoadInFlightRef.current !== entry) return;
        groupsLoadInFlightRef.current = null;
        if (groupsLoadQueuedRef.current) { groupsLoadQueuedRef.current = false; void loadGroups(); }
      });
  };
  useEffect(() => {
    if (!token || !me?.id || !inviteToken) return;
    // Session-generation guard as in loadGroups: an accept
    // still in flight at sign-out must not drag whoever
    // signed in next into the invited room (round 1131).
    const gen = sessionGenRef.current;
    void call("/groups/invites/accept",token,{method:"POST",body:JSON.stringify({invite_token:inviteToken})})
      .then((result) => { if (gen !== sessionGenRef.current) return; setInviteToken(""); void loadGroups(); if (result.group_id) setGid(result.group_id); })
      .catch((e) => { if (gen === sessionGenRef.current) fail(e); });
  }, [token,me?.id,inviteToken]);
  const loadNotifications = async () => {
    if (!token) return;
    // While offline the poll would fail and clobber a more specific
    // banner (e.g. the WS-interrupted banner) with a generic
    // "Failed to fetch" — same guard as refresh() (round 9 round 4).
    // Session-generation guard as in loadGroups: a poll in flight
    // at sign-out must not install the previous account's
    // notification previews into the next account (round 1128).
    const gen = sessionGenRef.current;
    if (notifLoadInFlightRef.current?.gen === gen) { notifLoadQueuedRef.current = true; return; }
    const entry = { gen };
    notifLoadInFlightRef.current = entry;
    notifLoadQueuedRef.current = false;
    try {
      const result = await call("/notifications", token);
      if (gen === sessionGenRef.current) setNotifications(result);
    } catch (e) { if (gen === sessionGenRef.current && navigator.onLine) failUnlessPriority(e); }
    finally {
      if (notifLoadInFlightRef.current === entry) {
        notifLoadInFlightRef.current = null;
        if (notifLoadQueuedRef.current) { notifLoadQueuedRef.current = false; void loadNotifications(); }
      }
    }
  };
  const loadHighlights = async () => {
    if (!gid || !token) return;
    if (highlightsSubmittingRef.current) return;
    highlightsSubmittingRef.current = true;
    const requestGid = gid;
    const gen = sessionGenRef.current;
    let pinned, saved;
    try {
      [pinned, saved] = await Promise.all([
        call(`/groups/${requestGid}/pinned`, token),
        call(`/groups/${requestGid}/saved`, token),
      ]);
    } catch (e) {
      // A load that fails after sign-out must not banner the
      // next account (round 1135).
      if (gen !== sessionGenRef.current) return;
      throw e;
    } finally { highlightsSubmittingRef.current = false; }
    // A load that lands after a room switch belongs to the old
    // room; installing it would show that room's pinned/saved
    // lists as the new room's own. Same after sign-out into
    // the same room: "Saved by me" is the previous account's
    // personal list (round 1135).
    if (gen === sessionGenRef.current && requestGid === summaryGidRef.current) setHighlights({ pinned, saved });
  };
  const markMessageVisible = (message: Obj) => {
    if (!gid || !token || !me || message.sender_id === me.id || document.visibilityState !== "visible") return;
    pendingReads.current.add(message.id);
    if (readTimer.current !== null) return;
    readTimer.current = window.setTimeout(() => {
      const messageIds = Array.from(pendingReads.current).slice(-100);
      pendingReads.current.clear();
      readTimer.current = null;
      if (messageIds.length) void call(`/groups/${gid}/messages/read`, token, { method: "POST", body: JSON.stringify({ message_ids: messageIds }) }).catch(() => {});
    }, 400);
  };
  useEffect(() => {
    void loadGroups();
    void loadNotifications();
  }, [token]);
  useEffect(() => {
    if (!token) return;
    const interval = window.setInterval(() => void loadGroups(), 10_000);
    return () => window.clearInterval(interval);
  }, [token, gid]);
  useEffect(() => {
    if (!token) return;
    const interval = window.setInterval(() => void loadNotifications(), 15_000);
    return () => window.clearInterval(interval);
  }, [token]);
  // While the Highlights panel is open, keep its pinned/saved lists
  // fresh: another side's pin/unpin otherwise never reaches an open
  // panel — loadHighlights runs only when the panel opens and after
  // your own save, and the 2s refresh never fetches /pinned or /saved
  // (round 1027).
  useEffect(() => {
    if (!showHighlights || !gid || !token) return;
    const interval = window.setInterval(() => void loadHighlights().catch(failIfCurrent(sessionGenRef.current)), 2_000);
    return () => window.clearInterval(interval);
  }, [showHighlights, gid, token]);
  // While a digest card is open, keep its numbers fresh: another
  // side's message or action otherwise never reaches an open card —
  // requestDigest runs only when a menu item is clicked, and the 2s
  // refresh never fetches /digest (round 1030).
  useEffect(() => {
    if (!digest || !gid || !token) return;
    const interval = window.setInterval(() => void requestDigest(digest.period === "week" ? "week" : "day", true), 2_000);
    return () => window.clearInterval(interval);
  }, [digest, gid, token]);
  // Entry read-state: fetched once per room, before anything marks the
  // room read. The "where you left" jump consumes it exactly once; later
  // polls must not move the boundary mid-read.
  useEffect(() => {
    if (!gid || !token) return;
    const requestGid = gid;
    const gen = sessionGenRef.current;
    entryReadAtRef.current = undefined;
    // A fetch that lands after a room switch belongs to the old
    // room; installing its boundary would eat the new room's
    // unread divider (or invent one) and mark it read. The room
    // guard alone cannot tell accounts apart: a fetch in flight
    // at sign-out lands in the next account opening the same
    // room, so the session generation must match too.
    void call(`/groups/${requestGid}/read-state`, token).then(
      (d) => { if (gen === sessionGenRef.current && requestGid === summaryGidRef.current) entryReadAtRef.current = d.last_read_at ?? null; },
    ).catch(() => { if (gen === sessionGenRef.current && requestGid === summaryGidRef.current) entryReadAtRef.current = null; });
  }, [gid, token]);
  useEffect(() => {
    pendingReads.current.clear();
    if (readTimer.current !== null) window.clearTimeout(readTimer.current);
    readTimer.current = null;
    // Parked context-panel drafts survive collapsing the
    // panel in the same room, but a room switch discards
    // them: a draft written for the previous room must
    // not resurface there on return (round 1114).
    contextPanelDrafts.clear();
    setShowHighlights(false);
    // Same for the notifications panel: it is a floating overlay
    // opened in the previous room, and a direct sidebar switch
    // otherwise leaves it floating over the new room.
    setShowNotifications(false);
    // Same for the room dialogs (rename / invite / agent / share
    // links): they read the current gid at submit time, so one
    // opened in the previous room that survives a switch (a
    // keyboard user can tab past the modal overlay to the
    // sidebar — there is no focus trap) would act on this room
    // with the previous room's form.
    setDialog(null);
    setShareLinksOpen(false);
    setRenameRoomOpen(false);
    // Same for the DM and create-room dialogs (round 1160):
    // a DM opened from the previous room's member list
    // otherwise floats over the new room with a stale
    // target snapshot, and a half-typed create-room form
    // survives the switch too.
    setDirectTarget(null);
    setCreateRoomOpen(false);
    // Drop the previous room's pinned/saved lists too: reopening
    // Highlights in the new room before its load lands otherwise
    // renders the old room's lists as this room's own.
    setHighlights({ pinned: [], saved: [] });
    setShowRoomMenu(false);
    // The quick-suggestions tray is transient composer state like
    // the search row: leaving to the room list already closes it
    // with every overlay, but a direct room-to-room switch (a
    // notification jump, a sidebar click) kept it pinned open in
    // the next room showing the previous room's chips until the
    // refresh landed. Close it and drop the stale list; the
    // refresh on entry repopulates it for this room.
    setShowTray(false);
    setTrayPinned(false);
    setSuggestions([]);
    // Same for the room context: until this room's refresh
    // lands, the header strip, context panel and mention list
    // otherwise render the previous room's members, helpers,
    // memories and polls as this room's own.
    setCtx({ members: [], agents: [], memories: [], decisions: [], actions: [], polls: [] });
    // Fresh room, fresh scroll state: drop the previous room's messages so
    // the entry jump below can never compute against stale content.
    messagesGidRef.current = "";
    setMessages([]);
    setUnread(null);
    setStuckBoth(true);
    lastMarkedIdRef.current = null;
    lastSeenIdRef.current = null;
    entryJumpDoneRef.current = false;
    lastBottomTopRef.current = 0;
  }, [gid]);
  const isNearBottom = () => {
    const area = messageScroll.current;
    if (!area) return true;
    return area.scrollHeight - area.scrollTop - area.clientHeight < 120;
  };
  const scrollToBottom = () => {
    const area = messageScroll.current;
    if (!area) return;
    area.scrollTo({ top: area.scrollHeight, behavior: "auto" });
    // behavior:"auto" moves scrollTop synchronously, so this is the new
    // bottom position; the follow effect reads it to tell a view the
    // user moved up from one that content growth pushed away from the
    // bottom.
    lastBottomTopRef.current = area.scrollTop;
  };
  // Mark the room read only once per newest message, and only when the
  // user is actually at the bottom looking at it. Reading history must
  // not advance the marker, or "where you left" would have nothing to
  // jump back to. And nothing may mark before the entry jump has decided:
  // an entry mark racing the read-state fetch would move the boundary
  // past the very messages the jump is supposed to land on.
  const maybeMarkRead = () => {
    if (!gid || !token) return;
    if (!entryJumpDoneRef.current) return;
    const list = messagesRef.current;
    if (!list.length) return;
    const last = list[list.length - 1];
    if (last.id === lastMarkedIdRef.current) return;
    lastMarkedIdRef.current = last.id;
    void call(`/groups/${gid}/read`, token, { method: "POST" }).then(() =>
      setGroups((old) => old.map((group) => group.id === gid ? { ...group, unread_count: 0 } : group)),
    ).catch(() => {});
  };
  const catchUp = () => { setUnread(null); maybeMarkRead(); };
  const handleScroll = () => {
    if (suppressScrollRef.current) { suppressScrollRef.current = false; return; }
    const near = isNearBottom();
    setStuckBoth((prev) => (prev === near ? prev : near));
    if (near) catchUp();
  };
  const refresh = async () => {
    const initial = refreshParams.current;
    if (!initial.gid || !initial.token) return;
    if (refreshInFlight.current) {
      refreshQueued.current = true;
      return;
    }
    refreshInFlight.current = true;
    const request = refreshParams.current;
    const requestContextVersion = contextVersion.current;
    // The token guard below cannot tell accounts apart (it is
    // the literal "cookie" for all of them), so a refresh in
    // flight at sign-out needs the session generation too
    // (round 1136).
    const gen = sessionGenRef.current;
    try {
      const [m, c, s, receipts] = await Promise.all([
        call(
          `/groups/${request.gid}/messages${request.search ? `?q=${encodeURIComponent(request.search)}` : ""}`,
          request.token,
        ),
        call(`/groups/${request.gid}/context`, request.token),
        call(`/groups/${request.gid}/suggestions`, request.token),
        call(`/groups/${request.gid}/read-receipts`, request.token),
      ]);
      const latest = refreshParams.current;
      if (
        gen !== sessionGenRef.current ||
        request.gid !== latest.gid ||
        request.token !== latest.token ||
        request.search !== latest.search ||
        requestContextVersion !== contextVersion.current
      ) {
        refreshQueued.current = true;
        return;
      }
      messagesGidRef.current = request.gid;
      setMessages(m);
      setReadReceipts(Object.fromEntries((receipts.message_ids || []).map((id: string) => [id, true])));
      // Rebuild a Thinking card the client never saw: the server only
      // broadcasts agent.started once, so a member who reconnected or
      // joined mid-run has no run entry at all — and the 2s poll is
      // the only channel left (round 999 root cause, 1056; product
      // fix, 1057). Only add what is missing: an existing entry
      // (Generating / Failed / Quiet) is never overwritten, and a run
      // the user stopped while its message was still sending is never
      // resurrected (same guard as the agent.started handler). The
      // rebuilt card attaches under the latest human message, like a
      // fresh agent.started, and the prune above still clears it once
      // the agent's reply lands.
      const activeRuns = Array.isArray((c as Obj).active_runs) ? (c as Obj).active_runs : [];
      const humans = (m as Obj[]).filter((message: Obj) => message.sender_type === "human");
      const anchorId = humans.length ? humans[humans.length - 1].id : undefined;
      const rebuildAt = Date.now();
      setRuns((current) => {
        const next = { ...current };
        for (const [agentId, run] of Object.entries(current)) {
          if (
            run.gid === request.gid &&
            run.startedAt &&
            m.some(
              (message: Obj) =>
                message.sender_type === "agent" &&
                message.sender_id === agentId &&
                parseServerTime(message.created_at) >= run.startedAt!,
            )
          )
            delete next[agentId];
        }
        for (const active of activeRuns) {
          const agentId = (active as Obj)?.agent_id;
          if (!agentId || stoppedWhileSendingRef.current[agentId]) continue;
          // A Generating entry from another room yields to this
          // room's active run (the record is keyed by agent only);
          // returning to that room rebuilds its card the same way.
          if (next[agentId] && !(next[agentId].status === "Generating" && next[agentId].gid !== request.gid)) continue;
          next[agentId] = { status: "Generating", content: "", startedAt: rebuildAt, messageId: anchorId, gid: request.gid };
        }
        return next;
      });
      setCtx(c);
      setSuggestions(s);
      // The server answered, so it is reachable again: flush anything
      // queued while it was down, and clear a stale network-failure
      // banner (a "Failed to fetch" that no longer applies). Any other
      // error text is left alone. The offline-saved confirmation stays
      // while anything is still queued: a poll that started before the
      // outage can land after the send queued a message and would
      // otherwise clear the confirmation before it was ever seen
      // (CI #263 round5:1349); it clears on the next refresh once the
      // queue has actually flushed.
      void flushOffline().then((sent) => { if (sent) void refresh(); });
      let queuedOffline = false;
      try { const p = JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"); queuedOffline = Array.isArray(p) && p.length > 0; } catch { queuedOffline = false; }
      setError((cur) => (cur === "Failed to fetch" || cur === WS_INTERRUPTED_EN || cur === WS_INTERRUPTED_ZH || ((cur === OFFLINE_SAVED_EN || cur === OFFLINE_SAVED_ZH) && !queuedOffline) ? "" : cur));
    } catch (e) {
      if (gen === sessionGenRef.current && navigator.onLine) failUnlessPriority(e);
    } finally {
      refreshInFlight.current = false;
      if (refreshQueued.current) {
        refreshQueued.current = false;
        void refresh();
      }
    }
  };
  // Suggestions are computed from the latest message, so a tray opened
  // right after sending a question would otherwise show the pre-send
  // list (no answer chip) until the 2s poll runs. Deliberate tray opens
  // re-fetch them on the spot.
  const loadSuggestions = () => {
    if (!gid || !token) return;
    const forGid = gid;
    const gen = sessionGenRef.current;
    void call(`/groups/${forGid}/suggestions`, token).then((s) => {
      // A fetch that lands after a room switch must not install
      // the previous room's chips in the new room, nor the
      // previous account's chips after sign-out (round 1136).
      if (gen === sessionGenRef.current && refreshParams.current.gid === forGid) setSuggestions(s);
    }).catch(() => {});
  };
  useEffect(() => {
    void refresh();
  }, [gid, token, search]);
  useEffect(() => {
    if (!gid) return;
    const interval = window.setInterval(() => void refresh(), 2_000);
    return () => window.clearInterval(interval);
  }, [gid, token, search]);
  // Follow new messages only while stuck at the bottom; when the user is
  // reading history, new arrivals (poll, WS, run cards) leave the view
  // exactly where it is. Before the entry jump, don't scroll or mark at
  // all: the jump owns the initial position.
  useEffect(() => {
    if (!stuckRef.current) return;
    // Live position check: a programmatic scroll moves scrollTop
    // synchronously, but the scroll event that clears `stuck` is
    // dispatched asynchronously. A poll tick landing in that window
    // would otherwise yank the view back to the bottom (CI #275,
    // round3:173). But "not near the bottom" alone is not proof the
    // user left: when new messages append below a view that was at
    // the bottom, scrollTop stays put while the content grows, so the
    // gap opens without any scroll at all — and the plain guard
    // deadlocked the follow at the top of a fresh room, failing
    // notifications:547 in CI #281/#282 (and 3/3 locally). The view
    // moved up only if scrollTop dropped below where the bottom last
    // was: then don't follow; otherwise the gap is content growth,
    // so follow.
    const area = messageScroll.current;
    if (area && !isNearBottom() && area.scrollTop < lastBottomTopRef.current) return;
    if (!entryJumpDoneRef.current) return;
    scrollToBottom();
    maybeMarkRead();
  }, [messages, runs, stuck]);
  // "Where you left": on first load of a room, jump to the first message
  // from someone else that arrived after the entry read marker, and leave
  // a divider above it. No marker (never read) or nothing newer means
  // start at the bottom, as before.
  useEffect(() => {
    if (entryJumpDoneRef.current) return;
    if (!messages.length || !me) return;
    if (search) return;
    if (entryReadAtRef.current === undefined) return;
    entryJumpDoneRef.current = true;
    const boundary = entryReadAtRef.current;
    if (!boundary) { scrollToBottom(); setStuckBoth(true); maybeMarkRead(); return; }
    const bt = parseServerTime(boundary);
    const unreadOthers = messages.filter((m) => m.sender_id !== me.id && parseServerTime(m.created_at) > bt);
    if (!unreadOthers.length) { scrollToBottom(); setStuckBoth(true); maybeMarkRead(); return; }
    const first = unreadOthers[0];
    setUnread({ firstId: first.id, count: unreadOthers.length, jump: true });
    setStuckBoth(false);
  }, [messages, me, search]);
  useEffect(() => {
    if (!unread) return;
    // Live arrivals set jump: false and must not yank the view; only the
    // entry jump scrolls to the divider.
    if (unread.jump === false) return;
    suppressScrollRef.current = true;
    document.querySelector("[data-unread-divider]")?.scrollIntoView({ behavior: "auto", block: "start" });
    window.setTimeout(() => { suppressScrollRef.current = false; }, 1000);
  }, [unread]);
  // Notification click: scroll to the notified message once it is
  // rendered. Same-room clicks land immediately; cross-room clicks wait
  // for the new room's messages. The entry divider is cleared so it
  // cannot yank the view back after this jump, and a target that never
  // renders (outside the newest-500 window, or a search filter) expires
  // after 10s instead of scrolling later by surprise.
  useEffect(() => {
    if (!notifScrollTarget) return;
    if (gid !== notifScrollTarget.gid) { setNotifScrollTarget(null); return; }
    const el = document.querySelector(`[data-message-id="${notifScrollTarget.messageId}"]`);
    if (!el) {
      if (Date.now() - notifScrollTarget.at > 10000) setNotifScrollTarget(null);
      return;
    }
    setNotifScrollTarget(null);
    setUnread(null);
    setStuckBoth(false);
    // Instant, not smooth: a smooth scroll fires scroll events while the
    // view is still within 120px of the bottom, and handleScroll sets
    // stuck back to true — then the 2s poll's follow effect calls
    // scrollToBottom and cancels the animation, pinning the view at the
    // bottom. The entry jump uses the same auto + suppress pattern.
    suppressScrollRef.current = true;
    el.scrollIntoView({ behavior: "auto", block: "center" });
  }, [notifScrollTarget, messages, gid]);
  // Highlight click: same instant + suppress pattern as the notification
  // scroll. The old smooth scroll was cancelled by the 2s poll's follow
  // effect whenever a poll landed in the first ~200ms of the animation
  // (stuck was still true, so scrollToBottom fired before the first
  // frame), pinning the view at the bottom on ~8% of clicks.
  const jumpToMessage = (id: string) => {
    setShowHighlights(false);
    setUnread(null);
    setStuckBoth(false);
    suppressScrollRef.current = true;
    document.querySelector(`[data-message-id="${id}"]`)?.scrollIntoView({ behavior: "auto", block: "center" });
  };
  // Search result click: leave the filtered view and scroll to the
  // message in the full list. Reuses the notification-scroll target so
  // the jump waits for the unfiltered list to load; a message outside
  // the newest-500 window expires after 10s, like a notification click.
  const exitSearchAndJump = (id: string) => {
    setSearch("");
    setShowMobileSearch(false);
    setNotifScrollTarget({ gid, messageId: id, at: Date.now() });
  };
  // Live unread divider: while the user reads history (not stuck), new
  // messages from others get a divider where they start, without yanking
  // the view (jump: false skips the entry scroll-into-view above).
  // While stuck at the bottom the boundary just advances to the latest
  // message, since those are read immediately.
  useEffect(() => {
    if (!entryJumpDoneRef.current) return;
    if (!messages.length) return;
    if (stuckRef.current) {
      lastSeenIdRef.current = messages[messages.length - 1].id;
      return;
    }
    const boundary = lastSeenIdRef.current;
    if (!boundary) return;
    const idx = messages.findIndex((m) => m.id === boundary);
    const after = idx === -1 ? messages : messages.slice(idx + 1);
    const newOthers = after.filter((m) => m.sender_id !== me?.id);
    if (!newOthers.length) return;
    setUnread((prev) =>
      prev && prev.firstId === newOthers[0].id
        ? (prev.count === newOthers.length ? prev : { ...prev, count: newOthers.length })
        : { firstId: newOthers[0].id, count: newOthers.length, jump: false },
    );
  }, [messages, me]);
  // Realtime socket lifecycle: the effect re-runs when wsNonce changes,
  // which is how a dropped socket reconnects. wsClosedByUsRef tells the
  // close handler the socket was closed on purpose (room change,
  // unmount), so it must not schedule a reconnect for that one.
  const [wsNonce, setWsNonce] = useState(0);
  const wsClosedByUsRef = useRef(false);
  const wsRetryRef = useRef(0);
  const wsRetryTimerRef = useRef<number | null>(null);
  const lastPongRef = useRef(Date.now());
  useEffect(() => {
    if (!gid || !token) return;
    wsClosedByUsRef.current = false;
    const ws = new WebSocket(
      `${API.replace("http", "ws")}/ws/groups/${gid}`,
    );
    ws.onopen = () => {
      wsRetryRef.current = 0;
      lastPongRef.current = Date.now();
      // A reconnected socket clears the banner the disconnect set; any
      // other error text (e.g. a failed action) is left alone.
      setError((cur) => (cur === WS_INTERRUPTED_EN || cur === WS_INTERRUPTED_ZH ? "" : cur));
      // The backend's first-frame auth takes the token field only for
      // type "auth", and falls back to the cr_session cookie otherwise.
      // This app authenticates with cookies (token state is literally
      // "cookie"), so sending {type:"auth"} with no token always failed
      // auth with 401 and silently killed realtime: no agent.started /
      // agent.error ever reached the client, which is why failures only
      // ever surfaced via the 180s frontend timeout. Send a non-auth
      // first frame for cookie sessions so the backend uses the cookie;
      // keep the token frame for the (currently unused) JWT case.
      ws.send(JSON.stringify(token === "cookie" ? { type: "hello" } : { type: "auth", token }));
    };
    ws.onmessage = (e) => {
      const v = JSON.parse(e.data);
      // Heartbeat reply: the server answers a literal "ping" with
      // {"type":"pong"} (round 9 round 4).
      if (v.type === "pong") { lastPongRef.current = Date.now(); return; }
      if (v.type === "message")
        setMessages((old) =>
          old.some((x) => x.id === v.data.id) ? old : [...old, v.data],
        );
      // No read-marking here: marking on arrival would clear "where you
      // left" for a user reading history. The stuck scroll effect marks
      // read only once the messages are actually at the bottom in view.
      const mentionedMe = typeof v.data?.content === "string" && me?.display_name && v.data.content.toLowerCase().includes(`@${me.display_name.toLowerCase()}`);
      if (v.type === "message" && document.visibilityState === "hidden" && v.data.sender_id !== me?.id && "Notification" in window && Notification.permission === "granted" && !isQuietTime(notificationPrefs.current) && (mentionedMe ? notificationPrefs.current.notify_mentions !== false : notificationPrefs.current.notify_messages !== false))
        new Notification("Hearthroom", { body: "You have a new room message.", tag: `hearthroom-${gid}` });
      if (v.type === "message.updated")
        setMessages((old) => old.map((x) => (x.id === v.data.id ? v.data : x)));
      if (v.type === "message.deleted")
        setMessages((old) => old.filter((x) => x.id !== v.id));
      if (v.type === "agent.started") {
        // A run stopped while its message was still in flight: the
        // generation only just started, so cancel it again instead of
        // resurrecting the card.
        if (stoppedWhileSendingRef.current[v.agent_id]) {
          void call(`/groups/${gid}/generations/${v.agent_id}`, token, { method: "DELETE" }).catch(() => {});
          return;
        }
        // Attach this run under the message it is replying to, so the
        // pill sits under that message instead of above the composer.
        // A run that already knows its message (fresh @ send, set when
        // its POST returned) keeps it; a queued run takes its own @
        // message from the pending queue; a proactive run takes the
        // latest human message, which is what triggered it.
        const prevEntry = runsRef.current[v.agent_id];
        const prev = prevEntry && prevEntry.gid === gid ? prevEntry : undefined;
        let messageId = prev?.messageId;
        if (!messageId) {
          const queued = pendingMentionsRef.current[v.agent_id];
          if (queued?.length) messageId = queued.shift();
          else {
            const humans = messagesRef.current.filter((m: Obj) => m.sender_type === "human");
            messageId = humans.length ? humans[humans.length - 1].id : undefined;
          }
        }
        setRuns((x) => ({
          ...x,
          [v.agent_id]: {
            status: "Generating",
            content: x[v.agent_id]?.content || "",
            startedAt: x[v.agent_id]?.startedAt || Date.now(),
            trigger: v.trigger || x[v.agent_id]?.trigger,
            messageId: messageId || prev?.messageId,
            gid,
          },
        }));
      }
      if (v.type === "agent.chunk" && !stoppedWhileSendingRef.current[v.agent_id])
        setRuns((x) => ({
          ...x,
          [v.agent_id]: {
            status: "Generating",
            content: v.content,
            startedAt: x[v.agent_id]?.startedAt || Date.now(),
            trigger: v.trigger || x[v.agent_id]?.trigger,
            messageId: x[v.agent_id]?.messageId,
            gid,
          },
        }));
      if (v.type === "agent.noop") {
        setRuns((x) => ({
          ...x,
          [v.agent_id]: {
            status: "Quiet",
            content: "",
            startedAt: x[v.agent_id]?.startedAt || Date.now(),
            trigger: v.trigger || "proactive",
            messageId: x[v.agent_id]?.messageId,
            gid: x[v.agent_id]?.gid || gid,
          },
        }));
        window.setTimeout(() =>
          setRuns((current) => {
            if (current[v.agent_id]?.status !== "Quiet") return current;
            const next = { ...current };
            delete next[v.agent_id];
            return next;
          }), 8_000);
      }
      if (v.type === "agent.stopped") {
        // Do not clear a stop-while-sending flag while that send is
        // still in flight: the first DELETE (issued when the user hit
        // Stop) always emits agent.cancelled even with no server task,
        // and that event would wipe the flag before the POST lands and
        // the re-cancel can fire. Only a terminal event for a
        // generation with no send in flight may clear it.
        if (!pendingSendRef.current[v.agent_id]) delete stoppedWhileSendingRef.current[v.agent_id];
        setRuns((x) => {
          if (x[v.agent_id]?.status !== "Generating") return x;
          const n = { ...x };
          delete n[v.agent_id];
          return n;
        });
      }
      // A stopped run leaves no card behind: the user asked for it to be
      // gone, not for a permanent "Stopped" card (unlike Failed, which
      // keeps its Retry button, and Quiet, which fades after 8s).
      if (v.type === "agent.cancelled") {
        // Same guard as agent.stopped: a no-op DELETE's own
        // agent.cancelled must not wipe a stop-while-sending flag whose
        // POST has not landed yet.
        if (!pendingSendRef.current[v.agent_id]) delete stoppedWhileSendingRef.current[v.agent_id];
        setRuns((x) => {
          if (!x[v.agent_id]) return x;
          const n = { ...x };
          delete n[v.agent_id];
          return n;
        });
      }
      if (v.type === "agent.error") {
        if (!pendingSendRef.current[v.agent_id]) delete stoppedWhileSendingRef.current[v.agent_id];
        // Keep startedAt: the 180s fallback keeps it (spread), so a
        // run that fails here used to lose its start timestamp while a
        // timed-out one kept it — the Failed card's clock flickered
        // between retries (round 9 round 6).
        setRuns((x) => ({
          ...x,
          [v.agent_id]: { status: "Failed", content: "", error: v.error, startedAt: x[v.agent_id]?.startedAt, messageId: x[v.agent_id]?.messageId, gid: x[v.agent_id]?.gid || gid },
        }));
      }
    };
    ws.onerror = () =>
      // Don't clobber the offline-saved confirmation (round 9 round 7):
      // it is the user's own action confirmation and outlives the socket.
      setError((cur) => (cur === OFFLINE_SAVED_EN || cur === OFFLINE_SAVED_ZH ? cur : (languageRef.current === "zh" ? WS_INTERRUPTED_ZH : WS_INTERRUPTED_EN)));
    // The disconnect path, shared by onclose and the heartbeat: show
    // the banner and schedule a reconnect (with the 10-try cap).
    // Idempotent per socket — the heartbeat and a late close event
    // for the same dead socket must not schedule two reconnects.
    let disconnectHandled = false;
    const handleDisconnect = () => {
      if (disconnectHandled || wsClosedByUsRef.current) return;
      disconnectHandled = true;
      // Same guard as ws.onerror: keep the offline-saved confirmation.
      setError((cur) => (cur === OFFLINE_SAVED_EN || cur === OFFLINE_SAVED_ZH ? cur : (languageRef.current === "zh" ? WS_INTERRUPTED_ZH : WS_INTERRUPTED_EN)));
      // Give up after 10 tries (~5 minutes of backoff) and leave the
      // banner up, instead of retrying forever against a dead session.
      if (wsRetryRef.current >= 10) return;
      const delay = Math.min(30000, 3000 * 2 ** wsRetryRef.current);
      wsRetryRef.current += 1;
      wsRetryTimerRef.current = window.setTimeout(() => setWsNonce((n) => n + 1), delay);
    };
    ws.onclose = (e) => {
      // A mid-session drop fires close, not error (e.g. close 1012 when
      // the server restarts) — without this handler the banner above
      // never appeared and nothing ever reconnected: realtime silently
      // died and only the 2s REST poll kept the room alive.
      // The server closes every socket with 1008 when a room is deleted;
      // reconnecting there would hammer a room that no longer exists.
      if (wsClosedByUsRef.current || e.code === 1008) return;
      handleDisconnect();
    };
    // Heartbeat: a socket can die without firing close/error — the
    // network drops but TCP stays half-open, and context.setOffline
    // leaves an established socket open for 60s+ with no signal, so
    // the room silently stops receiving live messages. Ping every 30s
    // (the server already answers a literal "ping" with a pong) and
    // drive the disconnect path when no pong arrives within 45s.
    // NOTE: closing the socket is not enough on its own — over a dead
    // network ws.close() leaves readyState stuck at CLOSING (2) and
    // the close event never arrives (round 9 round 4 probe: stuck
    // 85s+), so the banner + reconnect must be driven here directly
    // instead of waiting for onclose.
    const heartbeat = window.setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - lastPongRef.current > 45_000) {
        try { ws.close(); } catch { /* already closing */ }
        handleDisconnect();
        return;
      }
      try { ws.send("ping"); } catch { try { ws.close(); } catch { /* already closing */ } handleDisconnect(); }
    }, 30_000);
    return () => {
      wsClosedByUsRef.current = true;
      window.clearInterval(heartbeat);
      if (wsRetryTimerRef.current) { window.clearTimeout(wsRetryTimerRef.current); wsRetryTimerRef.current = null; }
      ws.close();
    };
  }, [gid, token, me, wsNonce]);
  useEffect(() => {
    if (!gid || !("Notification" in window) || Notification.permission !== "granted") return;
    const timers=(ctx.events || []).map((event: Obj) => {
      const fireAt=parseServerTime(event.starts_at) - Number(event.reminder_minutes || 0) * 60_000;
      const delay=fireAt-Date.now();
      if (delay <= 0 || delay > 2_147_000_000) return null;
      return window.setTimeout(() => new Notification("Hearthroom", { body: language === "zh" ? `活动提醒：${event.title}` : `Event reminder: ${event.title}`, tag: `hearthroom-event-${event.id}` }), delay);
    }).filter(Boolean) as number[];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [gid, ctx.events, language]);
  function fail(e: any) {
    if (signingOutRef.current) return;
    setError(e instanceof Error ? e.message : String(e));
  }
  // Poll failures (2s refresh, 10s groups, 15s notifications) must not
  // clobber a priority banner (round 9 round 7): a failing poll's generic
  // "Failed to fetch" adds nothing on top of the WS-interrupted state or
  // the offline-saved confirmation, and overwriting them made the banner
  // flap between three texts during an outage.
  function failIfCurrent(gen: number) { return (e: any) => { if (gen === sessionGenRef.current) fail(e); }; }
  function failUnlessPriority(e: any) {
    if (signingOutRef.current) return;
    const msg = e instanceof Error ? e.message : String(e);
    setError((cur) => (isPriorityBanner(cur) ? cur : msg));
  }
  async function auth(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (authSubmittingRef.current) return;
    authSubmittingRef.current = true;
    const f = new FormData(e.currentTarget);
    try {
      setError(""); setAuthNotice(""); signingOutRef.current = false;
      const v = await call(registering ? "/auth/register" : "/auth/login", "", {
        method: "POST",
        body: JSON.stringify({
          email: f.get("email"),
          password: f.get("password"),
          ...(registering ? { display_name: f.get("name"), invite_token: inviteToken || null, accept_terms: f.get("accept_terms") === "on" } : {}),
        }),
      });
      if (v.verification_required) {
        setAuthNotice(language === "zh" ? "验证邮件已发送。验证邮箱后即可登录。" : "Check your email to verify your account, then sign in.");
        setInviteToken("");
        setInviteEmail("");
        setRegistering(false);
        return;
      }
      // Accept the invitation after registration too: in open mode the
      // backend skips the invite branch at register time, so without
      // this the new member never joins the room. In invite_only mode
      // registration already consumed the token (and joined them), so
      // the accept 403s there — tolerated, the membership exists.
      if (inviteToken) {
        if (registering) {
          try {
            await call("/groups/invites/accept","cookie",{method:"POST",body:JSON.stringify({invite_token:inviteToken})});
          } catch (e) {
            // An expired/invalid token in open mode leaves the new user
            // logged in with no rooms and no explanation (round 9 round
            // 5): the accept is the only join path there. Tell them —
            // but only when they truly have no rooms (in invite_only
            // mode the 403 just means registration already joined
            // them). If the rooms check itself fails, stay silent
            // rather than risk a false alarm.
            const groups = await call("/groups","cookie").catch(() => null);
            if (groups && !groups.length) fail(e);
          }
        }
        else await call("/groups/invites/accept","cookie",{method:"POST",body:JSON.stringify({invite_token:inviteToken})});
      }
      localStorage.removeItem("cr_user");
      localStorage.removeItem("cr_access_token");
      setToken("cookie");
      setMe(v.user);
      setInviteToken("");
      setInviteEmail("");
      // The reset prefill is single-use: left in state, Auth
      // remounting at sign-out writes the password back into
      // the form for whoever picks up the browser (round 1165).
      setPrefillPassword("");
    } catch (e) {
      fail(e);
    } finally {
      authSubmittingRef.current = false;
    }
  }
  async function send(e?: FormEvent, override?: string) {
    e?.preventDefault();
    let content = (override ?? composer.current?.value ?? text).trim();
    if (!content || !gid) return;
    // Sending closes the suggestion tray: it is an overlay above the
    // composer and would otherwise cover the run card's Stop button for
    // the @-mention just sent. (runActive also gates it from reopening
    // while the generation runs.)
    setShowTray(false);
    setTrayPinned(false);
    // What the user actually typed, before the reply quote is prepended
    // below. The clear guard must compare against this, not the final
    // content: for a reply the final content carries the quote prefix,
    // so comparing against it would never clear the composer and the
    // typed reply would linger and confuse later lookups.
    const typed = content;
    if (reply)
      content = `> Replying to ${nameOf(reply)}: ${reply.content.slice(0, 160)}\n\n${content}`;
    // Pin the sending room: the user can switch rooms while the
    // POST is in flight, and every completion side effect below
    // (appending the message, clearing the composer / chip /
    // parked draft, the busy flag) belongs to this room, not to
    // whichever room is on screen when the POST lands.
    const sendGid = gid;
    // Session generation at send time: a POST still in flight
    // at sign-out must not retry, queue, banner, or clear the
    // composer under whoever signs in next on this browser —
    // the cookie token would auth the retry as them (round
    // 1134, the DM send's round 1133 guard).
    const gen = sessionGenRef.current;
    const onScreen = () => refreshParams.current.gid === sendGid;
    if (editing) {
      const editId = editing.id;
      const queued = editSaveQueueRef.current.get(editId);
      if (queued && queued.bodyKey === content) return;
      const prev = queued?.promise || Promise.resolve();
      const next = prev.then(async () => {
        try {
          await call(`/groups/${sendGid}/messages/${editId}`, token, {
            method: "PATCH",
            body: JSON.stringify({ content }),
          });
          delete editDraftsRef.current[editId];
          if (gen !== sessionGenRef.current) return;
          if (onScreen()) {
            if (editSaveQueueRef.current.get(editId)?.bodyKey === content)
              setEditing((current) => (current?.id === editId ? null : current));
            setText((current) => (current.trim() === typed ? "" : current));
          }
        } catch (e) {
          if (gen === sessionGenRef.current) fail(e);
        }
      });
      editSaveQueueRef.current.set(editId, { promise: next, bodyKey: content });
      void next.then(() => { if (editSaveQueueRef.current.get(editId)?.promise === next) editSaveQueueRef.current.delete(editId); });
      return;
    }
    if (sendInFlightRef.current[sendGid]) return;
    sendInFlightRef.current[sendGid] = true;
    setBusyRooms((current) => ({ ...current, [sendGid]: true }));
    // Agents @-mentioned by this send, and its client_request_id: the
    // stop-while-sending bookkeeping in the catch below needs both after
    // the POST settles.
    let invoked: Obj[] = [];
    let requestId = "";
    let postLanded = false;
    let startedAt = 0;
    try {
      invoked = (ctx.agents || []).filter((agent: Obj) =>
        new RegExp(`@${agent.name}\\b`, "i").test(content),
      );
      startedAt = Date.now();
      if (invoked.length) {
        setRuns((current) => ({
          ...current,
          // Do not overwrite a run that is already Generating for
          // this agent: a second @ while it runs is queued behind
          // the current run, and resetting startedAt here would move
          // the pill (and its elapsed time) to the queued message
          // while the first run is still going.
          ...Object.fromEntries(
            invoked
              .filter((agent: Obj) => current[agent.id]?.status !== "Generating" || current[agent.id]?.gid !== sendGid)
              .map((agent: Obj) => [
                agent.id,
                {
                  status: "Generating",
                  content:
                    agent.provider === "ollama"
                      ? "Running locally on CPU — this can take 20–60 seconds."
                      : "Waiting for the provider…",
                  startedAt,
                  gid: sendGid,
                },
              ]),
          ),
        }));
      }
      requestId = crypto.randomUUID();
      invoked.forEach((agent: Obj) => { pendingSendRef.current[agent.id] = requestId; });
      const postBody = {
        method: "POST",
        body: JSON.stringify({
          content,
          client_request_id: requestId,
          attachment_id: attachment?.id || null,
          reply_to_id: reply?.id || null,
        }),
      };
      let sent;
      try {
        sent = await call(`/groups/${gid}/messages`, token, postBody);
      } catch (e) {
        // A 5xx may mean the message never landed (e.g. a transient
        // pool timeout under load). Retrying once with the same
        // client_request_id is safe: the server dedupes on
        // (group, sender, client_request_id), so a first attempt that
        // did land returns the same message instead of duplicating it.
        if ((e as any)?.status >= 500 && gen === sessionGenRef.current) sent = await call(`/groups/${gid}/messages`, token, postBody);
        else throw e;
      }
      postLanded = true;
      if (gen !== sessionGenRef.current) {
        // Landed after sign-out: drop this send's run cards
        // and flags, but touch nothing of the next account's
        // view (no append, no composer clear, no generation
        // cancel authed as them).
        invoked.forEach((agent: Obj) => {
          delete pendingSendRef.current[agent.id];
          if (stoppedWhileSendingRef.current[agent.id] === requestId) delete stoppedWhileSendingRef.current[agent.id];
        });
        setRuns((current) => {
          const next = { ...current };
          invoked.forEach((agent: Obj) => { if (next[agent.id]?.startedAt === startedAt) delete next[agent.id]; });
          return next;
        });
        return;
      }
      // Append only if the sending room is still on screen: after
      // a mid-flight switch the list on screen is another room's,
      // and the sent message flashed into it until the next
      // refresh replaced the list. The sending room's own list
      // picks the message up from its refresh on return.
      if (onScreen()) {
        setMessages((old) =>
          old.some((message) => message.id === sent.id)
            ? old
            : [...old, sent],
        );
        // Your own send takes you to the bottom. Scroll directly here:
        // the stuck effect now also checks the live scroll position, so
        // it would skip the jump if you were reading history when you
        // sent. The message lands one render later, when the effect
        // re-runs it finishes the last message-height of the jump.
        setStuckBoth(true);
        scrollToBottom();
      }
      // Attach each invoked agent's run under this message. If the
      // agent was already running when this message was sent, this
      // message is queued behind the current run, so remember it for
      // the agent.started handler instead of overwriting the current
      // run's attachment.
      for (const agent of invoked) {
        delete pendingSendRef.current[agent.id];
        if (stoppedWhileSendingRef.current[agent.id] === requestId) {
          // The user stopped this run while its message was still on
          // its way: the POST has now created the generation
          // server-side (the handler starts it before responding), so
          // cancel it for real. The flag stays set until
          // agent.cancelled/stopped clears it, so a late agent.started
          // cannot resurrect the card.
          await call(`/groups/${gid}/generations/${agent.id}`, token, { method: "DELETE" }).catch(() => {});
          setRuns((current) => {
            if (!current[agent.id]) return current;
            const n = { ...current };
            delete n[agent.id];
            return n;
          });
          continue;
        }
        const existing = runsRef.current[agent.id];
        if (existing?.status === "Generating" && existing.startedAt !== startedAt) {
          const queue = pendingMentionsRef.current[agent.id] || [];
          queue.push(sent.id);
          pendingMentionsRef.current[agent.id] = queue;
        } else if (existing) {
          // This send's run: generation only starts now that the POST
          // has landed, so restart its 180s clock from here instead
          // of from the click (round 9 round 4: a slow POST used to
          // eat into the frontend's 180s and could fail the card
          // before the server's own 180s cap). The server caps every
          // generation at 180s, but a dead WebSocket would still leave
          // this card on Thinking forever, so the local fallback stays.
          const genStartedAt = Date.now();
          setRuns((current) => {
            // Do not resurrect a run that died between reading the
            // ref and applying this update (e.g. a fast generation
            // whose agent.stopped was processed in between): spreading
            // an undefined entry would create a status-less run and
            // crash RunCard on run.status.toLowerCase().
            if (!current[agent.id]) return current;
            return {
              ...current,
              [agent.id]: { ...current[agent.id], messageId: sent.id, startedAt: genStartedAt },
            };
          });
          window.setTimeout(() => {
            setRuns((current) => {
              const r = current[agent.id];
              if (!r || r.status !== "Generating" || r.startedAt !== genStartedAt) return current;
              return {
                ...current,
                [agent.id]: {
                  ...r,
                  status: "Failed",
                  error: language === "zh" ? "助手没有在规定时间内回复，请重试。" : "The helper did not respond in time. Try again.",
                },
              };
            });
          }, 180_000);
        }
      }
      // Only clear what this send owned: an earlier send completing
      // must not wipe a next message the user typed while it was in
      // flight (that is how a message sent while the agent was thinking
      // got swallowed: the first send's setText("") erased it, and the
      // second click then sent an empty composer). After a mid-flight
      // switch the composer on screen is another room's, so clear
      // the sending room's parked draft / chip instead — otherwise
      // both resurrect on return, the sent text back in the
      // composer and the sent file staged again.
      if (onScreen()) {
        setText((current) => (current.trim() === typed ? "" : current));
        setReply((current) => (current?.id === reply?.id ? null : current));
      }
      if ((draftsRef.current[sendGid] ?? "").trim() === typed) { draftsRef.current[sendGid] = ""; if (repliesRef.current[sendGid]?.id === reply?.id) repliesRef.current[sendGid] = null; }
      setAttachment((current) => (current?.id === attachment?.id ? null : current));
      if (attachmentsRef.current[sendGid]?.id === attachment?.id) attachmentsRef.current[sendGid] = null;
    } catch (e) {
      if (!postLanded) {
        // The POST never landed, so no generation will start for this
        // send: drop any stop-while-sending flags it left behind, or a
        // later run for the same agent would be suppressed.
        invoked.forEach((agent: Obj) => {
          delete pendingSendRef.current[agent.id];
          if (stoppedWhileSendingRef.current[agent.id] === requestId) delete stoppedWhileSendingRef.current[agent.id];
        });
        // The generation never started, so drop this send's run cards
        // too: the 180s fallback is only registered once the POST
        // lands, so without this a failed POST would leave the card on
        // Thinking forever (round 9 round 4). A later agent.started
        // (e.g. from a flushed offline message) recreates the card.
        setRuns((current) => {
          const next = { ...current };
          invoked.forEach((agent: Obj) => { if (next[agent.id]?.startedAt === startedAt) delete next[agent.id]; });
          return next;
        });
      }
      // Failed after sign-out: no offline queue entry and no
      // banner under the next account (round 1134).
      if (gen !== sessionGenRef.current) return;
      // Queue when the message never reached the server: the browser is
      // offline, or the request failed before any response (server down,
      // connection refused — fetch rejects with a TypeError). An HTTP
      // error is different: the server answered, so the message may
      // already be stored and re-sending could duplicate it. The
      // attachment rides along when it was uploaded before the outage.
      if (!editing && (!navigator.onLine || e instanceof TypeError)) {
        let pending: Obj[] = [];
        try { const parsed=JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"); pending=Array.isArray(parsed) ? parsed.slice(-99) : []; } catch { pending = []; }
        pending.push({ owner_id:me?.id, created_at:Date.now(), gid, payload: { content, client_request_id: crypto.randomUUID(), attachment_id: attachment?.id || null, reply_to_id: reply?.id || null } });
        localStorage.setItem("cr_offline_messages", JSON.stringify(pending));
        if (onScreen()) {
          setText((current) => (current.trim() === typed ? "" : current));
          setReply((current) => (current?.id === reply?.id ? null : current));
        }
        if ((draftsRef.current[sendGid] ?? "").trim() === typed) { draftsRef.current[sendGid] = ""; if (repliesRef.current[sendGid]?.id === reply?.id) repliesRef.current[sendGid] = null; }
        setError(language === "zh" ? OFFLINE_SAVED_ZH : OFFLINE_SAVED_EN);
      } else fail(e);
    } finally {
      sendInFlightRef.current[sendGid] = false;
      setBusyRooms((current) => ({ ...current, [sendGid]: false }));
    }
  }
  async function uploadAttachment(file: File, groupId: string = gid, setChip = true) {
    // groupId/setChip exist for the offline-voice flush (round 9 round
    // 8): a queued take is uploaded from a background flush, possibly
    // after the user switched rooms, and must not touch the composer's
    // upload state. Interactive uploads keep the defaults.
    if (setChip) setUploadingRooms((rooms) => ({ ...rooms, [groupId]: (rooms[groupId] || 0) + 1 }));
    const seq = setChip ? (uploadSeqRef.current[groupId] = (uploadSeqRef.current[groupId] || 0) + 1) : 0;
    const gen = sessionGenRef.current;
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("group_id", groupId);
      const response = await fetch(`${API}/attachments`, { method: "POST", credentials: "include", headers: { ...(token && token !== "cookie" ? { Authorization: `Bearer ${token}` } : {}) }, body: form });
      if (!response.ok) throw new Error((await response.json()).detail || "Upload failed");
      const uploaded=await response.json();
      // An upload still in flight at sign-out must not stage its
      // chip into the next account on the shared browser, even
      // in the same room (round 1129, same guard as the polls).
      if (setChip && gen === sessionGenRef.current && uploadSeqRef.current[groupId] === seq) {
        // The user may have switched rooms while this uploaded: the
        // chip belongs to the room it was staged for, so park it
        // there instead of surfacing it in the room now on screen.
        if (groupId === attachmentGidRef.current) setAttachment(uploaded);
        else attachmentsRef.current[groupId] = uploaded;
      }
      return uploaded;
    } finally { if (setChip) setUploadingRooms((rooms) => ({ ...rooms, [groupId]: Math.max(0, (rooms[groupId] || 1) - 1) })); }
  }
  async function loadAttachment(id: string) {
    const response = await fetch(`${API}/attachments/${id}`, { credentials: "include", headers: { ...(token && token !== "cookie" ? { Authorization: `Bearer ${token}` } : {}) } });
    if (!response.ok) throw new Error("Unable to play attachment");
    return URL.createObjectURL(await response.blob());
  }
  async function requestNotifications() {
    if (!("Notification" in window)) return setError("This browser does not support notifications.");
    const gen = sessionGenRef.current;
    const permission = await Notification.requestPermission();
    if (gen !== sessionGenRef.current) return;
    if (permission !== "granted") setError(t("notify.blocked"));
  }
  async function downloadAttachment(id: string) {
    // A dropped connection used to reject here with nothing catching
    // it (call sites use `void downloadAttachment(...)`), so a failed
    // download showed no banner at all (round 9 round 4).
    // The file name must come from the server's RFC 5987
    // Content-Disposition, not from a blob URL + `download` attribute:
    // Chromium drops a non-ASCII `download` value for blob URLs and
    // saves the file as "download" (round 9 round 4 probe). A HEAD
    // pre-check keeps the "Unable to download attachment" banner for
    // auth/404 failures; the real download is a plain anchor GET so
    // the server names the file.
    if (downloadSubmittingRef.current.has(id)) return;
    downloadSubmittingRef.current.add(id);
    const gen = sessionGenRef.current;
    try {
      const check = await fetch(`${API}/attachments/${id}`, { method: "HEAD", credentials: "include", headers: { ...(token && token !== "cookie" ? { Authorization: `Bearer ${token}` } : {}) } });
      if (gen !== sessionGenRef.current) return;
      if (!check.ok) return fail(new Error("Unable to download attachment"));
      const link = document.createElement("a");
      link.href = `${API}/attachments/${id}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (e) { if (gen === sessionGenRef.current) fail(e); }
    finally { downloadSubmittingRef.current.delete(id); }
  }
  async function translateMessage(text: string) {
    const agent = (ctx.agents || []).find((x: Obj) => x.provider !== "mock");
    if (!agent) throw new Error(language === "zh" ? "翻译需要 Ollama 或云端 AI 助手；免费的演示助手不支持翻译。" : "Translation needs Ollama or a cloud AI helper; the free demo helper cannot translate.");
    const result = await call(`/groups/${gid}/translate`, token, { method: "POST", body: JSON.stringify({ text, target_language: language === "zh" ? "English" : "Chinese", agent_id: agent.id }) });
    return result.translation;
  }
  async function requestSummary() {
    if (summaryLoading) return;
    const requestGid = gid;
    const gen = sessionGenRef.current;
    setSummaryLoadingRooms((prev) => ({ ...prev, [requestGid]: true }));
    try {
      const result = await call(`/groups/${requestGid}/summary`, token, { method: "POST" });
      if (gen !== sessionGenRef.current) return;
      if (requestGid === summaryGidRef.current) setSummary(result.summary);
      else summariesRef.current[requestGid] = { summary: result.summary, quietSummary: summariesRef.current[requestGid]?.quietSummary ?? "" };
    } catch (e) { if (gen === sessionGenRef.current) fail(e); } finally { if (gen === sessionGenRef.current) setSummaryLoadingRooms((prev) => ({ ...prev, [requestGid]: false })); }
  }
  async function requestQuietSummary() {
    if (quietSummaryLoading) return;
    const requestGid = gid;
    const gen = sessionGenRef.current;
    setQuietSummaryLoadingRooms((prev) => ({ ...prev, [requestGid]: true }));
    try {
      const result = await call(`/groups/${requestGid}/quiet-summary`, token, { method: "POST" });
      if (gen !== sessionGenRef.current) return;
      if (requestGid === summaryGidRef.current) setQuietSummary(result.summary);
      else summariesRef.current[requestGid] = { summary: summariesRef.current[requestGid]?.summary ?? "", quietSummary: result.summary };
    } catch (e) { if (gen === sessionGenRef.current) fail(e); } finally { if (gen === sessionGenRef.current) setQuietSummaryLoadingRooms((prev) => ({ ...prev, [requestGid]: false })); }
  }
  async function requestDigest(period: "day" | "week" = "day", fromPoll = false) {
    // The digest card belongs to the room it was requested for,
    // like the summary cards: install the result only if that
    // room is still on screen, or Alpha's digest lands in Beta
    // as Beta's own until the 2s poll refetch replaces it.
    if (digestSubmittingRef.current) {
      if (!fromPoll && digestInFlightPeriodRef.current !== period) digestQueuedPeriodRef.current = period;
      return;
    }
    digestSubmittingRef.current = true;
    digestInFlightPeriodRef.current = period;
    const requestGid = gid;
    const gen = sessionGenRef.current;
    try {
      const result = await call(`/groups/${requestGid}/digest?period=${period}`, token);
      if (gen === sessionGenRef.current && requestGid === summaryGidRef.current) setDigest(result);
    } catch (e) { if (gen === sessionGenRef.current && requestGid === summaryGidRef.current) fail(e); } finally {
      digestSubmittingRef.current = false;
      digestInFlightPeriodRef.current = null;
      const queued = digestQueuedPeriodRef.current;
      digestQueuedPeriodRef.current = null;
      if (queued && queued !== period && gen === sessionGenRef.current && requestGid === summaryGidRef.current) void requestDigest(queued);
    }
  }
  // A voice take belongs to the room where recording started, like
  // the draft and the staged attachment: the recorder state is
  // Home-level, so stopping a take after a direct room switch
  // (a notification jump) used to run sendVoice's side effects
  // against the room on screen — the origin room's voice message
  // flashed into that room's list until the next refresh, its
  // staged attachment chip was cleared for good, and the voice
  // file parked as the origin room's staged chip. Pin the room
  // explicitly instead of relying on the onstop closure, and only
  // append to the message list when that room is still on screen.
  // The upload still stages its chip in the recording room (a
  // failed POST leaves the take on the chip to retry, round 1068);
  // a landed or queued take clears exactly that chip — on screen
  // or parked — never whatever another room has staged.
  async function sendVoice(file: File, transcript: string, groupId: string) {
    // Session-generation guard as in uploadAttachment: a take
    // still uploading at sign-out must not post afterwards
    // authed as whoever signed in next (round 1132).
    const gen = sessionGenRef.current;
    const content = transcript.trim() || "🎙️ Voice message";
    const clientRequestId = crypto.randomUUID();
    let attachmentId: string | null = null;
    const clearStagedTake = () => {
      if (!attachmentId) return;
      if (attachmentGidRef.current === groupId) {
        if (attachmentRef.current?.id === attachmentId) setAttachment(null);
      } else if (attachmentsRef.current[groupId]?.id === attachmentId) {
        attachmentsRef.current[groupId] = null;
      }
    };
    try {
      const attachment = await uploadAttachment(file, groupId);
      if (gen !== sessionGenRef.current) return;
      attachmentId = attachment.id;
      const sent = await call(`/groups/${groupId}/messages`, token, { method: "POST", body: JSON.stringify({ content, client_request_id: clientRequestId, attachment_id: attachment.id }) });
      clearStagedTake();
      if (refreshParams.current.gid === groupId)
        setMessages((old) => old.some((message) => message.id === sent.id) ? old : [...old, sent]);
    } catch (e) {
      // Queue when the message never reached the server (browser offline,
      // or the request failed before any response), like text sends: the
      // audio rides along as a base64 data URL — before this, an offline
      // voice take vanished silently with a generic "Failed to fetch"
      // (round 9 round 8). If the upload already landed, the queued
      // payload reuses its attachment id instead of re-uploading. An
      // HTTP error is different — the server answered, so re-sending
      // could duplicate.
      if (gen !== sessionGenRef.current) return;
      if (!navigator.onLine || e instanceof TypeError) {
        const queued = await queueVoiceOffline(file, content, clientRequestId, attachmentId, groupId);
        if (queued) { clearStagedTake(); setError(language === "zh" ? OFFLINE_SAVED_ZH : OFFLINE_SAVED_EN); }
        else fail(e);
      } else fail(e);
    }
  }
  // Reads a voice take as a base64 data URL and appends it to the
  // offline queue (localStorage cannot hold a File). Returns false when
  // the take is too large to store (~5MB per origin) or storage is full,
  // so the caller surfaces the original error instead of pretending the
  // take was saved.
  async function queueVoiceOffline(file: File, content: string, clientRequestId: string, attachmentId: string | null, groupId: string): Promise<boolean> {
    try {
      let voice: Obj | null = null;
      if (!attachmentId) {
        const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error("Could not read recording")); reader.readAsDataURL(file); });
        if (dataUrl.length > 1500000) return false;
        voice = { dataUrl, name: file.name, type: file.type };
      }
      let pending: Obj[] = [];
      try { const parsed = JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"); pending = Array.isArray(parsed) ? parsed.slice(-99) : []; } catch { pending = []; }
      pending.push({ owner_id: me?.id, created_at: Date.now(), gid: groupId, payload: { content, client_request_id: clientRequestId, attachment_id: attachmentId }, ...(voice ? { voice } : {}) });
      localStorage.setItem("cr_offline_messages", JSON.stringify(pending));
      return true;
    } catch { return false; }
  }
  async function startVoice() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return setError(language === "zh" ? "此浏览器不支持录音。" : "This browser does not support recording.");
    const gen = sessionGenRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (gen !== sessionGenRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      const recordGid = gid;
      const media = new MediaRecorder(stream); voiceChunks.current=[]; recorder.current=media;
      const SpeechRecognition=(window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      let transcript="";
      if (SpeechRecognition) { const recognition=new SpeechRecognition(); recognition.continuous=true; recognition.interimResults=false; recognition.lang=language === "zh" ? "zh-CN" : "en-US"; recognition.onresult=(event:any) => { for (let i=event.resultIndex;i<event.results.length;i++) if (event.results[i].isFinal) transcript += `${event.results[i][0].transcript} `; }; recognition.start(); voiceRecognition.current={recognition,getTranscript:() => transcript}; }
      media.ondataavailable=(event) => { if (event.data.size) voiceChunks.current.push(event.data); };
      media.onstop=() => { stream.getTracks().forEach((track) => track.stop()); const result=voiceRecognition.current; result?.recognition?.stop(); voiceRecognition.current=null; if (discardVoiceRef.current) { discardVoiceRef.current=false; return; } const file=new File([new Blob(voiceChunks.current,{type:media.mimeType || "audio/webm"})],`voice-${Date.now()}.webm`,{type:media.mimeType || "audio/webm"}); void sendVoice(file,result?.getTranscript?.() || "",recordGid); };
      media.start(); setRecording(true);
    } catch (e) { if (gen === sessionGenRef.current) fail(e); }
  }
  function stopVoice() { recorder.current?.stop(); recorder.current=null; setRecording(false); }
  // Stopping a recording sends it; cancelling drops it instead. The
  // flag is read by onstop, which fires from recorder.stop().
  function cancelVoice() { discardVoiceRef.current = true; stopVoice(); }
  async function createGroup(name?: string): Promise<boolean> {
    // No native prompt(): an automated browser dismisses it before any name
    // can be typed, which made room creation untestable. A bare call opens
    // the in-page dialog instead; the dialog submits with an explicit name.
    // Opening must not reset the name: a half-typed room
    // name closed away and reopened was silently dropped
    // (round 1262, same draft ownership as the invite and
    // add-helper dialogs). Success clears it below and
    // sign-out clears it too, so it cannot leak accounts.
    if (name === undefined) { setCreateRoomError(""); setCreateRoomOpen(true); return false; }
    const value = name.trim();
    if (!value) return false;
    const queued = createGroupQueueRef.current;
    if (queued && queued.bodyKey === value) return queued.promise;
    const gen = sessionGenRef.current;
    const prev = queued?.promise || Promise.resolve(false);
    const next = prev.then(async (): Promise<boolean> => {
      createGroupSubmittingRef.current = true;
      try {
        const g = await call("/groups", token, {
          method: "POST",
          body: JSON.stringify({ name: value }),
        });
        // A creation still in flight at sign-out must not drag
        // the next account on the shared browser into the room
        // (round 1130, same guard as the polls).
        if (gen !== sessionGenRef.current) return false;
        await loadGroups();
        if (gen !== sessionGenRef.current) return false;
        setGid(g.id);
        return true;
      } catch (e) {
        if (gen === sessionGenRef.current) fail(e);
        return false;
      } finally {
        createGroupSubmittingRef.current = false;
      }
    });
    createGroupQueueRef.current = { promise: next, bodyKey: value };
    void next.then(() => { if (createGroupQueueRef.current?.promise === next) createGroupQueueRef.current = null; });
    return next;
  }
  async function deleteRoom() {
    // Owner-only: the backend cascade-deletes messages, memories, polls,
    // decisions and attachments, and closes every room socket with 1008.
    // In-flight guard (round 1193): a second confirm while the
    // first DELETE is still in flight must not fire again.
    const deleteGid = gid;
    if (deleteRoomSubmittingRef.current.has(deleteGid)) return;
    deleteRoomSubmittingRef.current.add(deleteGid);
    const gen = sessionGenRef.current;
    try {
      await call(`/groups/${deleteGid}`, token, { method: "DELETE" });
      // Landing after sign-out must not kick the next account
      // out of the room it just opened (round 1137).
      if (gen !== sessionGenRef.current) return;
      // Only leave the screen if it still shows the deleted
      // room: a slow delete landing after a switch must not
      // kick the user out of the room they moved to.
      if (refreshParams.current.gid === deleteGid) setGid("");
      await loadGroups();
    } catch (e) {
      if (gen === sessionGenRef.current) fail(e);
    } finally {
      deleteRoomSubmittingRef.current.delete(deleteGid);
    }
  }
  async function leaveRoom() {
    // In-flight guard (round 1194): a second confirm while the
    // first DELETE is still in flight must not fire again.
    const leaveGid = gid;
    if (leaveRoomSubmittingRef.current.has(leaveGid)) return;
    leaveRoomSubmittingRef.current.add(leaveGid);
    const gen = sessionGenRef.current;
    try {
      await call(`/groups/${leaveGid}/members/${me?.id}`, token, { method: "DELETE" });
      if (gen !== sessionGenRef.current) return;
      // Only leave the screen if it still shows the room
      // just left (round 1239 delete twin).
      if (refreshParams.current.gid === leaveGid) setGid("");
      await loadGroups();
    } catch (e) {
      if (gen === sessionGenRef.current) fail(e);
    } finally {
      leaveRoomSubmittingRef.current.delete(leaveGid);
    }
  }
  async function bootstrap() {
    const gen = sessionGenRef.current;
    try {
      const g = await call("/demo/bootstrap", token, { method: "POST" });
      if (gen !== sessionGenRef.current) return;
      await loadGroups();
      if (gen !== sessionGenRef.current) return;
      setGid(g.id);
    } catch (e) {
      if (gen === sessionGenRef.current) fail(e);
    }
  }
  function signOut() {
    signingOutRef.current = true;
    sessionGenRef.current += 1;
    setSummaryLoadingRooms({});
    setQuietSummaryLoadingRooms({});
    setError("");
    void call("/auth/logout-all", "", { method: "POST" }).catch(() => {});
    if (me?.id) {
      try {
        const queued=JSON.parse(localStorage.getItem("cr_offline_messages") || "[]");
        const remaining=Array.isArray(queued) ? queued.filter((item:Obj) => item.owner_id && item.owner_id!==me.id) : [];
        if (remaining.length) localStorage.setItem("cr_offline_messages",JSON.stringify(remaining)); else localStorage.removeItem("cr_offline_messages");
      } catch { localStorage.removeItem("cr_offline_messages"); }
    }
    setToken("");
    setMe(null);
    setGroups([]);
    setGid("");
    // A pending invite belongs to the outgoing account: left
    // set, the next sign-in would await (and consume) an
    // accept for whoever signs in next (round 1131).
    setInviteToken("");
    setInviteEmail("");
    setInviteInvalid(false);
    // Per-user transient state must not survive into the next
    // account on a shared browser: the parked room drafts /
    // staged attachments / summary cards are keyed by room id
    // only, so without this the next account to open the same
    // room finds the previous account's unsent draft (and its
    // summary cards) waiting in its composer. The refs are
    // emptied too so the gid effects park blanks, not the
    // outgoing values, when gid clears above.
    // Generated share links park in the module-level
    // shareLinkDrafts map keyed by message id only
    // (defined below Home, but initialized before any
    // sign-out can run): left parked, the next account
    // to open the same room on this browser finds the
    // outgoing account's live share link rendered
    // under the message even when it could not mint
    // one itself (round 1279).
    shareLinkDrafts.clear();
    // Remembered checkmarks park in the module-level
    // rememberedMessages set keyed by message id only
    // (round 1270): left parked, the next account to
    // open the same room on this browser finds the
    // outgoing account's checkmark on the Remember
    // item and thinks it already remembered the
    // message itself, so it may skip its own Remember
    // (round 1280).
    rememberedMessages.clear();
    // Translation results park in the module-level
    // translationDrafts map keyed by message id only
    // (round 1271): left parked, the next account to
    // open the same room on this browser finds the
    // outgoing account's translated text already
    // shown under the message without tapping
    // Translate itself (round 1281).
    translationDrafts.clear();
    // Expanded image previews park their blob URL in
    // the module-level imagePreviewDrafts map keyed by
    // message id only (rounds 1273/1276): left parked,
    // the next account to open the same room on this
    // browser finds the outgoing account's preview
    // already expanded under the message, reusing its
    // blob URL without tapping Preview image itself.
    // Revoke each parked URL before clearing so the
    // blobs are released instead of leaking for the
    // rest of the page session (round 1282).
    for (const url of imagePreviewDrafts.values()) URL.revokeObjectURL(url);
    imagePreviewDrafts.clear();
    // Loaded voice players park their blob URL and
    // speed in the module-level voicePlayerDrafts map
    // keyed by message id only (rounds 1274/1275):
    // left parked, the next account to open the same
    // room on this browser finds the outgoing
    // account's player already expanded under the
    // message at its speed, reusing its blob URL
    // without tapping Play voice note itself. Revoke
    // each parked URL before clearing so the blobs
    // are released instead of leaking for the rest
    // of the page session (round 1283).
    for (const parked of voicePlayerDrafts.values()) URL.revokeObjectURL(parked.url);
    voicePlayerDrafts.clear();
    draftsRef.current = {};
    repliesRef.current = {};
    editDraftsRef.current = {};
    attachmentsRef.current = {};
    summariesRef.current = {};
    textRef.current = "";
    replyRef.current = null;
    messagesGidRef.current = "";
    attachmentRef.current = null;
    summaryRef.current = "";
    quietSummaryRef.current = "";
    setText("");
    setAttachment(null);
    setSummary("");
    setQuietSummary("");
    setSearch("");
    setReply(null);
    setEditing(null);
    setNotifications({ items: [], unread_count: 0 });
    setHighlights({ pinned: [], saved: [] });
    setDigest(null);
    setSuggestions([]);
    setShowTray(false);
    setTrayPinned(false);
    setDirectTarget(null);
    setCtx({ members: [], agents: [], memories: [], decisions: [], actions: [], polls: [] });
    autoSelectedRoom.current = false;
    suppressAutoSelectRef.current = false;
    roomPushedRef.current = false;
    overlayPushedRef.current = false;
    setMessages([]);
    // Run cards belong to the outgoing account too: left set, a
    // Generating/Failed card (e.g. a retry's optimistic card)
    // renders in the next account opening the same room
    // (round 1139).
    setRuns({});
    // The auth screen defaults to sign-in; without this a user who
    // registered (registering=true) signs out back into the register
    // form and must switch to sign-in by hand.
    setRegistering(false);
    // Same for a display-name edit left open: the sidebar form
    // and its half-typed draft otherwise greet the next
    // account, and one Save tap would PATCH the previous
    // account's draft onto theirs (round 1163).
    setDisplayNameEditing(false);
    setDisplayNameDraft("");
    // Same for a create-room draft: it now survives closing
    // the dialog (round 1262), so without this the next
    // account on a shared browser would find the previous
    // account's unsaved room name waiting in the dialog.
    setCreateRoomOpen(false);
    setCreateRoomName("");
    setCreateRoomError("");
    // Same for a rename-room draft (round 1263): the parked
    // draft is keyed by account, but the open dialog state
    // itself must not greet the next account.
    setRenameRoomOpen(false);
    setRenameRoomName("");
    setRenameRoomError("");
    // Same for the context panel tab: left on Remember (or
    // Plans/Vote/…), it greets the next account instead of
    // the default People panel (round 1164).
    setPanel("people");
    // A recording still running at sign-out belongs to the
    // outgoing account: discard it instead of letting its
    // onstop send under the next account (round 1132).
    discardVoiceRef.current = true;
    recorder.current?.stop();
    recorder.current = null;
    setRecording(false);
  }
  async function exportAccount() {
    if (exportAccountSubmittingRef.current) return;
    exportAccountSubmittingRef.current = true;
    const gen = sessionGenRef.current;
    try {
      const data = await call("/auth/export", token);
      if (gen !== sessionGenRef.current) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      // Local date, not UTC: toISOString() is UTC, so an evening export
      // in US time zones was named with the next day's date.
      const now = new Date();
      const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      link.download = `hearthroom-data-${localDate}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) { if (gen === sessionGenRef.current) fail(e); }
    finally { exportAccountSubmittingRef.current = false; }
  }
  async function deleteAccount() {
    if (deleteAccountSubmittingRef.current) return;
    deleteAccountSubmittingRef.current = true;
    const gen = sessionGenRef.current;
    try {
      const password = window.prompt(language === "zh" ? "请输入密码确认删除账号。此操作不可撤销。" : "Enter your password to permanently delete your account.");
      if (!password) return;
      await call("/auth/account", token, { method: "DELETE", body: JSON.stringify({ password }) });
      if (gen !== sessionGenRef.current) return;
      signOut();
      // Voluntary deletion, not a revoked session: say what happened
      // instead of leaving whatever a racing poll 401 put on the
      // sign-in screen (round 10 round 150).
      setAuthNotice(language === "zh" ? "账号已删除。" : "Your account has been deleted.");
    } catch (e) { if (gen === sessionGenRef.current) fail(e); }
    finally { deleteAccountSubmittingRef.current = false; }
  }
  function nameOf(m: Obj) {
    return m.sender_type === "agent"
      ? ctx.agents?.find((x: Obj) => x.id === m.sender_id)?.name || "Agent"
      : ctx.members?.find((x: Obj) => x.id === m.sender_id)?.display_name ||
          "Member";
  }
  const mention = useMemo(() => {
    const m = text.match(/@([\w-]*)$/);
    if (!m) return [];
    return (ctx.agents || []).filter((a: Obj) =>
      a.name.toLowerCase().includes(m[1].toLowerCase()),
    );
  }, [text, ctx.agents]);
  // Keyboard selection for the @ dropdown: previously the list was
  // mouse-only, so pressing Enter with the dropdown open just sent the
  // half-typed @name. Arrows move the highlight, Enter/Tab pick it,
  // Escape dismisses it (then Enter sends normally).
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  // Dismissal is per-composer-session, not global: Escape in one
  // room must not suppress the dropdown for another room's parked
  // "@…" draft after a switch (the draft restores without a
  // keystroke, so onChange never clears the flag there).
  useEffect(() => {
    setMentionDismissed(false);
    setMentionIndex(0);
  }, [gid]);
  const mentionOpen = mention.length > 0 && !mentionDismissed;
  const mentionQuery = (text.match(/@([\w-]*)$/) || [])[1];
  function chooseMention(a: Obj) {
    setText((x) => x.replace(/@[\w-]*$/, `@${a.name} `));
    setMentionDismissed(false);
    // Keep typing in the composer after a mouse pick too.
    window.setTimeout(() => composer.current?.focus(), 0);
  }
  if (!token)
    return (
      <LanguageContext.Provider value={i18n}>
      <Auth
        registering={registering}
        setRegistering={setRegistering}
        inviteToken={inviteToken}
        setInviteToken={setInviteToken}
        inviteEmail={inviteEmail}
        inviteInvalid={inviteInvalid}
        authEmail={authEmail}
        setAuthEmail={setAuthEmail}
        prefillPassword={prefillPassword}
        onSubmit={auth}
        error={error}
        notice={authNotice}
      />
      </LanguageContext.Provider>
    );
  // One run card, shared by the attached (under its message) and
  // unattached (end of list, while its POST is still in flight)
  // renderings below.
  // Retry a failed generation without posting a new user message: the
  // old Retry re-sent "@Agent Please retry the last request." as a
  // fresh message, so every retry left a duplicate in the chat history
  // (round 9 round 6). The server re-runs the generation for the
  // room's latest human message; the prompt is the last 20 messages
  // either way.
  async function retryGeneration(aid: string) {
    // A retry still in flight at sign-out must not land in the
    // next account: its failure banner (and 180s fallback card)
    // would install there (round 1139).
    const gen = sessionGenRef.current;
    const agent = (ctx.agents || []).find((a: Obj) => a.id === aid);
    const startedAt = Date.now();
    // Show the new run immediately: the WS agent.started event
    // follows, but the card (and its 180s fallback) must not depend
    // on it.
    setRuns((current) => ({
      ...current,
      [aid]: {
        status: "Generating",
        content: agent?.provider === "ollama" ? "Running locally on CPU — this can take 20–60 seconds." : "Waiting for the provider…",
        startedAt,
        messageId: current[aid]?.messageId,
        gid: current[aid]?.gid || gid,
      },
    }));
    try {
      await call(`/groups/${gid}/generations/${aid}/retry`, token, { method: "POST" });
    } catch (e) {
      if (gen !== sessionGenRef.current) return;
      // No generation started: drop the optimistic card and say so.
      setRuns((current) => {
        const n = { ...current };
        if (n[aid]?.startedAt === startedAt) delete n[aid];
        return n;
      });
      fail(e);
      return;
    }
    window.setTimeout(() => {
      if (gen !== sessionGenRef.current) return;
      setRuns((current) => {
        const r = current[aid];
        if (!r || r.status !== "Generating" || r.startedAt !== startedAt) return current;
        return {
          ...current,
          [aid]: {
            ...r,
            status: "Failed",
            error: language === "zh" ? "助手没有在规定时间内回复，请重试。" : "The helper did not respond in time. Try again.",
          },
        };
      });
    }, 180_000);
  }
  const renderRunCard = (aid: string, r: any) => (
    <RunCard
      key={aid}
      name={ctx.agents?.find((a: Obj) => a.id === aid)?.name || "Agent"}
      provider={ctx.agents?.find((a: Obj) => a.id === aid)?.provider}
      run={r}
      onStop={() => {
        // If this run's message is still on its way to the server, there
        // is no generation to cancel yet: remember the stop so send()
        // cancels the generation the moment the POST lands.
        const pending = pendingSendRef.current[aid];
        if (pending) stoppedWhileSendingRef.current[aid] = pending;
        const gen = sessionGenRef.current;
        return call(`/groups/${r.gid || gid}/generations/${aid}`, token, {
          method: "DELETE",
        })
          .then(() => {
            if (gen !== sessionGenRef.current) return;
            setRuns((current) => {
              if (!current[aid]) return current;
              const n = { ...current };
              delete n[aid];
              return n;
            });
          })
          .catch(failIfCurrent(gen));
      }}
      onRetry={() => void retryGeneration(aid)}
    />
  );
  return (
    <LanguageContext.Provider value={i18n}>
    <main
      className={`layout grid h-dvh max-h-dvh grid-rows-[minmax(0,1fr)] ${showSidebar && showContext ? "grid-cols-[250px_minmax(360px,1fr)_340px]" : showSidebar ? "grid-cols-[250px_minmax(360px,1fr)]" : showContext ? "grid-cols-[48px_minmax(360px,1fr)_340px]" : "grid-cols-[48px_minmax(360px,1fr)]"} ${gid ? "room-open" : ""} overflow-hidden`}
    >
      <aside className="sidebar relative min-h-0 border-r border-[#252c3a] bg-[#0e121b] p-3" aria-label={t("room.title")}>
        {!showSidebar && (
          <div className="sidebar-collapsed flex flex-col items-center gap-3">
            <button onClick={() => setShowSidebar(true)} className="rounded-lg px-2 py-1 text-lg text-[#a99dfb] hover:bg-[#191f2c]" aria-label={language === "zh" ? "展开侧边栏" : "Expand sidebar"} title={language === "zh" ? "展开侧边栏" : "Expand sidebar"}><Icon name="chevron-right" size={18} /></button>
            <b className="grid h-9 w-9 place-items-center"><img src="/logo.svg" alt="" className="h-9 w-9" /></b>
          </div>
        )}
        {showSidebar && (<>
        <div className="brand mb-5 flex items-center gap-2 px-1 text-lg font-bold">
          <button type="button" onClick={() => goBackToRooms()} className="flex min-w-0 flex-1 items-center gap-2 p-0" aria-label={language === "zh" ? "返回首页" : "Back to home"} title={language === "zh" ? "返回首页" : "Back to home"}>
            <b className="grid h-8 w-8 shrink-0 place-items-center">
              <img src="/logo.svg" alt="" className="h-8 w-8" />
            </b>
            <span className="min-w-0 truncate">{t("app.name")}</span>
          </button>
          <button onClick={() => setShowSidebar(false)} className="brand-collapse ml-auto shrink-0 rounded-lg bg-[#191f2c] px-2 py-1 text-sm text-[#a99dfb] hover:bg-[#252b3b]" aria-label={language === "zh" ? "收起侧边栏" : "Collapse sidebar"} title={language === "zh" ? "收起侧边栏" : "Collapse sidebar"}><Icon name="chevron-left" size={16} style={{ verticalAlign: "-2px" }} /></button>
        </div>
        {/* List-view error banner. It used to live in the Welcome card,
            but that card sits inside the <section>, which is
            display:none in list view at <=850px — so a wrong-password
            delete (or any list-view error) was invisible on phones.
            The sidebar is visible in list view at every width; the
            !gid gate keeps exactly one banner in the DOM (the room view
            has its own), so bare error-text assertions still match once. */}
        {error && !gid && (
          <div className={`app-error mb-3 rounded-lg p-2 text-left text-sm${error === OFFLINE_SAVED_EN || error === OFFLINE_SAVED_ZH ? " app-error-pending" : ""}`} role="alert">
            {error}
            <button onClick={() => setError("")} className="float-right" aria-label="×">
              <Icon name="x" size={16} />
            </button>
          </div>
        )}
        {/* One primary action in the room list: New room is the solid
            button; the shared-plan demo is a plain text link under it
            (no decorative sparkles — that mark stays on AI identity
            and AI-triggering controls). */}
        <button
          onClick={() => createGroup()}
          className="room-new-primary mb-2 w-full rounded-xl p-2.5 text-sm font-semibold"
        >
          <Icon name="plus" size={16} style={{ verticalAlign: "-2px" }} /> {t("room.new")}
        </button>
        <button
          type="button"
          onClick={() => void bootstrap()}
          className="mobile-demo room-demo-link mb-3 w-full px-2 py-1 text-left text-sm underline-offset-2 hover:underline"
        >
          {t("welcome.demo")}
        </button>
        {/* Screen heading (round 1303, design review S4): the
            room list is the h1 screen; inside a room the room
            name takes h1 and this drops to h2. While the list is
            empty the heading stays for heading navigation but
            renders sr-only, so no ROOMS label sits over an
            empty list (round 1286). */}
        {gid ? (
          <h2 className={groups.length === 0 ? "sr-only" : "nav-label px-2 text-xs uppercase tracking-wider text-[#657189]"}>{t("room.title")}</h2>
        ) : (
          <h1 className={groups.length === 0 ? "sr-only" : "nav-label px-2 text-xs uppercase tracking-wider text-[#657189]"}>{t("room.title")}</h1>
        )}
        <div className="room-list">
        {groups.map((g) => (
          <button
            key={g.id}
            onClick={() => setGid(g.id)}
            className={`my-2 flex w-full items-center justify-between gap-2 rounded-xl p-3 text-left ${gid === g.id ? "bg-[#252b3b]" : "hover:bg-[#171d29]"}`}
          >
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="nav-label min-w-0 truncate">{g.name}</span>
                {g.last_message && (
                  <span className="room-preview-time shrink-0 text-[11px] font-normal text-[#657189]">{relativeTime(g.last_message.created_at, language)}</span>
                )}
              </span>
              {g.last_message && (
                <span className="room-preview mt-0.5 block truncate text-xs font-normal text-[#8d99ad]">
                  {g.last_message.sender_name ? `${g.last_message.sender_name}: ` : ""}{g.last_message.content}
                </span>
              )}
            </span>
            {!!g.unread_count && (
              <span className="float-right shrink-0 rounded-full bg-[#8b7cf6] px-1.5 text-xs text-white">
                {g.unread_count > 99 ? "99+" : g.unread_count}
              </span>
            )}
          </button>
        ))}
        </div>
        {directThreads.length > 0 && (
          <div className="dm-list max-h-44 shrink-0 overflow-y-auto pb-20">
            <h2 className="nav-label px-2 text-xs uppercase tracking-wider text-[#657189]">{language === "zh" ? "私聊" : "Private chats"}</h2>
            {directThreads.map((thread) => (
              <button
                key={thread.id}
                onClick={() => setDirectTarget({ id: thread.other_user.id, display_name: thread.other_user.display_name })}
                className="my-1 flex w-full items-center gap-2 rounded-xl p-3 text-left hover:bg-[#171d29]"
              >
                <span className="min-w-0 flex-1">
                  <span className="nav-label block truncate">{thread.other_user.display_name}</span>
                  {thread.last_message && (
                    <span className="room-preview mt-0.5 block truncate text-xs font-normal text-[#8d99ad]">{thread.last_message.content}</span>
                  )}
                </span>
              </button>
            ))}
          </div>
        )}
        {/* Account settings: tapping the account name opens this
            panel (display-name edit, export, delete, admin) instead
            of Export/Delete sitting as permanent small print under
            the room list. displayNameEditing is the panel-open
            state, so sign-out still closes it for the next account. */}
        {displayNameEditing && (
          <div className="account-settings absolute inset-x-3 bottom-20 z-10 flex max-h-[calc(100dvh-6rem)] flex-col gap-2 overflow-y-auto rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--panel)] p-3 text-sm text-[var(--muted)] shadow-[var(--shadow-soft)]">
            <h2 className="m-0 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">{language === "zh" ? "账号设置" : "Account settings"}</h2>
            <form
              onSubmit={(e) => { e.preventDefault(); const v = displayNameDraft.trim(); if (!v) { displayNameDrafts.delete(me?.id ?? ""); setDisplayNameDraft(me?.display_name || ""); setDisplayNameEditing(false); return; } const gen = sessionGenRef.current; displayNameSaveQueueRef.current = displayNameSaveQueueRef.current.then(async () => { try { const updated = await call("/auth/me", token, { method: "PATCH", body: JSON.stringify({ display_name: v }) }); if (gen !== sessionGenRef.current) return; setMe(updated); setDisplayNameEditing(false); const parked = displayNameDrafts.get(me?.id ?? ""); if (parked && parked.draft.trim() === v) displayNameDrafts.delete(me?.id ?? ""); else if (parked) displayNameDrafts.set(me?.id ?? "", { base: updated.display_name || v, draft: parked.draft }); await refresh(); } catch (err) { if (gen === sessionGenRef.current) fail(err); } }); }}
              className="flex w-full min-w-0 items-center gap-1"
            >
              <Icon name="user" size={16} className="shrink-0" />
              <input autoFocus value={displayNameDraft} onChange={(e) => { const draft = e.target.value; setDisplayNameDraft(draft); const base = me?.display_name || ""; if (draft && draft !== base) displayNameDrafts.set(me?.id ?? "", { base, draft }); else displayNameDrafts.delete(me?.id ?? ""); }} maxLength={80} aria-label={language === "zh" ? "显示名" : "Display name"} className="min-w-0 flex-1 rounded-[var(--radius-small)] border border-[var(--line)] bg-[var(--bg)] px-1 py-0.5 text-sm text-[var(--text)]" />
              <button type="submit" aria-label={language === "zh" ? "保存" : "Save"} className="shrink-0 rounded-[var(--radius-small)] px-1 text-[var(--accent-text)]"><Icon name="check" size={16} /></button>
              <button type="button" aria-label={language === "zh" ? "取消" : "Cancel"} onClick={() => setDisplayNameEditing(false)} className="shrink-0 rounded-[var(--radius-small)] px-1"><Icon name="x" size={16} /></button>
            </form>
            <button type="button" aria-label={t("account.export")} onClick={() => void exportAccount()} className="rounded-[var(--radius-control)] px-1 py-1 text-left hover:text-[var(--accent-text)]">{t("account.export")}<small className="block text-xs text-[var(--muted)]">{language === "zh" ? "下载一份 JSON 格式的数据副本。" : "Get a JSON copy of your data."}</small></button>
            {me?.is_admin && <a href="/admin" className="rounded-[var(--radius-control)] px-1 py-1 hover:text-[var(--accent-text)]">{language === "zh" ? "管理工具" : "Admin tools"}</a>}
            <div className="account-danger-zone mt-1 border-t border-[var(--line)] pt-2">
              <button type="button" aria-label={t("account.delete")} onClick={() => void deleteAccount()} className="rounded-[var(--radius-control)] px-1 py-1 text-left text-[var(--danger)] hover:text-[var(--danger)]">{t("account.delete")}<small className="block text-xs text-[var(--muted)]">{language === "zh" ? "永久删除账号，操作前会要求输入密码。" : "Permanently deletes your account. You'll be asked for your password."}</small></button>
            </div>
          </div>
        )}
        <div className="account-bar absolute inset-x-3 bottom-3 flex items-center justify-between gap-2 rounded-[var(--radius-card)] border border-[var(--line)] p-2 text-sm text-[var(--muted)]">
          <button onClick={() => { if (displayNameEditing) return; const currentName = me?.display_name || ""; const parked = displayNameDrafts.get(me?.id ?? ""); if (parked && parked.base !== currentName) displayNameDrafts.delete(me?.id ?? ""); setDisplayNameDraft(parked && parked.base === currentName ? parked.draft : currentName); setDisplayNameEditing(true); }} title={language === "zh" ? "账号设置" : "Account settings"} aria-expanded={displayNameEditing} className="min-w-0 flex-1 truncate text-left hover:text-[var(--text)]">
            <Icon name="user" size={14} style={{ verticalAlign: "-2px" }} /> <span className="nav-label">{me?.display_name}</span>
          </button>
          <button
            onClick={signOut}
            className="shrink-0 whitespace-nowrap rounded-[var(--radius-control)] px-2 py-1 text-[var(--accent-text)] hover:bg-[var(--panel-raised)]"
          >
              <Icon name="logout" size={16} style={{ verticalAlign: "-2px" }} /> <span className="nav-label">{language === "zh" ? "退出登录" : "Sign out"}</span>
          </button>
        </div>
        </>)}
      </aside>
      <section className="flex min-h-0 min-w-0 flex-col overflow-hidden">
        {!gid ? (
          <Welcome onDemo={bootstrap} onCreate={() => createGroup()} />
        ) : (
          <>
            <header className="room-header relative flex h-16 items-center justify-between border-b border-[#252c3a] px-5">
              <button type="button" onClick={() => goBackToRooms()} className="mobile-back" aria-label={language === "zh" ? "返回房间列表" : "Back to rooms"} title={language === "zh" ? "返回房间列表" : "Back to rooms"}><Icon name="chevron-left" size={20} /></button>
              <div className="min-w-0">
                {/* One title line (design batch 3): room name and
                    headcount together, and tapping them opens Room
                    info — no separate equal-weight Info button. */}
                <h1 aria-label={groups.find((g) => g.id === gid)?.name} className="m-0 min-w-0 text-base font-bold">
                <button type="button" onClick={() => setShowContext(!showContext)} aria-label={t("room.info")} title={t("room.info")} className="room-title-btn flex min-w-0 max-w-full items-baseline gap-2 text-left">
                  <span className="truncate">{groups.find((g) => g.id === gid)?.name}</span>
                  <span className="shrink-0 text-xs text-[#8d99ad]">{ctx.members?.length || 0} {language === "zh" ? t("room.people") : (ctx.members?.length === 1 ? "person" : "people")}{(ctx.agents?.length || 0) > 0 && <> · {ctx.agents?.length} {language === "zh" ? t("room.helpers") : (ctx.agents?.length === 1 ? "helper" : "helpers")}</>}</span>
                  <Icon name="chevron-right" size={14} className="shrink-0 self-center text-[#8d99ad]" />
                </button>
                </h1>
                {(ctx.agents?.length || 0) > 0 && <div className="agent-strip mt-2 flex flex-wrap items-center gap-2">
                  {ctx.agents?.map((a: Obj) => (
                    <button
                      key={a.id}
                      type="button"
                      className="agent-chip"
                      onClick={() => {
                        setText((value) => (value.endsWith(`@${a.name} `) ? value : `${value}@${a.name} `));
                        composer.current?.focus();
                      }}
                      title={a.role_description}
                    >
                      <Icon name="sparkles" size={12} style={{ verticalAlign: "middle" }} /> {a.name}
                    </button>
                  ))}
                </div>}
              </div>
              <div className="room-primary-actions flex items-center gap-2">
                <button type="button" onClick={() => { if (showMobileSearch) setSearch(""); setShowMobileSearch((v) => !v); }} className="mobile-search-btn shrink-0 rounded-lg px-3 py-1 text-sm" aria-label={language === "zh" ? "搜索消息" : "Search messages"} title={language === "zh" ? "搜索消息" : "Search messages"}><Icon name="search" size={18} style={{ verticalAlign: "-3px" }} /></button>
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("message.search")}
                  className="room-search w-40 rounded-lg border border-[#30394b] bg-[#0b0e14] px-3 py-1 text-sm"
                />
                {(ctx.my_role === "owner" || ctx.members_can_add_agents) && <button type="button" className="agent-add shrink-0" aria-label={language === "zh" ? "添加助手" : "Add helper"} title={language === "zh" ? "添加助手" : "Add helper"} onClick={() => { setDialog("agent"); setShowNotifications(false); }}>
                  <Icon name="plus" size={12} style={{ verticalAlign: "middle" }} /> <span className="action-label-full">{language === "zh" ? "添加助手" : "Add helper"}</span><span className="action-label-short">{language === "zh" ? "助手" : "Helper"}</span>
                </button>}
                {ctx.my_role === "owner" && <button
                  onClick={() => { setDialog("invite"); setShowNotifications(false); }}
                  aria-label={t("room.invite")}
                  className={(ctx.members?.length || 0) <= 1 ? "room-invite-primary shrink-0 rounded-lg px-3 py-1 text-sm" : "shrink-0 rounded-lg px-3 py-1 text-sm text-[#8d99ad]"}
                >
                  <span className="action-label-full">{t("room.invite")}</span><span className="action-label-short">{language === "zh" ? "邀请" : "Invite"}</span>
                </button>}
                <button onClick={() => { setShowNotifications(!showNotifications); setShowHighlights(false); setShowRoomMenu(false); }} className="relative shrink-0 rounded-lg px-3 py-1 text-sm" aria-label={language === "zh" ? "通知" : "Notifications"}>
                  <Icon name="bell" size={18} style={{ verticalAlign: "-3px" }} />{notifications.unread_count > 0 && <span className="ml-1 rounded-full bg-[var(--danger)] px-1.5 text-[11px] text-white">{notifications.unread_count > 99 ? "99+" : notifications.unread_count}</span>}
                </button>
                <div className="relative">
                  <button ref={roomMenuToggleRef} onClick={() => { setShowRoomMenu(!showRoomMenu); setShowNotifications(false); }} className="shrink-0 rounded-lg px-3 py-1 text-sm" aria-label={language === "zh" ? "更多房间操作" : "More room actions"}><Icon name="ellipsis" size={20} /></button>
                  {showRoomMenu && <div ref={roomMenuRef} className="room-more-menu fixed right-4 top-20 z-[60] w-52 rounded-xl border border-[#30394b] bg-[#171d29] p-2 shadow-2xl">
                    <button onClick={() => { const next=!showHighlights; setShowHighlights(next); setShowNotifications(false); setShowRoomMenu(false); if (next) void loadHighlights().catch(failIfCurrent(sessionGenRef.current)); }} aria-label={language === "zh" ? "重点" : "Highlights"} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-[#252b3b]"><Icon name="star" size={16} /> {language === "zh" ? "重点" : "Highlights"}</button>
                    {/* Room summary and Reduce noise need a real
                        (non-mock) helper: the endpoints 503 otherwise,
                        and offering them in the demo room (mock helpers
                        only) just errors out — or, for noise reduction,
                        returns the mock's prompt echo truncated mid-word
                        instead of a summary (round 9 round 7, round 9). */}
                    {(ctx.agents || []).some((x: Obj) => x.provider !== "mock") && <button onClick={() => { setShowRoomMenu(false); void requestSummary(); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-[#252b3b]"><Icon name="sparkles" size={16} /> {language === "zh" ? "生成房间摘要" : "Summarize room"}</button>}
                    {(ctx.agents || []).some((x: Obj) => x.provider !== "mock") && <button onClick={() => { setShowRoomMenu(false); void requestQuietSummary(); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-[#252b3b]"><Icon name="filter" size={16} /> {language === "zh" ? "聊天降噪" : "Reduce noise"}</button>}
                    <button onClick={() => { setShowRoomMenu(false); void requestDigest("day"); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-[#252b3b]"><Icon name="sun" size={16} /> {language === "zh" ? "今日日报" : "Today digest"}</button>
                    <button onClick={() => { setShowRoomMenu(false); void requestDigest("week"); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-[#252b3b]"><Icon name="calendar" size={16} /> {language === "zh" ? "本周周报" : "Week digest"}</button>
                    <button onClick={() => { setShowRoomMenu(false); setShareLinksOpen(true); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-[#252b3b]"><Icon name="link" size={16} /> {language === "zh" ? "分享链接" : "Share links"}</button>
                    <button onClick={() => { setShowRoomMenu(false); void requestNotifications(); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-[#252b3b]"><Icon name="bell" size={16} /> {t("room.notify")}</button>
                    <button onClick={() => { setShowRoomMenu(false); setLanguage(language === "en" ? "zh" : "en"); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-[#252b3b]"><Icon name="globe" size={16} /> {t("language.switch")}</button>
                    {ctx.my_role === "owner" ? (
                      <><button onClick={() => { setShowRoomMenu(false); const currentName = groups.find((g) => g.id === gid)?.name || ""; const parked = renameRoomDrafts.get(`${me?.id ?? ""}:${gid}`); if (parked && parked.base !== currentName) renameRoomDrafts.delete(`${me?.id ?? ""}:${gid}`); setRenameRoomName(parked && parked.base === currentName ? parked.draft : currentName); setRenameRoomError(""); setRenameRoomOpen(true); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-[#252b3b]"><Icon name="pencil" size={16} /> {language === "zh" ? "重命名房间" : "Rename room"}</button>
                      <button onClick={() => { setShowRoomMenu(false); if (confirm(language === "zh" ? "删除这个房间？所有消息、记忆、投票、活动和附件都会被永久删除。" : "Delete this room? All messages, memories, polls, events and attachments will be permanently deleted.")) void deleteRoom(); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm text-red-300 hover:bg-[#252b3b]"><Icon name="trash" size={16} /> {language === "zh" ? "删除房间" : "Delete room"}</button></>
                    ) : (
                      <button onClick={() => { setShowRoomMenu(false); if (confirm(language === "zh" ? "退出这个房间？之后需要重新邀请才能回来。" : "Leave this room? You will need a new invite to come back.")) void leaveRoom(); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm text-red-300 hover:bg-[#252b3b]"><Icon name="logout" size={16} /> {language === "zh" ? "退出房间" : "Leave room"}</button>
                    )}
                  </div>}
                </div>
              </div>
            </header>
            {showMobileSearch && (
              <div className="mobile-search-row">
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("message.search")}
                  aria-label={t("message.search")}
                />
                <button type="button" onClick={() => { setSearch(""); setShowMobileSearch(false); }} aria-label={language === "zh" ? "关闭搜索" : "Close search"} className="link-action icon-close"><Icon name="x" size={16} /></button>
              </div>
            )}
            {showNotifications && <div className="floating-panel fixed right-4 top-20 z-50 max-h-[70vh] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-[#30394b] bg-[#171d29] p-3 shadow-2xl"><div className="mb-2 flex items-center justify-between"><h2 className="m-0 text-base font-bold">{language === "zh" ? "通知" : "Notifications"}</h2><div className="flex items-center gap-2">{notifications.items.length > 0 && <button onClick={() => { if (markAllReadSubmittingRef.current) return; markAllReadSubmittingRef.current = true; const gen = sessionGenRef.current; void call("/notifications/read-all", token, { method: "POST" }).then(() => { if (gen === sessionGenRef.current) void loadNotifications(); }).catch(failIfCurrent(gen)).finally(() => { markAllReadSubmittingRef.current = false; }); }} className="link-action text-xs text-[#b9b2ff]">{language === "zh" ? "全部已读" : "Mark all read"}</button>}<button onClick={() => setShowNotifications(false)} aria-label="×" className="link-action icon-close"><Icon name="x" size={16} /></button></div></div>{notifications.items.length === 0 && <p className="text-xs text-[#8d99ad]">{language === "zh" ? "暂无通知" : "No notifications"}</p>}{notifications.items.map((item: Obj) => <button key={item.id} onClick={() => { const gen = sessionGenRef.current; void call(`/notifications/${item.id}/read`, token, { method: "POST" }).then(() => { if (gen === sessionGenRef.current) void loadNotifications(); }).catch(failIfCurrent(gen)); if (item.message_id) setNotifScrollTarget({ gid: item.group_id, messageId: item.message_id, at: Date.now() }); if (item.group_id !== gid) setGid(item.group_id); setShowNotifications(false); }} className={`mb-1 block w-full break-words rounded-lg p-2 text-left text-xs ${item.read_at ? "text-[#8d99ad]" : "notification-unread"}`}>{localizeNotificationPreview(item.preview, item.kind, language)}<span className="mt-1 block text-[11px] text-[#657189]">{formatMoment(parseServerTime(item.created_at), language, "datetime")}</span></button>)}</div>}
            {showHighlights && <div className="floating-panel fixed right-4 top-20 z-50 max-h-[70vh] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-[#30394b] bg-[#171d29] p-3 shadow-2xl">
              <div className="mb-3 flex items-center justify-between"><h2 className="m-0 text-base font-bold">{language === "zh" ? "房间重点" : "Room highlights"}</h2><button onClick={() => setShowHighlights(false)} aria-label="×" className="link-action icon-close"><Icon name="x" size={16} /></button></div>
              {(highlights.pinned || []).length > 0 && <HighlightList title={language === "zh" ? "置顶" : "Pinned"} items={highlights.pinned || []} empty={language === "zh" ? "还没有置顶消息" : "No pinned messages yet"} onChoose={(item: Obj) => jumpToMessage(item.id)} />}
              {(highlights.saved || []).length > 0 && <HighlightList title={language === "zh" ? "我保存的" : "Saved by me"} items={highlights.saved || []} empty={language === "zh" ? "还没有保存消息" : "No saved messages yet"} onChoose={(item: Obj) => jumpToMessage(item.id)} />}
              {(highlights.pinned || []).length === 0 && (highlights.saved || []).length === 0 && <p className="text-xs text-[#8d99ad]">{language === "zh" ? "还没有重点" : "No highlights yet"}</p>}
            </div>}
            <div ref={messageScroll} onScroll={handleScroll} className="scroll message-scroll min-h-0 flex-1 overflow-y-auto p-5">
              {summary && <div className="insight-card insight-card-summary mb-4 p-3 text-sm"><b><Icon name="sparkles" size={14} style={{ verticalAlign: "-2px" }} /> {language === "zh" ? "房间摘要" : "Room summary"}</b><p className="mb-0 mt-2 whitespace-pre-wrap break-words">{summary}</p></div>}
              {summaryLoading && <div className="insight-card insight-card-summary mb-4 p-3 text-sm" role="status"><b><Icon name="sparkles" size={14} style={{ verticalAlign: "-2px" }} /> {language === "zh" ? "房间摘要" : "Room summary"}</b><p className="mb-0 mt-2 text-[#8d99ad]">{language === "zh" ? "正在生成摘要…" : "Generating summary…"}</p></div>}
              {quietSummary && <div className="insight-card insight-card-warm mb-4 p-3 text-sm"><div className="flex justify-between"><b><Icon name="filter" size={14} style={{ verticalAlign: "-2px" }} /> {language === "zh" ? "聊天降噪" : "Noise reduction"}</b><button onClick={() => setQuietSummary("")} aria-label="×"><Icon name="x" size={16} /></button></div><p className="mb-0 mt-2 whitespace-pre-wrap break-words">{quietSummary}</p></div>}
              {quietSummaryLoading && <div className="insight-card insight-card-warm mb-4 p-3 text-sm" role="status"><div className="flex justify-between"><b><Icon name="filter" size={14} style={{ verticalAlign: "-2px" }} /> {language === "zh" ? "聊天降噪" : "Noise reduction"}</b></div><p className="mb-0 mt-2 text-[#8d99ad]">{language === "zh" ? "正在整理…" : "Reducing noise…"}</p></div>}
              {digest && <div className="insight-card insight-card-digest mb-4 p-3 text-sm"><div className="flex justify-between"><b><Icon name="calendar" size={14} style={{ verticalAlign: "-2px" }} /> {language === "zh" ? (digest.period === "week" ? "家庭周报" : "家庭日报") : (digest.period === "week" ? "Family weekly digest" : "Family daily digest")}</b><button onClick={() => setDigest(null)} aria-label="×"><Icon name="x" size={16} /></button></div><p className="mb-1 mt-2">{digest.message_count} {language === "zh" ? "条消息" : "messages"} · {digest.open_actions.length} {language === "zh" ? "项未完成" : "open actions"}</p>{digest.upcoming_events.length > 0 && <p className="mb-1 break-words"><Icon name="calendar" size={12} style={{ verticalAlign: "-2px" }} /> {digest.upcoming_events.map((e:Obj) => e.title).join(" · ")}</p>}{digest.highlights.slice(-3).map((h:Obj,index:number) => <p key={index} className="mb-0 break-words text-[var(--text-soft)]">• {h.content}</p>)}</div>}
              {messages.length === 0 && (
                <Empty
                  icon={<Icon name="message" size={40} />}
                  title={
                    search ? (language === "zh" ? "没有找到匹配消息" : "No matching messages") : t("room.start")
                  }
                  text={
                    search
                      ? (language === "zh" ? "换一个关键词试试。" : "Try a different search.")
                      : t("room.empty")
                  }
                />
              )}{" "}
              {search && messages.length === 500 && (
                <p className="mb-3 text-center text-xs text-[#8d99ad]">{language === "zh" ? "仅显示前 500 条匹配结果，试试更具体的关键词。" : "Showing the first 500 matches. Try a more specific search."}</p>
              )}
              {messages.map((m, index) => (
                <Fragment key={m.id}>
                {unread && m.id === unread.firstId && (
                  <div data-unread-divider className="my-3 flex items-center gap-3 text-xs text-[#b9b2ff]">
                    <span className="h-px flex-1 bg-[#8b7cf6]" />
                    <span>{unread.count} {language === "zh" ? "条未读消息" : unread.count === 1 ? "new message" : "new messages"}</span>
                    <span className="h-px flex-1 bg-[#8b7cf6]" />
                  </div>
                )}
                <Message
                  m={m}
                  grouped={!search && !(unread && m.id === unread.firstId) && sameMessageGroup(messages[index - 1], m) && !Object.values(runs).some((r) => r.messageId === messages[index - 1]?.id && r.gid === gid)}
                  mine={m.sender_id === me?.id}
                  readByOther={!!readReceipts[m.id]}
                  onVisible={() => markMessageVisible(m)}
                  name={nameOf(m)}
                  onReply={() => {
                    if (editing) editDraftsRef.current[editing.id] = text;
                    setReply(m);
                    setEditing(null);
                    // Swipe-to-reply (round 1054) opens the reply strip;
                    // put the caret in the composer so the user can type
                    // straight away. Same for the ⋯ menu Reply item.
                    window.setTimeout(() => composer.current?.focus(), 0);
                  }}
                  onEdit={() => {
                    if (editing && editing.id !== m.id) editDraftsRef.current[editing.id] = text;
                    setEditing(m);
                    setReply(null);
                    setText(editDraftsRef.current[m.id] ?? m.content);
                  }}
                  onDelete={async () => {
                    if (confirm("Delete this message?")) {
                      const gen = sessionGenRef.current;
                      await call(`/groups/${gid}/messages/${m.id}`, token, {
                        method: "DELETE",
                      }).catch(failIfCurrent(gen));
                    }
                  }}
                  onDownload={downloadAttachment}
                  onOpenAttachment={loadAttachment}
                  onZoom={(url: string) => setLightbox({ src: url, mid: m.id })}
                  onBodyClick={search ? () => exitSearchAndJump(m.id) : undefined}
                  onPin={async () => { const gen = sessionGenRef.current; const result = await call(`/groups/${gid}/messages/${m.id}/pin`, token, { method: "POST" }).catch(failIfCurrent(gen)); if (result && gen === sessionGenRef.current) setMessages((old) => old.map((item) => item.id === m.id ? result : item)); }}
                  onSave={async () => { const gen = sessionGenRef.current; const result = await call(`/groups/${gid}/messages/${m.id}/save`, token, { method: "POST" }).catch(failIfCurrent(gen)); if (result && gen === sessionGenRef.current) { setMessages((old) => old.map((item) => item.id === m.id ? { ...item, saved: result.active } : item)); if (showHighlights) await loadHighlights(); } }}
                  onForward={async (prefix: string | null) => { const gen = sessionGenRef.current; await call(`/groups/${gid}/messages/${m.id}/forward`, token, { method: "POST", body: JSON.stringify({ content_prefix: prefix || null }) }).catch(failIfCurrent(gen)); }}
                  onHistory={async () => { const gen = sessionGenRef.current; const history = await call(`/groups/${gid}/messages/${m.id}/history`, token).catch(failIfCurrent(gen)); if (history && gen === sessionGenRef.current) alert(history.length ? history.map((item: Obj) => `${formatMoment(parseServerTime(item.created_at), language, "datetime")}\n${item.content}`).join("\n\n") : (language === "zh" ? "没有编辑历史" : "No edit history")); }}
                  canPin={ctx.my_role === "owner"}
                  canShare={m.sender_id === me?.id || ctx.my_role === "owner"}
                  // Translate needs a non-mock helper; without one the menu
                  // item could never work (it always failed with an error
                  // banner in rooms that only have the demo helper).
                  canTranslate={(ctx.agents || []).some((x: Obj) => x.provider !== "mock")}
                  onTranslate={translateMessage}
                  onTranslateError={fail}
                  sessionGenRef={sessionGenRef}
                  onReact={async (emoji: string) => {
                    const gen = sessionGenRef.current;
                    const result = await call(`/groups/${gid}/messages/${m.id}/reactions`, token, { method: "POST", body: JSON.stringify({ emoji }) }).catch(failIfCurrent(gen));
                    if (result && gen === sessionGenRef.current) setMessages((old) => old.map((item) => item.id === m.id ? { ...item, reactions: result.reactions } : item));
                  }}
                  onRemember={async () => {
                    const gen = sessionGenRef.current;
                    const result = await call(`/groups/${gid}/messages/${m.id}/remember`, token, { method: "POST", body: JSON.stringify({ visibility: "group" }) }).catch(failIfCurrent(gen));
                    return !!result && gen === sessionGenRef.current;
                  }}
                  onFeedback={(rating: number) => { const gen = sessionGenRef.current; const prev = feedbackQueueRef.current.get(m.id) || Promise.resolve(); const next = prev.then(async () => { const result = await call(`/groups/${gid}/messages/${m.id}/feedback`, token, { method: "POST", body: JSON.stringify({ rating }) }).catch(failIfCurrent(gen)); if (result && gen === sessionGenRef.current) setMessages((old) => old.map((item) => item.id === m.id ? { ...item, my_feedback: rating } : item)); }); feedbackQueueRef.current.set(m.id, next); return next; }}
                  onShare={async () => { const gen = sessionGenRef.current; const result = await call(`/groups/${gid}/messages/${m.id}/share`, token, { method: "POST", body: JSON.stringify({ expires_hours: 72 }) }); if (gen !== sessionGenRef.current) return ""; const url = `${window.location.origin}${result.url}`; try { await navigator.clipboard?.writeText(url); } catch {} return url; }}
                />
                {Object.entries(runs)
                  .filter(([, r]) => r.messageId === m.id && r.gid === gid)
                  .map(([aid, r]) => renderRunCard(aid, r))}
                </Fragment>
              ))}
              {Object.entries(runs)
                .filter(([, r]) => !r.messageId && r.gid === gid)
                .map(([aid, r]) => renderRunCard(aid, r))}
              {!stuck && (
                <div className="sticky bottom-4 z-10 flex justify-center">
                  <button
                    type="button"
                    onClick={() => { scrollToBottom(); setStuckBoth(true); catchUp(); }}
                    className="rounded-full border border-[#30394b] bg-[#252b3b] px-4 py-2 text-sm text-[#b9b2ff] shadow-2xl"
                  >
                    <Icon name="arrow-down" size={16} style={{ verticalAlign: "-2px" }} /> {language === "zh" ? "最新消息" : "Latest messages"}
                  </button>
                </div>
              )}
            </div>
            {error && (
              <div className={`app-error mx-4 rounded-lg p-2 text-sm${error === OFFLINE_SAVED_EN || error === OFFLINE_SAVED_ZH ? " app-error-pending" : ""}`} role="alert">
                {error}
                <button onClick={() => setError("")} className="float-right" aria-label="×">
                  <Icon name="x" size={16} />
                </button>
              </div>
            )}
            {pendingSendCount > 0 && (
              <div className="pending-send-strip mx-4 mt-2 rounded-lg p-2 text-sm" role="status">
                {language === "zh"
                  ? `⚠ ${pendingSendCount} 条消息尚未发送，网络恢复后将自动发送。`
                  : `⚠ ${pendingSendCount} ${pendingSendCount === 1 ? "message" : "messages"} not sent yet — will send automatically when you are back online.`}
              </div>
            )}
            {(reply || editing) && (
              <div className="mx-4 mt-2 flex items-center justify-between rounded-xl bg-[#191f2c] px-3 py-2 text-xs">
                <span>
                  {editing
                    ? (language === "zh" ? "正在编辑消息" : "Editing message")
                    : (language === "zh" ? `回复 ${nameOf(reply!)}` : `Replying to ${nameOf(reply!)}`)}
                </span>
                <button
                  onClick={() => {
                    if (editing) delete editDraftsRef.current[editing.id];
                    setReply(null);
                    setEditing(null);
                    setText("");
                  }}
                  aria-label="×"
                >
                  <Icon name="x" size={16} />
                </button>
              </div>
            )}
            {attachment && (
              <div className="mx-4 mt-2 flex items-center justify-between rounded-xl border border-[#30394b] bg-[#191f2c] px-3 py-2 text-xs">
                <span><Icon name="paperclip" size={12} style={{ verticalAlign: "-2px" }} /> {attachment.name}</span>
                <button onClick={() => setAttachment(null)} className="link-action text-red-300">{language === "zh" ? "移除" : "Remove"}</button>
              </div>
            )}
            <div
              className="relative"
              onMouseEnter={() => { if (!runActive) setShowTray(true); }}
              onMouseLeave={() => { if (!trayPinned) setShowTray(false); }}
              onTouchStart={(e) => {
                const el = e.target as HTMLElement;
                if (el.closest("textarea, input, button")) return;
                if (trayTimer.current) window.clearTimeout(trayTimer.current);
                trayTimer.current = window.setTimeout(() => { if (!runActive) { setShowTray(true); loadSuggestions(); } }, 500);
              }}
              onTouchEnd={() => { if (trayTimer.current) { window.clearTimeout(trayTimer.current); trayTimer.current = null; } }}
              onTouchMove={() => { if (trayTimer.current) { window.clearTimeout(trayTimer.current); trayTimer.current = null; } }}
              onTouchCancel={() => { if (trayTimer.current) { window.clearTimeout(trayTimer.current); trayTimer.current = null; } }}
            >
            {!!suggestions.length && !mentionOpen && !reply && !editing && !runActive && showTray && <div className="tray-panel absolute bottom-full left-4 right-4 z-20 mb-2 flex gap-2 overflow-x-auto p-2 text-xs">{suggestions.map((s) => <button key={s.id} type="button" onClick={() => { setText(displaySuggestionPrompt(s, language)); setShowTray(false); setTrayPinned(false); composer.current?.focus(); }} className="whitespace-nowrap rounded-full border border-[#30394b] px-3 py-1 text-[#b9b2ff]"><Icon name="sparkles" size={12} style={{ verticalAlign: "-2px" }} /> {displaySuggestionTitle(s.title, language)}</button>)}<button type="button" onClick={() => { setShowTray(false); setTrayPinned(false); }} className="shrink-0 rounded-full border border-[#30394b] px-2 py-1" aria-label={language === "zh" ? "收起快捷建议" : "Hide quick suggestions"}><Icon name="x" size={16} /></button></div>}
            <form
              onSubmit={send}
              className="composer relative m-4 flex rounded-2xl border border-[#30394b] bg-[#121722] p-2 shadow-xl"
              aria-label={t("message.placeholder")}
            >
              {mentionOpen && (
                <div className="absolute bottom-full left-2 mb-2 w-64 rounded-xl border border-[#30394b] bg-[#171d29] p-1 shadow-2xl" role="listbox">
                  {mention.map((a: Obj, i: number) => (
                    <button
                      type="button"
                      key={a.id}
                      onClick={() => chooseMention(a)}
                      onMouseEnter={() => setMentionIndex(i)}
                      aria-selected={i === mentionIndex}
                      className={`block w-full break-words rounded-lg p-2 text-left ${i === mentionIndex ? "bg-[#252b3b]" : ""} hover:bg-[#252b3b]`}
                    >
                      <b><Icon name="sparkles" size={14} style={{ verticalAlign: "-2px" }} /> {a.name}</b>
                      <small className={`block ${i === mentionIndex ? "text-[#c8d2e0]" : "text-[#8d99ad]"}`}>
                        {displayRoleDescription(a.role_description, language)}
                      </small>
                    </button>
                  ))}
                </div>
              )}
              <textarea
                ref={composer}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setMentionIndex(0);
                  setMentionDismissed(false);
                }}
                onKeyDown={(e) => {
                  const composing = e.nativeEvent.isComposing || (e as any).keyCode === 229;
                  if (mentionOpen && !composing) {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setMentionIndex((i) => (i + 1) % mention.length);
                      return;
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setMentionIndex((i) => (i - 1 + mention.length) % mention.length);
                      return;
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      // Dismiss only the dropdown: don't let the
                      // keydown bubble to the window tray handler
                      // and close the pinned tray under it.
                      e.stopPropagation();
                      setMentionDismissed(true);
                      return;
                    }
                    if (e.key === "Enter" || e.key === "Tab") {
                      e.preventDefault();
                      chooseMention(mention[Math.min(mentionIndex, mention.length - 1)]);
                      return;
                    }
                  }
                  // During IME composition (e.g. picking a Chinese
                  // character with Enter), the key is for the IME, not
                  // for sending. isComposing / keyCode 229 cover that.
                  if (e.key === "Escape" && (reply || editing)) {
                    e.preventDefault();
                    // Cancel only reply/edit mode: don't let the
                    // keydown bubble to the window tray handler
                    // and close the pinned tray under it.
                    e.stopPropagation();
                    setReply(null);
                    setEditing(null);
                    return;
                  }
                  if (e.key === "Enter" && !e.shiftKey && !composing) {
                    e.preventDefault();
                    // An attachment still uploading has no id yet; sending
                    // now would silently drop it. The Send button is
                    // disabled for the same window; wait for the 📎 chip.
                    if (uploadingAttachment) return;
                    void send(undefined, e.currentTarget.value);
                  }
                }}
                placeholder={t("message.placeholder")}
                rows={1}
                className="flex-1 resize-none bg-transparent p-2 outline-none"
              />
              <input ref={filePicker} type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { const gen = sessionGenRef.current; uploadAttachment(f).catch(failIfCurrent(gen)); } }} />
              {!!suggestions.length && !mentionOpen && !reply && !editing && (
                <button type="button" onClick={() => { if (trayPinned) { setShowTray(false); setTrayPinned(false); } else { setShowTray(true); setTrayPinned(true); loadSuggestions(); } }} className="tray-toggle flex h-9 w-9 shrink-0 items-center justify-center self-end rounded-full bg-transparent text-lg shadow-none" title={language === "zh" ? "快捷建议" : "Quick suggestions"} aria-label={language === "zh" ? "快捷建议" : "Quick suggestions"} aria-expanded={showTray}><Icon name="sparkles" size={20} /></button>
              )}
              <button type="button" onClick={() => filePicker.current?.click()} className="flex h-9 w-9 shrink-0 items-center justify-center self-end rounded-full bg-transparent text-lg shadow-none" title={t("message.attach")}><Icon name="paperclip" size={20} /></button>
              {recording && <button type="button" onClick={() => cancelVoice()} className="flex h-9 w-9 shrink-0 items-center justify-center self-end rounded-full bg-transparent text-lg shadow-none" title={language === "zh" ? "取消录音" : "Discard recording"} aria-label={language === "zh" ? "取消录音" : "Discard recording"}><Icon name="x" size={20} /></button>}
              {/* Mic and Send share one slot (WhatsApp/Telegram pattern):
                  while typing the input takes the mic's ~36px and Send
                  is the primary action; with an empty input the mic
                  shows instead so voice stays one tap away. While
                  recording the slot is the stop toggle — it keeps the
                  "Record voice" title so the existing voice tests'
                  toggle locator still matches it. */}
              {recording ? (
                <button type="button" onClick={() => stopVoice()} className="flex h-9 w-9 shrink-0 items-center justify-center self-end rounded-full bg-transparent text-lg shadow-none recording-active" title={language === "zh" ? "录音" : "Record voice"}><Icon name="square" size={18} filled /></button>
              ) : text.trim() || editing ? null : (
                <button type="button" onClick={() => void startVoice()} className="flex h-9 w-9 shrink-0 items-center justify-center self-end rounded-full bg-transparent text-lg shadow-none" title={language === "zh" ? "录音" : "Record voice"}><Icon name="mic" size={20} /></button>
              )}
              {uploadingAttachment && <span className="self-end px-1 py-2 text-xs text-[#8d99ad]">{language === "zh" ? "正在上传…" : "Uploading…"}</span>}
              {/* Send is an icon (send / check SVG), not a text button: the text
                  "发送" cost ~69px and squeezed the input to 186px at
                  390px. The accessible name stays "Send"/"Save" via
                  aria-label, so the existing getByRole("Send") tests
                  still match. It shares the mic's slot: hidden with an
                  empty input (nothing to send — the mic shows instead)
                  and while recording (stopping the take is the primary
                  action then). */}
              {!recording && (text.trim() || editing) && (
                <button
                  type="button"
                  onClick={() => void send(undefined, composer.current?.value)}
                  disabled={busy || uploadingAttachment}
                  title={uploadingAttachment ? (language === "zh" ? "正在上传附件…" : "Uploading attachment…") : undefined}
                  aria-label={editing ? t("message.save") : t("message.send")}
                  className="send-btn flex h-9 w-9 shrink-0 items-center justify-center self-end rounded-full bg-[#8b7cf6] text-lg shadow-none disabled:opacity-40"
                >
                  {editing ? <Icon name="check" size={20} /> : <Icon name="send" size={20} />}
                </button>
              )}
            </form>
            </div>
          </>
        )}
      </section>
      {showContext && gid && (
        <ContextPanel
          key={`${me!.id}:${gid}`}
          active={panel}
          setActive={setPanel}
          ctx={ctx}
          token={token}
          gid={gid}
          me={me!}
          refresh={refresh}
          updateCtx={(updater: (current: Obj) => Obj) => {
            contextVersion.current += 1;
            setCtx(updater);
          }}
          fail={fail}
          sessionGenRef={sessionGenRef}
          onMessage={setDirectTarget}
          onAddHelper={() => { setDialog("agent"); setShowNotifications(false); }}
          onCollapse={() => setShowContext(false)}
        />
      )}{" "}
      {dialog === "invite" && (
        <InviteDialog
          me={me}
          token={token}
          gid={gid}
          close={() => setDialog(null)}
          done={refresh}
          fail={fail}
          sessionGenRef={sessionGenRef}
        />
      )}{" "}
      {dialog === "agent" && (
        <AgentDialog
          me={me}
          token={token}
          gid={gid}
          close={() => setDialog(null)}
          done={refresh}
          fail={fail}
          sessionGenRef={sessionGenRef}
        />
      )}{" "}
      {shareLinksOpen && (
        <ShareLinksDialog
          token={token}
          gid={gid}
          messages={messages}
          close={() => setShareLinksOpen(false)}
          fail={fail}
          sessionGenRef={sessionGenRef}
          shareLinksLoadRef={shareLinksLoadRef}
        />
      )}{" "}
      {/* The DM header must track live ctx.members: directTarget is the
          member object snapshotted when the dialog opens, so a rename
          while the dialog stays open would otherwise leave the header
          on the old name (round 1043). The 2s ctx refresh re-renders
          this with the fresh member; fall back to the snapshot if the
          member has left the room. */}
      {directTarget && (
        <DirectDialog token={token} me={me} sessionGenRef={sessionGenRef} target={(ctx.members || []).find((m: Obj) => m.id === directTarget.id) ?? directTarget} close={() => setDirectTarget(null)} fail={fail} lightboxOpen={!!lightbox} onZoom={(url: string) => setLightbox({ src: url, mid: null })} />
      )}
      {createRoomOpen && (
        <div className="fixed inset-0 z-50 grid grid-cols-1 place-items-center bg-black/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && setCreateRoomOpen(false)}>
          {/* Success clears the name only if it still equals the
              submitted value, so a newer name typed while the
              create was in flight survives as a draft. */}
          <form
            className="w-full max-w-md rounded-2xl border border-[#30394b] bg-[#121722] p-5 shadow-2xl"
            onSubmit={async (e) => { e.preventDefault(); const v = createRoomName.trim(); if (!v) { setCreateRoomError(language === "zh" ? "房间名称不能为空。" : "Room name is required."); return; } if (await createGroup(v)) { setCreateRoomOpen(false); setCreateRoomName((current) => (current.trim() === v ? "" : current)); setCreateRoomError(""); } }}
          >
            <div className="mb-3 flex justify-between"><h2 className="m-0 text-base font-bold">{language === "zh" ? "新建房间" : "Create room"}</h2><button type="button" onClick={() => setCreateRoomOpen(false)} aria-label="×"><Icon name="x" size={16} /></button></div>
            <input autoFocus value={createRoomName} onChange={(e) => { setCreateRoomName(e.target.value); setCreateRoomError(""); }} placeholder={language === "zh" ? "房间名称" : "Room name"} className="field" required />
            {createRoomError && <p className="mt-2 text-xs text-red-300">{createRoomError}</p>}
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" onClick={() => setCreateRoomOpen(false)}>{language === "zh" ? "取消" : "Cancel"}</button>
              <button type="submit" className="small-primary">{language === "zh" ? "创建" : "Create"}</button>
            </div>
          </form>
        </div>
      )}
      {renameRoomOpen && (
        <div className="fixed inset-0 z-50 grid grid-cols-1 place-items-center bg-black/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && setRenameRoomOpen(false)}>
          <form
            className="w-full max-w-md rounded-2xl border border-[#30394b] bg-[#121722] p-5 shadow-2xl"
            onSubmit={(e) => { e.preventDefault(); const v = renameRoomName.trim(); if (!v) { setRenameRoomError(language === "zh" ? "房间名称不能为空。" : "Room name is required."); return; } const gen = sessionGenRef.current; const targetGid = gid; renameSaveQueueRef.current = renameSaveQueueRef.current.then(async () => { try { await call(`/groups/${targetGid}/name`, token, { method: "PATCH", body: JSON.stringify({ name: v }) }); if (gen !== sessionGenRef.current) return; setRenameRoomOpen(false); const key = `${me?.id ?? ""}:${targetGid}`; if (renameRoomDrafts.get(key)?.draft.trim() === v) renameRoomDrafts.delete(key); setRenameRoomName((current) => (current.trim() === v ? "" : current)); setRenameRoomError(""); await refresh(); } catch (err) { if (gen === sessionGenRef.current) fail(err); } }); }}
          >
            <div className="mb-3 flex justify-between"><h2 className="m-0 text-base font-bold">{language === "zh" ? "重命名房间" : "Rename room"}</h2><button type="button" onClick={() => setRenameRoomOpen(false)} aria-label="×"><Icon name="x" size={16} /></button></div>
            <input autoFocus value={renameRoomName} onChange={(e) => { const draft = e.target.value; setRenameRoomName(draft); setRenameRoomError(""); const base = groups.find((g) => g.id === gid)?.name || ""; const key = `${me?.id ?? ""}:${gid}`; if (draft && draft !== base) renameRoomDrafts.set(key, { base, draft }); else renameRoomDrafts.delete(key); }} placeholder={language === "zh" ? "房间名称" : "Room name"} className="field" required />
            {renameRoomError && <p className="mt-2 text-xs text-red-300">{renameRoomError}</p>}
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" onClick={() => setRenameRoomOpen(false)}>{language === "zh" ? "取消" : "Cancel"}</button>
              <button type="submit" className="small-primary">{language === "zh" ? "保存" : "Save"}</button>
            </div>
          </form>
        </div>
      )}
      {lightbox && (
        <div role="dialog" aria-label={language === "zh" ? "图片预览" : "Image preview"} className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-4" onMouseDown={(e) => e.target === e.currentTarget && setLightbox(null)}>
          <button type="button" aria-label={language === "zh" ? "关闭" : "Close"} onClick={() => setLightbox(null)} className="link-action icon-close absolute right-4 top-4 rounded-full border border-[#30394b] bg-[#171d29] text-lg"><Icon name="x" size={18} /></button>
          <img src={lightbox.src} alt="" className="lightbox-image rounded-xl" />
        </div>
      )}
    </main>
    </LanguageContext.Provider>
  );
}

function Auth({ registering, setRegistering, inviteToken, setInviteToken, inviteEmail, inviteInvalid, authEmail, setAuthEmail, prefillPassword, onSubmit, error, notice }: any) {
  const { language, setLanguage, t } = useI18n();
  const passwordRef = useRef<HTMLInputElement>(null);
  const [showPassword, setShowPassword] = useState(false);
  // The display-name input only exists in register mode, so an
  // uncontrolled value dies when the user flips to sign-in and
  // back; keep it in state like the email field (round 1255).
  const [authName, setAuthName] = useState("");
  // Same for the accept-terms checkbox: register-only and
  // uncontrolled, so flipping to sign-in and back cleared
  // the tick (round 1267).
  const [acceptTerms, setAcceptTerms] = useState(false);
  useEffect(() => { if (prefillPassword && passwordRef.current) passwordRef.current.value = prefillPassword; }, [prefillPassword]);
  return (
    <main className="auth-shell min-h-screen grid place-items-center bg-[radial-gradient(circle_at_top,#263d32,#111714_42%)] p-4">
      <form
        onSubmit={onSubmit}
        className="auth-card w-[min(420px,92vw)] rounded-3xl border border-white/10 bg-[#121722]/95 p-8 shadow-2xl"
      >
        <h1 className="auth-brand m-0 flex items-center gap-3 text-3xl font-bold"><b><img src="/logo.svg" alt="" className="h-9 w-9" /></b> Hearthroom</h1>
        <p className="text-[#8d99ad]">{t("app.tagline")}</p>
        {registering && (
          <input
            name="name"
            value={authName}
            onChange={(event) => setAuthName(event.target.value)}
            placeholder={t("auth.name")}
            autoComplete="name"
            className="field mt-5"
            required
          />
        )}
        <input
          name="email"
          type="email"
          value={authEmail}
          onChange={(event) => setAuthEmail(event.target.value)}
          readOnly={registering && Boolean(inviteEmail)}
          placeholder={t("auth.email")}
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          className="field mt-3"
          required
        />
        <div className="relative mt-3">
          <input
            ref={passwordRef}
            name="password"
            type={showPassword ? "text" : "password"}
            placeholder={t("auth.password")}
            autoComplete={registering ? "new-password" : "current-password"}
            aria-describedby={registering ? "password-safety-note" : undefined}
            minLength={7}
            className="field"
            style={{ paddingRight: "4.5rem" }}
            required
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? (language === "zh" ? "隐藏密码" : "Hide password") : (language === "zh" ? "显示密码" : "Show password")}
            className="link-action absolute right-1 top-1/2 -translate-y-1/2 text-sm text-[#8d99ad]"
          >
            {showPassword ? (language === "zh" ? "隐藏" : "Hide") : (language === "zh" ? "显示" : "Show")}
          </button>
        </div>
        {registering && (
          <div className="mt-3">
            <label htmlFor="invite-token" className="mb-1 block text-xs font-medium text-[var(--text-soft)]">
              {t("auth.invite")}
            </label>
            <input
              id="invite-token"
              name="invite_token"
              value={inviteToken}
              onChange={(event) => setInviteToken(event.target.value.trim())}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={256}
              className="field"
              aria-describedby="invitation-help"
            />
            <p id="invitation-help" className="mt-1.5 text-xs leading-relaxed text-[var(--muted)]">
              {inviteEmail
                ? `✓ ${t("auth.invite.loaded")} · ${inviteEmail}`
                : inviteInvalid
                  ? (language === "zh" ? "邀请链接无效或已过期。" : "This invitation link is invalid or expired.")
                  : t("auth.invite.help")}
            </p>
          </div>
        )}
        {registering && (
          <p id="password-safety-note" className="mt-2 text-xs leading-relaxed text-[#68756f]">
            {t("auth.password.help")}
          </p>
        )}
        {registering && <label className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-[var(--text-soft)]"><input name="accept_terms" type="checkbox" required checked={acceptTerms} onChange={(event) => setAcceptTerms(event.target.checked)} className="mt-0.5"/><span>{language === "zh" ? "我同意" : "I agree to the"} <a href="/terms" className="text-[var(--accent-text)]">{language === "zh" ? "服务条款" : "Terms"}</a> {language === "zh" ? "和" : "and"} <a href="/privacy" className="text-[var(--accent-text)]">{language === "zh" ? "隐私政策" : "Privacy Policy"}</a>.</span></label>}
        {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
        {notice && <p role="status" className="text-sm text-[var(--accent-text)]">{notice}</p>}
        <button className="mt-5 w-full rounded-xl bg-[#8b7cf6] p-3 font-semibold">
          {registering ? t("auth.create") : t("auth.signin")}
        </button>
        <button
          type="button"
          onClick={() => setRegistering(!registering)}
          className="link-action mt-1 w-full text-sm text-[#a99dfb]"
        >
          {registering
            ? t("auth.switch.signin")
            : t("auth.switch.create")}
        </button>
        {!registering && <a href="/forgot-password" className="link-action mt-1 w-full text-sm text-[var(--accent-text)]">{language === "zh" ? "忘记密码？" : "Forgot password?"}</a>}
        <button type="button" onClick={() => setLanguage(language === "en" ? "zh" : "en")} className="link-action mt-1 w-full text-sm text-[#8d99ad]">
          {t("language.switch")}
        </button>
        <nav aria-label="Legal" className="mt-3 flex flex-wrap justify-center gap-1 border-t border-[var(--line)] pt-2 text-xs text-[var(--muted)]">{!registering && <><a href="/privacy" className="link-action">Privacy</a><a href="/terms" className="link-action">Terms</a></>}<a href="/data-deletion" className="link-action">Data deletion</a></nav>
      </form>
    </main>
  );
}
function Welcome({ onDemo, onCreate }: any) {
  const { language, setLanguage, t } = useI18n();
  return (
    <div className="welcome-shell grid h-full place-items-center p-5 sm:p-8">
      <div className="welcome-card max-w-xl p-7 text-center sm:p-10">
        <div className="welcome-kicker">{language === "zh" ? "共享空间" : "A shared space"}</div>
        <button
          type="button"
          onClick={() => setLanguage(language === "en" ? "zh" : "en")}
          className="link-action mt-2 text-sm text-[var(--accent-text)]"
        >
          {t("language.switch")}
        </button>
        <h2 className="mt-4 text-3xl font-bold">{t("welcome.title")}</h2>
        <p className="text-[#8d99ad]">{t("welcome.body")}</p>
        <div className="mt-6 flex flex-col items-center gap-2">
          <button
            onClick={onCreate}
            className="rounded-xl bg-[#8b7cf6] px-5 py-3 font-semibold"
          >
            {t("welcome.create")}
          </button>
          <button
            onClick={onDemo}
            className="px-2 py-1 text-sm text-[var(--accent-text)] underline-offset-2 hover:underline"
          >
            {t("welcome.demo")}
          </button>
        </div>
      </div>
    </div>
  );
}
function HighlightList({ title, items, empty, onChoose }: any) {
  const { language } = useI18n();
  return <section className="mb-4"><h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#8d99ad]">{title}</h3>{items.length === 0 ? <p className="text-xs text-[#8d99ad]">{empty}</p> : items.map((item: Obj) => <button key={item.id} onClick={() => onChoose(item)} className="mb-2 block w-full rounded-lg border border-[#30394b] p-2 text-left text-sm hover:bg-[#252b3b]"><span className="line-clamp-2 break-words">{item.content}</span><small className="mt-1 block text-[#8d99ad]">{formatMoment(parseServerTime(item.created_at), language, "datetime")}</small></button>)}</section>;
}
// Strip the baked "> Replying to …" quote from a reply's stored content so
// the original is shown once (in the ↪ block). The baked prefix is
// "> Replying to {name}: {first 160 chars of the original}\n\n". A regex
// cannot find its end reliably: the quoted 160 chars can themselves
// contain a blank line (multi-paragraph original), and a non-greedy match
// then stops early and leaves the rest of the quote in the body (seen live
// 2026-11-05: replying to a multi-paragraph message re-rendered the quoted
// paragraph in the body). Reconstruct the exact prefix from the reply
// target instead; fall back to the regex for replies baked before the
// original was edited.
function stripBakedQuote(content: string, replyToContent?: string) {
  const head = content.match(/^> Replying to [^\n]*?: /);
  const quoted = (replyToContent || "").slice(0, 160);
  if (head && quoted) {
    const rest = content.slice(head[0].length);
    if (rest.startsWith(quoted + "\n\n")) return rest.slice(quoted.length + 2);
  }
  return content.replace(/^> Replying to [\s\S]*?\n\n/, "");
}
// Backend run errors arrive in English (run.error is rendered verbatim)
// while the run-card chrome is already translated, so in zh mode the
// failure body was English. Map the known provider strings; the
// provider's own detail after the colon in a "request failed" line is
// kept as-is (round 9 round 3).
function localizeRunError(err: string, language: string): string {
  if (language !== "zh") return err;
  const exact: Record<string, string> = {
    "Cannot reach Ollama. Start Ollama and verify OLLAMA_BASE_URL.": "无法连接 Ollama，请启动 Ollama 并检查 OLLAMA_BASE_URL。",
    "Cannot reach the Gemini model service": "无法连接 Gemini 模型服务",
    "Cannot reach the OpenAI model service": "无法连接 OpenAI 模型服务",
    "Cannot reach the Anthropic model service": "无法连接 Anthropic 模型服务",
    "Cannot reach the ChatGPT model service": "无法连接 ChatGPT 模型服务",
    "Configured model service is unreachable": "无法连接已配置的模型服务",
    "Agent generation failed": "助手生成失败",
    "Generation timed out; try again": "生成超时，请重试。",
    "AI server is busy; try again shortly": "AI 服务器正忙，请稍后再试。",
    "OpenAI API key is not configured": "未配置 OpenAI API 密钥",
    "Gemini API key is not configured": "未配置 Gemini API 密钥",
    "Anthropic API key is not configured": "未配置 Anthropic API 密钥",
    "Ollama returned an empty response": "Ollama 返回了空回复",
    "Gemini returned an empty response": "Gemini 返回了空回复",
    "ChatGPT returned an empty response": "ChatGPT 返回了空回复",
    "Ollama did not respond in time": "Ollama 未在规定时间内回复",
    "OpenAI did not respond in time": "OpenAI 未在规定时间内回复",
    "Gemini did not respond in time": "Gemini 未在规定时间内回复",
    "Anthropic did not respond in time": "Anthropic 未在规定时间内回复",
    "Model service did not respond in time": "模型服务未在规定时间内回复",
    "ChatGPT did not respond in time": "ChatGPT 未在规定时间内回复",
    "Ollama returned invalid streaming data": "Ollama 返回了无效的流式数据",
    "Gemini returned an invalid response": "Gemini 返回了无效的回复",
    "OpenAI returned an invalid response": "OpenAI 返回了无效的回复",
    "Anthropic returned an invalid response": "Anthropic 返回了无效的回复",
    "Model service returned an invalid response": "模型服务返回了无效的回复",
    "ChatGPT returned invalid streaming data": "ChatGPT 返回了无效的流式数据",
    "ChatGPT stream ended before response.completed": "ChatGPT 流式回复在完成前中断",
    "ChatGPT did not complete the response": "ChatGPT 未完成回复",
    "Invalid Gemini model": "Gemini 模型无效",
    "No messages to respond to": "没有可回复的消息",
    "Connect ChatGPT before using this Agent": "请先连接 ChatGPT 再使用该助手",
    "OPENAI_COMPATIBLE_BASE_URL is not configured on the Hearthroom server": "服务器未配置 OPENAI_COMPATIBLE_BASE_URL",
    "This ChatGPT account is not eligible for subscription model access.": "该 ChatGPT 账号不符合订阅模型访问条件。",
    "Your ChatGPT plan usage limit has been reached. Check ChatGPT Settings → Usage.": "已达到 ChatGPT 套餐用量上限，请查看 ChatGPT 设置 → 用量。",
    "ChatGPT plan usage is temporarily unavailable.": "ChatGPT 套餐用量暂时不可用。",
    "ChatGPT plan usage limit has been reached.": "已达到 ChatGPT 套餐用量上限。",
    "Reconnect your ChatGPT account.": "请重新连接 ChatGPT 账号。",
    "Reconnect ChatGPT and approve plan usage.": "请重新连接 ChatGPT 并批准套餐用量。",
    "This request uses a capability that ChatGPT Subscription does not support.": "该请求使用了 ChatGPT 订阅不支持的功能。",
    "This model route is not available for ChatGPT Subscription.": "该模型路线不适用于 ChatGPT 订阅。",
  };
  if (exact[err]) return exact[err];
  const m = err.match(/^(Ollama|Gemini|OpenAI|Anthropic|Model service|ChatGPT(?: Subscription)?) request failed \((\d+)\)(?:: (.*))?$/);
  if (m) {
    const provider = m[1] === "Model service" ? "模型服务" : m[1];
    return `${provider}请求失败（${m[2]}）${m[3] ? `：${m[3]}` : ""}`;
  }
  return err;
}
// Notification previews are composed server-side in English
// ("{label} mentioned you: {excerpt}"); the server never knows the
// recipient's per-browser language, so localize at render time from
// the notification kind (round 9 round 3).
function localizeNotificationPreview(preview: string, kind: string, language: string): string {
  if (language !== "zh") return preview;
  const sep = kind === "reply" ? " replied to your message: " : " mentioned you: ";
  const idx = preview.indexOf(sep);
  if (idx < 0) return preview;
  const verb = kind === "reply" ? "回复了你的消息：" : "提到了你：";
  return `${preview.slice(0, idx)}${verb}${preview.slice(idx + sep.length)}`;
}
// Generated share links park per message id (round
// 1269): the link box was Message-local state, so
// switching rooms unmounted the message and lost
// the link, forcing a second live share link to
// be minted. The message id is globally unique
// and the parked link was minted by this user and
// only renders under that message, so no account
// key is needed; a deleted message simply stops
// rendering (at most one entry per message).
const shareLinkDrafts = new Map<string, string>();
// Remembered checkmarks park per message id (round
// 1270): the marker was Message-local state, so
// switching rooms unmounted the message and lost
// the checkmark, inviting a second Remember tap
// that created a duplicate memory card. The
// message id is globally unique and the marker
// only renders under that message, so no account
// key is needed; a deleted message simply stops
// rendering (at most one entry per message).
const rememberedMessages = new Set<string>();
// Translation results park per message id (round
// 1271): the translated text was Message-local
// state, so switching rooms unmounted the message
// and lost it, and reading it again meant a second
// provider call for the same message. The message
// id is globally unique and the result only renders
// under that message, so no account key is needed;
// a deleted message simply stops rendering (at most
// one entry per message), and a reload still clears
// it since the map is module state only.
const translationDrafts = new Map<string, string>();
// Expanded image previews park per message id (round
// 1273): the blob URL was Message-local state, so
// switching rooms unmounted the message, collapsed the
// preview, and revoked the URL, and reading the picture
// again meant re-fetching the attachment. The message
// id is globally unique and the preview only renders
// under that message, so no account key is needed; the
// unmount effect must not revoke a parked URL, and
// hiding the preview clears the park by value so the
// effect revokes it then. A reload still clears it
// since the map is module state only. The DM dialog
// reuses this same map (round 1276): room and DM
// message ids are both uuid4, so they never collide,
// and closing the dialog used to collapse its expanded
// preview the same way; the dialog has no unmount
// revoke, so a parked URL survives reopening and Hide
// clears the park by value and revokes it then.
const imagePreviewDrafts = new Map<string, string>();
// Loaded voice players park per message id (round 1274):
// the blob URL was Message-local state and the speed
// select uncontrolled, so switching rooms unmounted the
// message, collapsed the player back to the Play button,
// revoked the URL, and reset the speed to 1x, and
// listening again meant re-fetching the attachment and
// re-picking the speed. The message id is globally
// unique and the player only renders under that message,
// so no account key is needed; the unmount effect must
// not revoke a parked URL. A reload still clears it
// since the map is module state only. The DM dialog
// reuses this same map (round 1275): room and DM
// message ids are both uuid4, so they never collide,
// and closing the dialog used to collapse its loaded
// player and reset its speed the same way.
const voicePlayerDrafts = new Map<string, { url: string; speed: string }>();
function Message({ m, grouped, mine, name, readByOther, onVisible, onReply, onEdit, onDelete, onDownload, onOpenAttachment, onZoom, onBodyClick, onPin, onSave, onForward, onHistory, canPin, canShare, canTranslate, onTranslate, onTranslateError, onReact, onRemember, onFeedback, onShare, sessionGenRef }: any) {
  const { language, t } = useI18n();
  // Replies store the quote baked into the content ("> Replying to …"),
  // while the ↪ block renders the same original again. Display the body
  // without the baked prefix so the original is shown once; the stored
  // content (agents, search, history) is untouched. Always strip, not
  // only when reply_to is present: the backend only returns reply_to
  // while the parent exists, so after the original is deleted the baked
  // prefix would otherwise leak back into the body as plain text (the
  // regex fallback in stripBakedQuote covers that case).
  const displayContent = stripBakedQuote(m.content, m.reply_to?.content);
  const [translation, setTranslation] = useState(() => translationDrafts.get(String(m.id)) || "");
  const [audioUrl, setAudioUrl] = useState(() => voicePlayerDrafts.get(String(m.id))?.url || "");
  const [audioSpeed, setAudioSpeed] = useState(() => voicePlayerDrafts.get(String(m.id))?.speed || "1");
  const [imageUrl, setImageUrl] = useState(() => imagePreviewDrafts.get(String(m.id)) || "");
  const audioRef = useRef<HTMLAudioElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  // Swipe-to-reply (round 1054, UX batch item 4): a horizontal swipe
  // of ~60px on a message opens the reply strip via onReply; a
  // vertical swipe is left alone so the thread still scrolls. The
  // swipe is armed once per touch and only fires while the gesture
  // stays horizontal-dominant; search-result rows (onBodyClick) skip
  // it so a swipe there never starts a reply by accident.
  const swipeRef = useRef<{ x: number; y: number; fired: boolean } | null>(null);
  const onVisibleRef = useRef(onVisible);
  const [translating, setTranslating] = useState(false);
  const [remembered, setRemembered] = useState(() => rememberedMessages.has(String(m.id)));
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareInfo, setShareInfo] = useState<{ url: string; copied: boolean } | { url: ""; error: true } | null>(() => { const parked = shareLinkDrafts.get(String(m.id)); return parked ? { url: parked, copied: false } : null; });
  // One share-link creation at a time (round 1174): tapping
  // Share message link again while the first POST was still
  // in flight created a second live share link.
  const shareSubmittingRef = useRef(false);
  // Same for forwarding (round 1176): a second Forward tap
  // while the first POST was in flight created a second
  // forwarded copy in the room.
  const forwardSubmittingRef = useRef(false);
  // Forwards queue in tap order (round 1238): the boolean
  // alone swallowed a second forward with a different note
  // tapped while the first forward was in flight.
  const forwardQueueRef = useRef<{ promise: Promise<void>; bodyKey: string } | null>(null);
  // Same for Remember (round 1177): a second Remember tap
  // while the first POST was in flight created a second
  // identical memory card.
  const rememberSubmittingRef = useRef(false);
  // Same for Pin (round 1178): the endpoint toggles, so a
  // second Pin tap while the first POST was in flight
  // toggled the pin straight back off.
  const pinSubmittingRef = useRef(false);
  // Same for Save (round 1179): the endpoint toggles, so a
  // second Save tap while the first POST was in flight
  // toggled the save straight back off.
  const saveSubmittingRef = useRef(false);
  // Same for quick reactions (round 1180): the endpoint
  // toggles, so tapping the same emoji again while the first
  // POST was in flight removed the reaction just added. The
  // guard is per emoji (round 1219): reactions are additive,
  // so a boolean guard silently swallowed a second, different
  // emoji tapped while the first POST was still in flight.
  const reactSubmittingRef = useRef<Set<string>>(new Set());
  // One delete at a time (round 1185): deleting again while
  // the first DELETE was in flight fired a second DELETE;
  // the message was already gone, so it 404'd and bannered
  // over a delete that had actually worked.
  const deleteSubmittingRef = useRef(false);
  // One translation at a time (round 1197): tapping
  // Translating… again while the first POST was still in
  // flight fired a second provider call for the same message.
  const translateSubmittingRef = useRef(false);
  // One preview fetch at a time (round 1199): the toggle
  // only flips to Hide image after the GET resolves, so a
  // second tap while it was in flight fetched the same
  // attachment again.
  const previewSubmittingRef = useRef(false);
  // One voice fetch at a time (round 1200): the play
  // button only swaps to a player after the GET resolves,
  // so a second tap while it was in flight fetched the
  // same attachment again.
  const voiceSubmittingRef = useRef(false);
  // One history fetch at a time (round 1201): reopening
  // the menu and tapping History again while the first
  // GET was in flight fired a second GET and stacked a
  // second alert.
  const historySubmittingRef = useRef(false);
  useEffect(() => {
    if (!menuOpen) return;
    // The message menu sits above floating panels (tray): one
    // Escape dismisses only the menu, mirroring the Back handler —
    // capture + stopPropagation keeps the keypress from also
    // reaching the panel underneath (round 1118).
    const onKey = (e: KeyboardEvent) => { if (e.key !== "Escape") return; e.stopPropagation(); setMenuOpen(false); };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [menuOpen]);
  // Quick reactions (round 1054, UX batch item 4): the per-message
  // header row (Reply + 5 emoji buttons) is gone; only the ⋯ toggle
  // stays in the header. Reactions now live at the top of the ⋯
  // menu, cut to 3 as the user specified; the posted reaction chips
  // under the message body (mt-2 below) are untouched.
  const quickReactions = ["👍", "❤️", "😂"];
  useEffect(() => { onVisibleRef.current = onVisible; }, [onVisible]);
  useEffect(() => () => { if (audioUrl && voicePlayerDrafts.get(String(m.id))?.url !== audioUrl) URL.revokeObjectURL(audioUrl); if (imageUrl && imagePreviewDrafts.get(String(m.id)) !== imageUrl) URL.revokeObjectURL(imageUrl); }, [audioUrl, imageUrl, m.id]);
  useEffect(() => { if (audioRef.current) audioRef.current.playbackRate = Number(audioSpeed); }, [audioUrl, audioSpeed]);
  const isAgent = m.sender_type === "agent";
  // System notes (the demo welcome) are stored with the reader as
  // sender, but they are not the reader's words: no right
  // alignment, no own bubble, no sent tick, no edit/delete
  // (round 1304, design review S13).
  const isSystem = m.kind === "system";
  const alignRight = !!mine && !isSystem && OWN_MESSAGES_ALIGN_RIGHT;
  useEffect(() => {
    if (mine || !articleRef.current || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.6)) onVisibleRef.current();
    }, { threshold: [0.6] });
    observer.observe(articleRef.current);
    return () => observer.disconnect();
  }, [m.id, mine]);
  return (
    <article ref={articleRef} data-message-id={m.id} data-sender-type={m.sender_type} data-message-kind={m.kind || undefined} data-grouped={grouped || undefined} className={`group relative flex gap-3 ${grouped ? "mb-2" : "mb-5"}${alignRight ? " msg-own-right" : ""}${onBodyClick ? " cursor-pointer" : ""}`} title={onBodyClick ? (language === "zh" ? "点击跳转到这条消息" : "Click to jump to this message") : undefined} onClick={onBodyClick ? (e) => { if ((e.target as HTMLElement).closest("button, a, input, select, textarea, img")) return; onBodyClick(); } : undefined} onTouchStart={(e) => { const t = e.touches[0]; swipeRef.current = { x: t.clientX, y: t.clientY, fired: false }; }} onTouchMove={(e) => { const s = swipeRef.current; if (!s || s.fired || onBodyClick) return; const t = e.touches[0]; const dx = t.clientX - s.x; const dy = t.clientY - s.y; if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy)) { s.fired = true; onReply(); } }} onTouchEnd={() => { swipeRef.current = null; }} onTouchCancel={() => { swipeRef.current = null; }}>
      {alignRight ? null : grouped ? (
        <div aria-hidden className="w-9 shrink-0" />
      ) : (
        <div
          className={`msg-avatar grid h-9 w-9 shrink-0 place-items-center rounded-[var(--radius-control)] font-semibold ${isSystem ? "msg-avatar-system" : isAgent ? "bg-[var(--accent)] text-[var(--accent-contrast)]" : "bg-[var(--avatar)] text-white"}`}
        >
          {isSystem ? <Icon name="message" size={18} /> : isAgent ? <Icon name="sparkles" size={18} /> : name[0]}
        </div>
      )}
      <div className={`min-w-0 flex-1${alignRight ? " flex flex-col items-end" : ""}`}>
        <div className={`msg-head flex items-center gap-2${grouped && !isAgent ? " msg-head-grouped" : ""}${grouped && isAgent ? " msg-head-agent-grouped" : ""}${alignRight && !grouped ? " w-full justify-end" : ""}`}>
          {isAgent && <span className="msg-ai-mark" aria-hidden>✦</span>}
          {!alignRight && (!grouped || isAgent) && <b className="min-w-0 truncate">{isSystem ? "Hearthroom" : name}</b>}
          {!grouped && (
            <time className="text-xs text-[var(--muted)]">
              {formatMoment(parseServerTime(m.created_at), language, "time")}
            </time>
          )}
          {m.is_edited && <span className="text-xs text-[var(--muted)]" title={language === "zh" ? "已编辑" : "Edited"}>({language === "zh" ? "已编辑" : "edited"})</span>}
          {m.is_pinned && <span className="text-xs" title={language === "zh" ? "已置顶" : "Pinned"} aria-label={language === "zh" ? "已置顶" : "Pinned"}><Icon name="pin" size={14} /></span>}
          {mine && !isSystem && <span className="text-xs text-[var(--muted)]" title={readByOther ? (language === "zh" ? "已读" : "Seen") : (language === "zh" ? "已发送" : "Sent")}>{readByOther ? "✓✓" : "✓"}</span>}
          <span className={`relative flex gap-1${alignRight ? "" : " ml-auto"}`}>
            <button onClick={() => setMenuOpen((v) => !v)} className="msg-action" aria-label={language === "zh" ? "更多操作" : "More actions"} aria-expanded={menuOpen}><Icon name="ellipsis" size={16} /></button>
            {menuOpen && (
              <>
                <button aria-hidden tabIndex={-1} onClick={() => setMenuOpen(false)} className="fixed inset-0 z-40 cursor-default" />
                <div role="menu" className="msg-menu absolute right-0 top-full z-50 mt-1 flex flex-col gap-1">
                  <div className="flex gap-1 border-b border-[#30394b] pb-1">
                    {quickReactions.map((emoji) => <button key={emoji} onClick={() => { setMenuOpen(false); if (reactSubmittingRef.current.has(emoji)) return; reactSubmittingRef.current.add(emoji); void onReact(emoji).finally(() => { reactSubmittingRef.current.delete(emoji); }); }} className="flex-1 rounded-md px-1 py-1 text-center text-lg hover:bg-[#dde5d6]" aria-label={language === "zh" ? `回应 ${emoji}` : `React ${emoji}`}>{emoji}</button>)}
                  </div>
                  <button onClick={() => { setMenuOpen(false); onReply(); }} className="msg-menu-item"><Icon name="reply" size={16} /> {t("message.reply")}</button>
                  <button
                    onClick={async () => { setMenuOpen(false); if (rememberSubmittingRef.current) return; rememberSubmittingRef.current = true; try { if (await onRemember()) { rememberedMessages.add(String(m.id)); setRemembered(true); } } finally { rememberSubmittingRef.current = false; } }}
                    className="msg-menu-item"
                  >
                    {remembered ? <Icon name="check" size={16} /> : <Icon name="star" size={16} />} {t("panel.memory")}
                  </button>
                  {canShare && <button onClick={() => { setMenuOpen(false); if (shareSubmittingRef.current) return; shareSubmittingRef.current = true; void onShare().then((url: string) => { if (url) shareLinkDrafts.set(String(m.id), url); setShareInfo({ url, copied: false }); }).catch(() => setShareInfo({ url: "", error: true })).finally(() => { shareSubmittingRef.current = false; }); }} className="msg-menu-item"><Icon name="arrow-up-right" size={16} /> {language === "zh" ? "分享消息链接" : "Share message link"}</button>}
                  <button onClick={() => { setMenuOpen(false); if (saveSubmittingRef.current) return; saveSubmittingRef.current = true; void onSave().finally(() => { saveSubmittingRef.current = false; }); }} className="msg-menu-item">{m.saved ? <Icon name="star" size={16} filled /> : <Icon name="star" size={16} />} {m.saved ? (language === "zh" ? "取消保存消息" : "Unsave message") : (language === "zh" ? "保存消息" : "Save message")}</button>
                  <button onClick={() => { setMenuOpen(false); const prefix = prompt(language === "zh" ? "添加一句话（可选）" : "Add a note (optional)"); const bodyKey = prefix || ""; const queued = forwardQueueRef.current; if (queued && queued.bodyKey === bodyKey) return; const prev = queued?.promise || Promise.resolve(); const next = prev.then(async () => { forwardSubmittingRef.current = true; try { await onForward(prefix); } finally { forwardSubmittingRef.current = false; } }); forwardQueueRef.current = { promise: next, bodyKey }; void next.then(() => { if (forwardQueueRef.current?.promise === next) forwardQueueRef.current = null; }); }} className="msg-menu-item"><Icon name="forward" size={16} /> {language === "zh" ? "转发消息" : "Forward message"}</button>
                  {m.sender_type === "human" && m.is_edited && <button onClick={() => { setMenuOpen(false); if (historySubmittingRef.current) return; historySubmittingRef.current = true; void Promise.resolve(onHistory()).finally(() => { historySubmittingRef.current = false; }); }} className="msg-menu-item">{language === "zh" ? "历史" : "History"}</button>}
                  {canPin && <button onClick={() => { setMenuOpen(false); if (pinSubmittingRef.current) return; pinSubmittingRef.current = true; void onPin().finally(() => { pinSubmittingRef.current = false; }); }} className="msg-menu-item">{m.is_pinned ? <Icon name="pin" size={16} /> : <Icon name="map-pin" size={16} />} {m.is_pinned ? (language === "zh" ? "取消置顶消息" : "Unpin message") : (language === "zh" ? "置顶消息" : "Pin message")}</button>}
                  {m.sender_type === "agent" && <>
                    <button onClick={() => { setMenuOpen(false); void onFeedback(5); }} className="msg-menu-item">{m.my_feedback === 5 ? <Icon name="check" size={16} /> : null}{language === "zh" ? "有帮助" : "Helpful"}</button>
                    <button onClick={() => { setMenuOpen(false); void onFeedback(1); }} className="msg-menu-item">{m.my_feedback === 1 ? <Icon name="check" size={16} /> : null}{language === "zh" ? "没帮助" : "Not helpful"}</button>
                  </>}
                  {canTranslate && <button
                    onClick={async () => {
                      setMenuOpen(false);
                      if (translateSubmittingRef.current) return;
                      translateSubmittingRef.current = true;
                      setTranslating(true);
                      const gen = sessionGenRef?.current;
                      try { const translated = await onTranslate(m.content); if (gen === sessionGenRef?.current) { if (translated) translationDrafts.set(String(m.id), translated); setTranslation(translated); } } catch (e) { if (gen === sessionGenRef?.current) onTranslateError(e); }
                      finally { translateSubmittingRef.current = false; if (gen === sessionGenRef?.current) setTranslating(false); }
                    }}
                    className="msg-menu-item"
                  >
                    {translating ? t("message.translating") : t("message.translate")}
                  </button>}
                  {mine && !isSystem && (
                    <>
                      <button onClick={() => { setMenuOpen(false); onEdit(); }} className="msg-menu-item">
                        {t("message.edit")}
                      </button>
                      <button onClick={() => { setMenuOpen(false); if (deleteSubmittingRef.current) return; deleteSubmittingRef.current = true; void Promise.resolve(onDelete()).finally(() => { deleteSubmittingRef.current = false; }); }} className="msg-menu-item text-[var(--danger)]">
                        {t("message.delete")}
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </span>
        </div>
        <div className={`message-body prose max-w-none break-words text-sm leading-6 ${isSystem ? "message-body-system" : mine ? "message-body-mine" : ""}${isAgent ? " message-body-agent" : ""}`}>
          {m.forwarded_from && <div className="mb-2 text-xs text-[#8d99ad]">↪ {language === "zh" ? "转发自" : "Forwarded from"} {m.forwarded_from.sender_name || (language === "zh" ? "原消息" : "original message")}</div>}
          {m.reply_to && <div title={m.reply_to.content} className="mb-2 line-clamp-2 rounded-lg border-l-2 border-[#8b7cf6] bg-[#171d29] p-2 text-xs text-[#8d99ad]">↪ {m.reply_to.content}</div>}
          <ReactMarkdown>{displayContent}</ReactMarkdown>
        </div>
        {shareInfo && (
          <div className="mt-2 rounded-lg border border-[#30394b] bg-[#171d29] p-2 text-xs">
            {"error" in shareInfo ? (
              <p className="text-red-300">{language === "zh" ? "分享链接创建失败，请重试" : "Failed to create share link"}</p>
            ) : (
              <>
                <p className="break-all text-[#b9b2ff]">{shareInfo.url}</p>
                <p className="mt-1 text-[#8d99ad]">{language === "zh" ? "链接 72 小时后过期" : "This link expires in 72 hours"}</p>
                <button onClick={async () => { try { await navigator.clipboard?.writeText(shareInfo.url); setShareInfo({ url: shareInfo.url, copied: true }); } catch { setShareInfo({ url: shareInfo.url, copied: false }); } }} className="link-action mt-1 text-[#b9b2ff]">{shareInfo.copied ? (language === "zh" ? "已复制" : "Copied") : (language === "zh" ? "复制链接" : "Copy link")}</button>
              </>
            )}
          </div>
        )}
        {m.attachment && (
          m.attachment.content_type?.startsWith("audio/") ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[#30394b] bg-[#171d29] p-2 text-xs text-[#b9b2ff]">
              {audioUrl ? <audio ref={audioRef} controls src={audioUrl} className="max-w-full" /> : <button onClick={async () => { if (voiceSubmittingRef.current) return; voiceSubmittingRef.current = true; const gen = sessionGenRef?.current; try { /* A fetch landing after sign-out is dropped by the generation guard below, so revoke its blob instead of leaking it for the page session (round 1297). */ const url = await onOpenAttachment(m.attachment.id); if (gen === sessionGenRef?.current) { if (url) voicePlayerDrafts.set(String(m.id), { url, speed: audioSpeed }); setAudioUrl(url); } else if (url) URL.revokeObjectURL(url); } catch (e) { if (gen === sessionGenRef?.current) onTranslateError(e); } finally { voiceSubmittingRef.current = false; } }} className="rounded-lg border border-[#30394b] px-3 py-2"><Icon name="play" size={14} style={{ verticalAlign: "-2px" }} /> {t("message.voice")}</button>}
              {audioUrl && <select value={audioSpeed} aria-label={t("message.voiceSpeed")} onChange={(e) => { setAudioSpeed(e.target.value); voicePlayerDrafts.set(String(m.id), { url: audioUrl, speed: e.target.value }); if (audioRef.current) audioRef.current.playbackRate = Number(e.target.value); }} className="compact-select border border-[#30394b] bg-[#0b0e14]"><option value="1">1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>}
              <button onClick={() => onDownload(m.attachment.id, m.attachment.name)} className="rounded-lg border border-[#30394b] px-2 py-1" aria-label={language === "zh" ? "下载" : "Download"}><Icon name="download" size={14} /></button>
            </div>
          ) : m.attachment.content_type?.startsWith("image/") ? <div className="mt-2"><button onClick={async () => { if (!imageUrl) { if (previewSubmittingRef.current) return; previewSubmittingRef.current = true; } const gen = sessionGenRef?.current; try { /* A fetch landing after sign-out is dropped by the generation guard below, so revoke its blob instead of leaking it for the page session (round 1284). */ const url = imageUrl ? "" : await onOpenAttachment(m.attachment.id); if (gen === sessionGenRef?.current) { if (url) imagePreviewDrafts.set(String(m.id), url); else if (imagePreviewDrafts.get(String(m.id)) === imageUrl) imagePreviewDrafts.delete(String(m.id)); setImageUrl(url); } else if (url) URL.revokeObjectURL(url); } catch (e) { if (gen === sessionGenRef?.current) onTranslateError(e); } finally { previewSubmittingRef.current = false; } }} className="rounded-lg border border-[#30394b] bg-[#171d29] px-3 py-2 text-left text-xs text-[#b9b2ff]"><Icon name="image" size={14} style={{ verticalAlign: "-2px" }} /> {imageUrl ? (language === "zh" ? "隐藏图片" : "Hide image") : (language === "zh" ? "预览图片" : "Preview image")}</button>{imageUrl && <img src={imageUrl} alt={m.attachment.name} onClick={() => onZoom(imageUrl)} title={language === "zh" ? "点击放大" : "Click to enlarge"} className="message-image-preview mt-2 cursor-zoom-in rounded-xl" />}</div> : <button onClick={() => onDownload(m.attachment.id, m.attachment.name)} className="mt-2 rounded-lg border border-[#30394b] bg-[#171d29] px-3 py-2 text-left text-xs text-[#b9b2ff]"><Icon name="paperclip" size={14} style={{ verticalAlign: "-2px" }} /> {m.attachment.name} · {Math.max(1, Math.round(m.attachment.size / 1024))} KB</button>
        )}
        {translation && <div className="mt-2 rounded-lg border border-[#30394b] bg-[#171d29] p-2 text-sm text-[#b9b2ff]">{translation}</div>}
        {!!m.reactions?.length && <div className="mt-2 flex gap-1">{m.reactions.map((r: Obj) => <span key={r.emoji} className="rounded-full border border-[#30394b] bg-[#171d29] px-2 py-0.5 text-xs">{r.emoji} {r.count}</span>)}</div>}
      </div>
    </article>
  );
}
function RunCard({ name, provider, run, onStop, onRetry }: any) {
  const { language } = useI18n();
  // Show when the run started and, while it is still generating, how long
  // it has been running. A stuck run used to look identical to a fresh
  // one; with elapsed seconds the user can tell at a glance.
  // Initialised from the prop, not Date.now(): calling an impure
  // function during render trips the React Compiler lint in CI.
  // startedAt is always set for real runs, so this is exact, not 0.
  const [now, setNow] = useState(run.startedAt ?? 0);
  useEffect(() => {
    if (run.status !== "Generating") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [run.status]);
  const elapsedSec = run.startedAt ? Math.max(0, Math.floor((now - run.startedAt) / 1000)) : null;
  const labels: Record<string, string> = language === "zh"
    ? { Generating: "正在思考", Failed: "遇到问题", Cancelled: "已停止", Quiet: "这次先不插话" }
    : { Generating: "Thinking", Failed: "Needs attention", Cancelled: "Stopped", Quiet: "Staying quiet this time" };
  const detail = run.status === "Quiet"
    ? (language === "zh" ? `已考虑是否参与。需要明确回复时，请直接输入 @${name}。` : `Considered joining in. Mention @${name} when you want a definite reply.`)
    : run.content;
  if (run.status === "Generating") {
    // Compact thinking pill (like a typing indicator): one line, no
    // streamed text, no start timestamp. Elapsed is exact; the ETA is
    // only a provider-based rough range, never a fake precise countdown:
    // local Ollama runs are CPU-bound (20-60s in practice), cloud
    // providers usually answer in seconds.
    const eta = provider === "ollama"
      ? (language === "zh" ? "预计 20–60 秒" : "est. 20–60s")
      : (language === "zh" ? "预计数秒到十几秒" : "est. seconds");
    return (
      <div className="agent-run-card agent-run-generating mb-2 ml-12 flex w-fit max-w-full items-center gap-2 rounded-full px-3 py-2 text-xs" role="status" aria-live="polite">
        <span className="flex items-end gap-1" aria-hidden="true">
          <span className="typing-dot" />
          <span className="typing-dot" style={{ animationDelay: "150ms" }} />
          <span className="typing-dot" style={{ animationDelay: "300ms" }} />
        </span>
        <span><Icon name="sparkles" size={14} style={{ verticalAlign: "-2px" }} /> {name} {labels[run.status] || run.status}</span>
        {elapsedSec !== null && <span className="text-[var(--muted)]">{elapsedSec}s</span>}
        <span className="text-[var(--muted)]">· {eta}</span>
        <button onClick={onStop} className="agent-run-action agent-run-stop">
          {language === "zh" ? "停止" : "Stop"}
        </button>
      </div>
    );
  }
  return (
    <div className={`agent-run-card agent-run-${(run.status || "").toLowerCase()} mb-5 ml-12 p-3`} role="status" aria-live="polite">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="agent-run-icon" aria-hidden="true"><Icon name="sparkles" size={16} /></span>
          <b className="min-w-0 truncate">{name}</b>
          <span className="agent-run-status">{labels[run.status] || run.status}</span>
          {run.startedAt && (
            <span className="text-xs text-[#8d99ad]">
              {formatMoment(run.startedAt, language, "time")}
              {run.status === "Generating" && elapsedSec !== null ? ` · ${elapsedSec}s` : ""}
            </span>
          )}
        </div>
        {run.status === "Generating" ? (
          <button onClick={onStop} className="agent-run-action agent-run-stop">
            {language === "zh" ? "停止" : "Stop"}
          </button>
        ) : run.status === "Failed" ? (
          <button onClick={onRetry} className="agent-run-action">
            {language === "zh" ? "重试" : "Retry"}
          </button>
        ) : null}
      </div>
      {detail && (
        <p className="agent-run-detail mb-0 mt-2 text-sm">{detail}</p>
      )}
      {run.error && <p className="agent-run-error mb-0 mt-2 text-sm">{localizeRunError(run.error, language)}</p>}
    </div>
  );
}
// Context-panel drafts park per (me, room) outside the
// panel component: collapsing the side panel unmounts
// ContextPanel entirely, so the draft state lifted here
// for tab switches (rounds 1245-1254) was still dropped
// on collapse and reopen. Keyed by me.id too so a draft
// never surfaces for a different account on this browser
// (same lesson as dmDrafts). The api_key field is never
// part of these drafts.
const contextPanelDrafts = new Map<string, any>();
function ContextPanel({
  active,
  setActive,
  ctx,
  token,
  gid,
  me,
  refresh,
  updateCtx,
  fail,
  sessionGenRef,
  onMessage,
  onAddHelper,
  onCollapse,
}: any) {
  const { language, t } = useI18n();
  const draftKey = `${me?.id ?? ""}:${gid}`;
  const parked = contextPanelDrafts.get(draftKey);
  // The memory create draft lives here (round 1245):
  // switching tabs unmounts MemoryPanel, and its local
  // form state took the unsaved draft with it.
  const [memoryCreateDraft, setMemoryCreateDraft] = useState(parked?.memoryCreateDraft ?? { v: "", expiry: "" });
  // Same for the memory edit state (round 1250): the
  // open edit form and its per-memory drafts lived in
  // MemoryPanel, so a tab switch closed the editor and
  // dropped the unsaved edit. ContextPanel is keyed by
  // gid, so this stays isolated per room.
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(parked?.editingMemoryId ?? null);
  const [memoryEditDrafts, setMemoryEditDrafts] = useState<Record<string, { content: string; validity: string; expiry: string }>>(parked?.memoryEditDrafts ?? {});
  // Same for the memory search filter (round 1254).
  const [memorySearch, setMemorySearch] = useState(parked?.memorySearch ?? "");
  // Same for the event edit state (round 1251).
  const [editingEventId, setEditingEventId] = useState<string | null>(parked?.editingEventId ?? null);
  const [eventEditDrafts, setEventEditDrafts] = useState<Record<string, { title: string; starts_at: string; ends_at: string; location: string; reminder_minutes: string }>>(parked?.eventEditDrafts ?? {});
  // Same for the helper edit state (round 1252). The
  // api_key field is never parked.
  const [editingAgentId, setEditingAgentId] = useState<string | null>(parked?.editingAgentId ?? null);
  const [agentEditDrafts, setAgentEditDrafts] = useState<Record<string, { name: string; role: string; model: string; system_instructions: string; temperature: string; max_output_tokens: string }>>(parked?.agentEditDrafts ?? {});
  // Same for the event create draft (round 1246).
  const [eventCreateDraft, setEventCreateDraft] = useState(parked?.eventCreateDraft ?? { title: "", starts_at: "", ends_at: "", location: "", reminder_minutes: "60" });
  // Same for the plan create draft (round 1247).
  const [planCreateDraft, setPlanCreateDraft] = useState(parked?.planCreateDraft ?? { title: "", description: "", policy: "all_humans" });
  // Same for the action create draft (round 1248).
  const [actionCreateDraft, setActionCreateDraft] = useState(parked?.actionCreateDraft ?? { v: "", dueAt: "", ownerId: me.id });
  // Same for the poll create draft (round 1249).
  const [pollCreateDraft, setPollCreateDraft] = useState(parked?.pollCreateDraft ?? { question: "", options: "" });
  // Same for unsaved poll choices (round 1253).
  const [pollChoices, setPollChoices] = useState<Record<string, string[]>>(parked?.pollChoices ?? {});
  useEffect(() => {
    contextPanelDrafts.set(draftKey, { memoryCreateDraft, editingMemoryId, memoryEditDrafts, memorySearch, editingEventId, eventEditDrafts, editingAgentId, agentEditDrafts, eventCreateDraft, planCreateDraft, actionCreateDraft, pollCreateDraft, pollChoices });
  }, [draftKey, memoryCreateDraft, editingMemoryId, memoryEditDrafts, memorySearch, editingEventId, eventEditDrafts, editingAgentId, agentEditDrafts, eventCreateDraft, planCreateDraft, actionCreateDraft, pollCreateDraft, pollChoices]);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const [stripScrollable, setStripScrollable] = useState(false);
  const [stripAtEnd, setStripAtEnd] = useState(true);
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const check = () => {
      setStripScrollable(el.scrollWidth > el.clientWidth + 1);
      setStripAtEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 1);
    };
    check();
    el.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    return () => { el.removeEventListener("scroll", check); window.removeEventListener("resize", check); };
  }, [language]);
  // Keep the active tab in view when the panel switches (round
  // 1294). Since round 1303 the strip wraps to two rows instead
  // of scrolling, so no tab hides past the right edge (design
  // review S7: Vote faded, Events fully hidden at 390px); the
  // scrollable fade/hint below now only guard narrower widths
  // where a label itself overflows its third.
  useEffect(() => {
    const el = stripRef.current;
    const tab = el?.querySelector<HTMLElement>("[data-active-tab='true']");
    tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);
  return (
    <aside className="context scroll min-h-0 overflow-y-auto border-l border-[#252c3a] bg-[#10151f]">
      <nav className="sticky top-0 z-10 flex items-start border-b border-[#252c3a] bg-[#10151f] p-2">
        <div ref={stripRef} className={`tab-strip flex min-w-0 flex-1 flex-wrap items-center ${stripScrollable ? "can-scroll" : ""}`}>
        {(["people", "memory", "decisions", "actions", "polls", "events"] as Panel[]).map((x) => (
          <button
            key={x}
            data-active-tab={active === x ? "true" : undefined}
            onClick={() => setActive(x)}
            className={`flex-1 basis-1/3 shrink-0 whitespace-nowrap rounded-lg px-1 py-2 text-xs capitalize ${active === x ? "bg-[#29243f] text-[#b9b2ff]" : "text-[#8d99ad]"}`}
          >
            {{ people: t("panel.people"), memory: t("panel.memory"), decisions: t("panel.plans"), actions: t("panel.next"), polls: t("panel.vote"), events: t("panel.events") }[x]}
          </button>
        ))}
        </div>
        {stripScrollable && !stripAtEnd && <button type="button" className="tab-scroll-hint shrink-0 rounded-lg px-1 py-2 text-[#8d99ad]" aria-label={language === "zh" ? "显示更多标签" : "Show more tabs"} title={language === "zh" ? "显示更多标签" : "Show more tabs"} onClick={() => stripRef.current?.scrollBy({ left: 140, behavior: "smooth" })}><Icon name="chevron-right" size={14} /></button>}
        <button onClick={onCollapse} className="drawer-collapse shrink-0 rounded-lg bg-[#191f2c] px-2 py-2 text-sm text-[#a99dfb] hover:bg-[#252b3b]" aria-label={language === "zh" ? "收起侧边栏" : "Collapse side panel"} title={language === "zh" ? "收起侧边栏" : "Collapse side panel"}><Icon name="chevron-right" size={18} /></button>
      </nav>
      <div className="p-4">
        {active === "people" && (
          <People
            ctx={ctx}
            token={token}
            gid={gid}
            refresh={refresh}
            updateCtx={updateCtx}
            fail={fail}
            me={me}
            onMessage={onMessage}
            onAddHelper={onAddHelper}
            sessionGenRef={sessionGenRef}
            editingAgentId={editingAgentId}
            setEditingAgentId={setEditingAgentId}
            agentEditDrafts={agentEditDrafts}
            setAgentEditDrafts={setAgentEditDrafts}
          />
        )}{" "}
        {active === "memory" && (
          <MemoryPanel
            memoryCreateDraft={memoryCreateDraft}
            setMemoryCreateDraft={setMemoryCreateDraft}
            editingMemoryId={editingMemoryId}
            setEditingMemoryId={setEditingMemoryId}
            memoryEditDrafts={memoryEditDrafts}
            setMemoryEditDrafts={setMemoryEditDrafts}
            memorySearch={memorySearch}
            setMemorySearch={setMemorySearch}
            ctx={ctx}
            token={token}
            gid={gid}
            me={me}
            refresh={refresh}
            updateCtx={updateCtx}
            fail={fail}
            sessionGenRef={sessionGenRef}
          />
        )}{" "}
        {active === "decisions" && (
          <DecisionPanel
            planCreateDraft={planCreateDraft}
            setPlanCreateDraft={setPlanCreateDraft}
            ctx={ctx}
            token={token}
            gid={gid}
            me={me}
            refresh={refresh}
            fail={fail}
            sessionGenRef={sessionGenRef}
          />
        )}{" "}
        {active === "polls" && (
          <PollPanel
            pollCreateDraft={pollCreateDraft}
            setPollCreateDraft={setPollCreateDraft}
            pollChoices={pollChoices}
            setPollChoices={setPollChoices}
            ctx={ctx}
            token={token}
            gid={gid}
            refresh={refresh}
            fail={fail}
            sessionGenRef={sessionGenRef}
          />
        )}{" "}
        {active === "events" && <EventPanel ctx={ctx} token={token} gid={gid} me={me} refresh={refresh} fail={fail} sessionGenRef={sessionGenRef} eventCreateDraft={eventCreateDraft} setEventCreateDraft={setEventCreateDraft} editingEventId={editingEventId} setEditingEventId={setEditingEventId} eventEditDrafts={eventEditDrafts} setEventEditDrafts={setEventEditDrafts} />}{" "}
        {active === "actions" && (
          <ActionPanel
            actionCreateDraft={actionCreateDraft}
            setActionCreateDraft={setActionCreateDraft}
            ctx={ctx}
            token={token}
            gid={gid}
            me={me}
            refresh={refresh}
            fail={fail}
            sessionGenRef={sessionGenRef}
          />
        )}
      </div>
    </aside>
  );
}
function EventPanel({ ctx, token, gid, me, refresh, fail, sessionGenRef, eventCreateDraft, setEventCreateDraft, editingEventId, setEditingEventId, eventEditDrafts, setEventEditDrafts }: any) {
  const parkEventCreateDraft = (patch: Partial<{ title: string; starts_at: string; ends_at: string; location: string; reminder_minutes: string }>) => setEventCreateDraft((current: any) => ({ ...current, ...patch }));
  const { language } = useI18n();
  // Unsaved event edit drafts park per event (round
  // 1243): switching the edit target remounted the form
  // with the original values and lost the draft. The
  // edit state lives in ContextPanel (round 1251) so a
  // tab switch does not close the editor either.
  // datetime-local needs a local YYYY-MM-DDTHH:MM string; the server
  // time is UTC (naive from sqlite), so parse it as UTC first.
  const toLocalInput = (s: string) => {
    const d = new Date(parseServerTime(s));
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  // One event creation at a time (round 1173): a double-tap
  // on Add reminder fired two POST events and left two
  // identical event cards.
  const eventSubmittingRef = useRef(false);
  // Event creates queue in submit order (round 1234): the
  // boolean alone swallowed a second, different event
  // submitted while the first create was in flight.
  const eventCreateQueueRef = useRef<{ promise: Promise<void>; bodyKey: string } | null>(null);
  // One delete per event at a time (round 1184): a double-tap
  // on the card's delete fired two DELETEs; the second 404'd
  // ("Event not found") and bannered over a delete that had
  // actually worked.
  const eventDeletingRef = useRef<Set<string>>(new Set());
  // One event edit save at a time per event (round 1191):
  // the edit form stays mounted while the PATCH is in
  // flight, so a double-tap on Save fired a second PATCH
  // for the same edit.
  const eventEditSubmittingRef = useRef<Set<string>>(new Set());
  // A changed second save queues behind the first; only an
  // identical re-submit (double-tap) is dropped.
  const eventEditQueueRef = useRef<Map<string, { promise: Promise<void>; bodyKey: string }>>(new Map());
const parkEventDraft = (event: Obj, patch: Partial<{ title: string; starts_at: string; ends_at: string; location: string; reminder_minutes: string }>) => setEventEditDrafts((current: Record<string, { title: string; starts_at: string; ends_at: string; location: string; reminder_minutes: string }>) => ({ ...current, [event.id]: { ...(current[event.id] || { title: event.title, starts_at: toLocalInput(event.starts_at), ends_at: event.ends_at ? toLocalInput(event.ends_at) : "", location: event.location || "", reminder_minutes: String(event.reminder_minutes ?? 60) }), ...patch } }));
  const clearEventDraft = (id: string) => setEventEditDrafts((current: Record<string, { title: string; starts_at: string; ends_at: string; location: string; reminder_minutes: string }>) => { const next = { ...current }; delete next[id]; return next; });
  const [prefs, setPrefs] = useState<Obj>(ctx.notifications || {});
  const [prefsSaveState, setPrefsSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const prefsDirty = useRef(false);
  const prefsRef = useRef<Obj>(ctx.notifications || {});
  const prefsSaveVersion = useRef(0);
  const prefsSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const serverPrefsRef = useRef<Obj>(ctx.notifications || {});
  // Turning quiet hours off and back on must restore
  // the last custom window instead of the factory
  // 22:00-07:00 default.
  const lastQuietHoursRef = useRef<Obj | null>(null);
  useEffect(() => {
    serverPrefsRef.current = ctx.notifications || {};
    if (!prefsDirty.current) {
      prefsRef.current = serverPrefsRef.current;
      setPrefs(serverPrefsRef.current);
    }
  }, [ctx.notifications]);
  const updateNotifications = (changes: Obj) => {
    const next={
      notify_messages: prefsRef.current.notify_messages !== false,
      notify_mentions: prefsRef.current.notify_mentions !== false,
      quiet_hours: prefsRef.current.quiet_hours || null,
      ...changes,
    };
    // A fresh preference row stores quiet_hours as {} (the backend writes
    // {} for null), and {} is truthy — without this, every save echoes
    // {} back and the server 422s (QuietHours requires start/end), so no
    // preference can ever be changed until quiet hours are set once.
    // Only a complete start+end pair is a real quiet-hours setting.
    if (next.quiet_hours && !(next.quiet_hours.start && next.quiet_hours.end)) next.quiet_hours = null;
    const version = ++prefsSaveVersion.current;
    // A prefs save still in flight at sign-out must not land its
    // state / refresh / error banner in the next account (round 1144).
    const gen = sessionGenRef?.current;
    const stale = () => !!sessionGenRef && gen !== sessionGenRef.current;
    prefsDirty.current=true;
    prefsRef.current=next;
    setPrefs(next);
    setPrefsSaveState("saving");
    prefsSaveQueue.current = prefsSaveQueue.current.then(async () => {
      try {
        const saved = await call(`/groups/${gid}/notifications`,token,{method:"PUT",body:JSON.stringify(next)});
        if (version !== prefsSaveVersion.current || stale()) return;
        prefsRef.current=saved;
        setPrefs(saved);
        await refresh();
        prefsDirty.current=false;
        setPrefsSaveState("saved");
      } catch (error) {
        if (version !== prefsSaveVersion.current || stale()) return;
        prefsDirty.current=false;
        prefsRef.current=serverPrefsRef.current;
        setPrefs(serverPrefsRef.current);
        setPrefsSaveState("idle");
        fail(error);
      }
    });
    return prefsSaveQueue.current;
  };
  // "now" lives in state, refreshed by an effect + a 60s timer: calling
  // Date.now() during render trips the React Compiler lint in CI (the
  // RunCard component uses the same pattern for its elapsed timer).
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  // Upcoming events first (soonest first), then past ones (most recent
  // first) with an expired tag: the server returns starts_at ascending,
  // so without this a stale event sits at the top of the list looking
  // exactly like a future one.
  const sortedEvents = [...(ctx.events || [])].sort((a: Obj, b: Obj) => {
    const aPast = parseServerTime(a.starts_at) < now;
    const bPast = parseServerTime(b.starts_at) < now;
    if (aPast !== bPast) return aPast ? 1 : -1;
    const d = parseServerTime(a.starts_at) - parseServerTime(b.starts_at);
    return aPast ? -d : d;
  });
  // One wording for the reminder lead time, shared by the form select and
  // the event card (round 10 round 3).
  const fmtReminder = (mins: number) => {
    if (mins <= 0) return language === "zh" ? "开始时提醒" : "Reminder at start";
    if (mins < 60) return language === "zh" ? `提前 ${mins} 分钟提醒` : `Reminder ${mins} min before`;
    if (mins % 60 === 0) {
      const h = mins / 60;
      if (h < 24) return language === "zh" ? `提前 ${h} 小时提醒` : `Reminder ${h} hour${h > 1 ? "s" : ""} before`;
      const d = h / 24;
      return language === "zh" ? `提前 ${d} 天提醒` : `Reminder ${d} day${d > 1 ? "s" : ""} before`;
    }
    return language === "zh" ? `提前 ${mins} 分钟提醒` : `Reminder ${mins} min before`;
  };
  return <>
    <PanelTitle title={language === "zh" ? "家庭事件与提醒" : "Family events"} />
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; const f=new FormData(form); const submittedTitle = String(f.get("title") || ""); const bodyKey = JSON.stringify({title:f.get("title"),starts_at:new Date(String(f.get("starts_at"))).toISOString(),ends_at:f.get("ends_at")?new Date(String(f.get("ends_at"))).toISOString():null,location:f.get("location")||null,reminder_minutes:Number(f.get("reminder_minutes"))}); const gen = sessionGenRef?.current; const queued = eventCreateQueueRef.current; if (queued && queued.bodyKey === bodyKey) return; const prev = queued?.promise || Promise.resolve(); const next = prev.then(async () => { eventSubmittingRef.current = true; try { await call(`/groups/${gid}/events`,token,{method:"POST",body:bodyKey}); if (sessionGenRef && gen !== sessionGenRef.current) return; const titleInput = form.elements.namedItem("title") as HTMLInputElement | null; if (!titleInput || titleInput.value === submittedTitle) { form.reset(); setEventCreateDraft({ title: "", starts_at: "", ends_at: "", location: "", reminder_minutes: "60" }); } refresh(); } catch (err) { if (!sessionGenRef || gen === sessionGenRef.current) fail(err); } finally { eventSubmittingRef.current = false; } }); eventCreateQueueRef.current = { promise: next, bodyKey }; void next.then(() => { if (eventCreateQueueRef.current?.promise === next) eventCreateQueueRef.current = null; }); }}>
      <input name="title" defaultValue={eventCreateDraft.title} onChange={(e) => parkEventCreateDraft({ title: e.target.value })} className="field" placeholder={language === "zh" ? "例如：奶奶生日" : "Event name"} required />
      <input name="starts_at" type="datetime-local" defaultValue={eventCreateDraft.starts_at} onChange={(e) => parkEventCreateDraft({ starts_at: e.target.value })} className="field" required />
      <input name="ends_at" type="datetime-local" defaultValue={eventCreateDraft.ends_at} onChange={(e) => parkEventCreateDraft({ ends_at: e.target.value })} className="field" aria-label={language === "zh" ? "结束时间（可选）" : "End time (optional)"} />
      <input name="location" defaultValue={eventCreateDraft.location} onChange={(e) => parkEventCreateDraft({ location: e.target.value })} className="field" placeholder={language === "zh" ? "地点（可选）" : "Location (optional)"} />
      <select name="reminder_minutes" className="field" defaultValue={eventCreateDraft.reminder_minutes} onChange={(e) => parkEventCreateDraft({ reminder_minutes: e.target.value })} aria-label={language === "zh" ? "提醒时间" : "Reminder"}>
        <option value="5">{fmtReminder(5)}</option>
        <option value="15">{fmtReminder(15)}</option>
        <option value="30">{fmtReminder(30)}</option>
        <option value="60">{fmtReminder(60)}</option>
        <option value="1440">{fmtReminder(1440)}</option>
      </select>
      <button className="small-primary w-full">{language === "zh" ? "添加提醒" : "Add reminder"}</button>
    </form>
    <div className="mt-4 space-y-2">{sortedEvents.map((event: Obj) => <Card key={event.id}>
      {editingEventId === event.id ? (
        <form className="space-y-2 text-sm" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); const gen = sessionGenRef?.current; const body = { title: f.get("title"), starts_at: new Date(String(f.get("starts_at"))).toISOString(), ends_at: f.get("ends_at") ? new Date(String(f.get("ends_at"))).toISOString() : null, location: f.get("location") || null, reminder_minutes: Number(f.get("reminder_minutes")) }; const bodyKey = JSON.stringify(body); const queued = eventEditQueueRef.current.get(event.id); if (queued && queued.bodyKey === bodyKey) return; const prev = queued?.promise || Promise.resolve(); const next = prev.then(async () => { eventEditSubmittingRef.current.add(event.id); try { await call(`/groups/${gid}/events/${event.id}`, token, { method: "PATCH", body: bodyKey }); if (sessionGenRef && gen !== sessionGenRef.current) return; setEditingEventId(null); clearEventDraft(event.id); refresh(); } catch (err) { if (!sessionGenRef || gen === sessionGenRef.current) fail(err); } finally { eventEditSubmittingRef.current.delete(event.id); } }); eventEditQueueRef.current.set(event.id, { promise: next, bodyKey }); void next.then(() => { if (eventEditQueueRef.current.get(event.id)?.promise === next) eventEditQueueRef.current.delete(event.id); }); }}>
          <input name="title" defaultValue={eventEditDrafts[event.id]?.title ?? event.title} onChange={(e) => parkEventDraft(event, { title: e.target.value })} className="field" aria-label={language === "zh" ? "活动名称" : "Event name"} required />
          <input name="starts_at" type="datetime-local" defaultValue={eventEditDrafts[event.id]?.starts_at ?? toLocalInput(event.starts_at)} onChange={(e) => parkEventDraft(event, { starts_at: e.target.value })} className="field" aria-label={language === "zh" ? "开始时间" : "Start time"} required />
          <input name="ends_at" type="datetime-local" defaultValue={eventEditDrafts[event.id]?.ends_at ?? (event.ends_at ? toLocalInput(event.ends_at) : "")} onChange={(e) => parkEventDraft(event, { ends_at: e.target.value })} className="field" aria-label={language === "zh" ? "结束时间" : "End time"} />
          <input name="location" defaultValue={eventEditDrafts[event.id]?.location ?? (event.location || "")} onChange={(e) => parkEventDraft(event, { location: e.target.value })} className="field" placeholder={language === "zh" ? "地点（可选）" : "Location (optional)"} aria-label={language === "zh" ? "地点" : "Location"} />
          <select name="reminder_minutes" className="field" defaultValue={eventEditDrafts[event.id]?.reminder_minutes ?? String(event.reminder_minutes ?? 60)} onChange={(e) => parkEventDraft(event, { reminder_minutes: e.target.value })} aria-label={language === "zh" ? "提醒时间" : "Reminder"}>
            <option value="0">{fmtReminder(0)}</option>
            <option value="5">{fmtReminder(5)}</option>
            <option value="15">{fmtReminder(15)}</option>
            <option value="30">{fmtReminder(30)}</option>
            <option value="60">{fmtReminder(60)}</option>
            <option value="1440">{fmtReminder(1440)}</option>
          </select>
          <div className="flex gap-2">
            <button type="submit" className="small-primary">{language === "zh" ? "保存" : "Save"}</button>
            <button type="button" onClick={() => { clearEventDraft(event.id); setEditingEventId(null); }} className="rounded-lg border border-[#30394b] px-3 py-1 text-sm">{language === "zh" ? "取消" : "Cancel"}</button>
          </div>
        </form>
      ) : (
        <div className="flex justify-between gap-2"><div className="min-w-0 break-words"><b>{event.title}</b>{parseServerTime(event.starts_at) < now && <small className="ml-2 text-[#8d99ad]">{language === "zh" ? "已过期" : "Past"}</small>}<small className="block text-[#8d99ad]">{formatMoment(parseServerTime(event.starts_at), language, "datetime")}{event.ends_at ? ` · ${language === "zh" ? "至" : "to"} ${formatMoment(parseServerTime(event.ends_at), language, "datetime")}` : ""} {event.location ? `· ${event.location}` : ""}</small>{event.reminder_minutes != null && <small className="block text-[#8d99ad]"><Icon name="bell" size={12} style={{ verticalAlign: "-2px" }} /> {fmtReminder(Number(event.reminder_minutes))}</small>}</div><div className="flex min-w-0 flex-wrap items-start justify-end gap-2">{(me?.id === event.created_by || ctx.my_role === "owner") && <button className="link-action text-xs text-[#b9b2ff]" aria-label={language === "zh" ? "编辑活动" : "Edit event"} onClick={() => setEditingEventId(event.id)}><Icon name="pencil" size={14} /></button>}<button className="link-action text-xs text-red-300" onClick={() => { if (eventDeletingRef.current.has(event.id)) return; eventDeletingRef.current.add(event.id); const gen = sessionGenRef?.current; call(`/groups/${gid}/events/${event.id}`,token,{method:"DELETE"}).then(() => { if (!sessionGenRef || gen === sessionGenRef.current) refresh(); }).catch((err) => { if (!sessionGenRef || gen === sessionGenRef.current) fail(err); }).finally(() => { eventDeletingRef.current.delete(event.id); }); }} aria-label="×"><Icon name="x" size={14} /></button></div></div>
      )}
    </Card>)}</div>
    <PanelTitle title={language === "zh" ? "通知" : "Notifications"} />
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={prefs.notify_messages !== false} onChange={(e) => updateNotifications({notify_messages:e.target.checked})} />{language === "zh" ? "新消息提醒" : "New message notifications"}</label>
    <label className="mt-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={prefs.notify_mentions !== false} onChange={(e) => updateNotifications({notify_mentions:e.target.checked})} />{language === "zh" ? "被提及时提醒" : "Mention notifications"}</label>
    <label className="mt-3 flex items-center gap-2 text-xs"><input type="checkbox" checked={!!prefs.quiet_hours?.start} onChange={(e) => { if (e.target.checked) { updateNotifications({quiet_hours:lastQuietHoursRef.current || {start:"22:00",end:"07:00"}}); } else { if (prefs.quiet_hours?.start && prefs.quiet_hours?.end) lastQuietHoursRef.current = prefs.quiet_hours; updateNotifications({quiet_hours:null}); } }} />{language === "zh" ? "开启静默时段" : "Enable quiet hours"}</label>
    {!!prefs.quiet_hours?.start && <div className="mt-2 grid grid-cols-2 gap-2 text-xs"><label>{language === "zh" ? "开始" : "Start"}<input aria-label={language === "zh" ? "静默开始" : "Quiet hours start"} type="time" className="field mt-1" value={prefs.quiet_hours.start} onChange={(e) => updateNotifications({quiet_hours:{...prefs.quiet_hours,start:e.target.value}})} /></label><label>{language === "zh" ? "结束" : "End"}<input aria-label={language === "zh" ? "静默结束" : "Quiet hours end"} type="time" className="field mt-1" value={prefs.quiet_hours.end} onChange={(e) => updateNotifications({quiet_hours:{...prefs.quiet_hours,end:e.target.value}})} /></label></div>}
    <p className="mt-2 min-h-4 text-[11px] text-[#6f7f73]" role="status" aria-live="polite">{prefsSaveState === "saving" ? (language === "zh" ? "正在保存通知设置…" : "Saving notification settings…") : prefsSaveState === "saved" ? (language === "zh" ? "通知设置已保存" : "Notification settings saved") : ""}</p>
    <p className="mt-2 text-[11px] text-[#8d99ad]">{language === "zh" ? "静默时段按此设备的本地时间暂停浏览器弹窗，消息仍会保留在通知中心。" : "Quiet hours use this device's local time and pause browser pop-ups; notifications remain in your inbox."}</p>
  </>;
}
function People({ ctx, token, gid, refresh, updateCtx, fail, me, onMessage, onAddHelper, sessionGenRef, editingAgentId, setEditingAgentId, agentEditDrafts, setAgentEditDrafts }: any) {
  // Requests still in flight at sign-out must not land their ctx
  // installs / refresh / error banner in the next account (round 1146).
  const stale = (gen: any) => !!sessionGenRef && gen !== sessionGenRef.current;
  const { language } = useI18n();
  const isOwner = me?.id === ctx.owner_id;
  const [savingAgent, setSavingAgent] = useState("");
  const [savedAgent, setSavedAgent] = useState("");
  const [confirmRemoveAgentId, setConfirmRemoveAgentId] = useState<string | null>(null);
  const [confirmDeleteAgentId, setConfirmDeleteAgentId] = useState<string | null>(null);
  // Unsaved helper edit drafts park per helper (round
  // 1244): switching the edit target remounted the form
  // with the original values and lost the draft. The
  // edit state lives in ContextPanel (round 1252) so a
  // tab switch does not close the editor either. The
  // api_key field is never parked.
  const parkAgentDraft = (a: Obj, patch: Partial<{ name: string; role: string; model: string; system_instructions: string; temperature: string; max_output_tokens: string }>) => setAgentEditDrafts((current: Record<string, { name: string; role: string; model: string; system_instructions: string; temperature: string; max_output_tokens: string }>) => ({ ...current, [a.id]: { ...(current[a.id] || { name: a.name, role: a.role_description || "", model: a.model, system_instructions: a.system_instructions || "", temperature: String(a.temperature), max_output_tokens: String(a.max_output_tokens) }), ...patch } }));
  const clearAgentDraft = (id: string) => setAgentEditDrafts((current: Record<string, { name: string; role: string; model: string; system_instructions: string; temperature: string; max_output_tokens: string }>) => { const next = { ...current }; delete next[id]; return next; });
  const [confirmRemoveMemberId, setConfirmRemoveMemberId] = useState<string | null>(null);
  const [confirmTransferUserId, setConfirmTransferUserId] = useState<string | null>(null);
  // One member remove at a time per member (round 1186):
  // walking the two-step Remove again while the first DELETE
  // was in flight fired a second DELETE; the membership was
  // already inactive, so it 403'd and bannered over a remove
  // that had actually worked.
  const memberRemovingRef = useRef<Set<string>>(new Set());
  // One ownership transfer at a time per member (round 1187):
  // walking the two-step Transfer again while the first POST
  // was in flight fired a second POST; ownership had already
  // moved, so it 403'd and bannered over a transfer that had
  // actually worked.
  const transferSubmittingRef = useRef<Set<string>>(new Set());
  // One helper remove at a time per helper (round 1188):
  // walking the two-step Remove again while the first DELETE
  // was in flight fired a second DELETE; the link was
  // already inactive, so it 404'd and bannered over a remove
  // that had actually worked.
  const agentRemovingRef = useRef<Set<string>>(new Set());
  // One helper delete at a time per helper (round 1189):
  // walking the two-step Delete again while the first DELETE
  // was in flight fired a second DELETE; the agent row was
  // already gone, so it 404'd and bannered over a delete
  // that had actually worked.
  const agentDeletingRef = useRef<Set<string>>(new Set());
  // One helper edit save at a time per helper (round 1192):
  // the edit form stays mounted while the PATCH is in
  // flight, so a double-tap on Save fired a second PATCH
  // for the same edit.
  const agentEditSubmittingRef = useRef<Set<string>>(new Set());
  // Helper edit saves queue per helper (round 1227): the
  // in-flight Set alone swallowed a changed second save
  // while the first PATCH was pending, losing the edit.
  const agentEditQueueRef = useRef<Map<string, { promise: Promise<void>; bodyKey: string }>>(new Map());
  // Retention saves run in pick order (round 1205): the
  // select fired a PATCH per change with no ordering, so
  // a slow first PATCH landed after the second pick and
  // silently restored the earlier retention value.
  const retentionSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  // Helper-permission saves run in toggle order (round
  // 1206): the checkbox fired a PATCH per toggle with
  // no ordering, so turning it on then off while the
  // first PATCH was slow let that PATCH land last and
  // silently turn the permission back on.
  const permissionSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const permissionSaveVersionRef = useRef(0);
  // Member-role saves run in pick order per member
  // (round 1207): the role select fired a PATCH per
  // change with no ordering, so picking caregiver
  // then member while the first PATCH was slow let
  // that PATCH land last and silently restore
  // caregiver over the owner's last choice.
  const roleSaveQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const updateAgent = async (a: Obj, changes: Obj) => {
    const next = {
      ...a,
      can_read_group_memory: changes.can_read_group_memory ?? a.can_read_group_memory !== false,
      proactive_enabled: changes.proactive_enabled ?? !!a.proactive_enabled,
      proactive_on_agent_messages: changes.proactive_on_agent_messages ?? !!a.proactive_on_agent_messages,
      proactive_cooldown_seconds: Number(changes.proactive_cooldown_seconds ?? a.proactive_cooldown_seconds ?? 300),
      proactive_daily_limit: Number(changes.proactive_daily_limit ?? a.proactive_daily_limit ?? 10),
    };
    updateCtx((current: Obj) => ({
      ...current,
      agents: (current.agents || []).map((item: Obj) => item.id === a.id ? next : item),
    }));
    setSavingAgent(a.id);
    setSavedAgent("");
    const gen = sessionGenRef?.current;
    try {
      await call(`/groups/${gid}/agents`, token, {
        method: "POST",
        body: JSON.stringify({
          agent_id: a.id,
          can_read_group_memory: next.can_read_group_memory,
          proactive_enabled: next.proactive_enabled,
          proactive_on_agent_messages: next.proactive_on_agent_messages,
          proactive_cooldown_seconds: next.proactive_cooldown_seconds,
          proactive_daily_limit: next.proactive_daily_limit,
        }),
      });
      if (stale(gen)) return;
      await refresh();
      if (stale(gen)) return;
      setSavedAgent(a.id);
    } catch (error) {
      if (stale(gen)) return;
      updateCtx((current: Obj) => ({
        ...current,
        agents: (current.agents || []).map((item: Obj) => item.id === a.id ? a : item),
      }));
      fail(error);
    } finally {
      if (!stale(gen)) setSavingAgent("");
    }
  };
  return (
    <>
      <PanelTitle title={language === "zh" ? "成员" : "People"} />
      {ctx.members.map((x: Obj) => (
        <div key={x.id} className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2"><span className="member-name-pill min-w-0 break-words rounded-xl bg-[#191f2c] px-2 py-1 text-sm">{`● ${x.display_name}`}</span><small className="member-role ml-2 shrink-0 text-[#8d99ad]">{x.role === "owner" ? (language === "zh" ? "房主" : "Owner") : x.role === "caregiver" ? (language === "zh" ? "照护者" : "Caregiver") : (language === "zh" ? "成员" : "Member")}</small></div>
          <div className="flex flex-wrap items-center gap-2">{isOwner && x.id !== me?.id && <select value={x.role || "member"} onChange={(e) => { const role=e.target.value; const gen = sessionGenRef?.current; const queued = (roleSaveQueueRef.current.get(x.id) || Promise.resolve()).then(() => call(`/groups/${gid}/members/${x.id}/role`,token,{method:"PATCH",body:JSON.stringify({role})}).then(() => { if (!stale(gen)) refresh(); }).catch((err) => { if (!stale(gen)) alert(err.message); })); roleSaveQueueRef.current.set(x.id, queued); }} className="compact-select border border-[#30394b] bg-[#0b0e14] text-xs"><option value="member">{language === "zh" ? "成员" : "Member"}</option><option value="caregiver">{language === "zh" ? "照护者" : "Caregiver"}</option></select>}{isOwner && x.id !== me?.id && <button onClick={async () => { if (memberRemovingRef.current.has(x.id)) return; if (confirmRemoveMemberId !== x.id) { setConfirmRemoveMemberId(x.id); return; } setConfirmRemoveMemberId(null); memberRemovingRef.current.add(x.id); const gen = sessionGenRef?.current; try { await call(`/groups/${gid}/members/${x.id}`, token, { method: "DELETE" }); if (!stale(gen)) refresh(); } catch (err) { if (!stale(gen)) fail(err); } finally { memberRemovingRef.current.delete(x.id); } }} className="link-action text-xs text-red-300">{confirmRemoveMemberId === x.id ? (language === "zh" ? "确认移除？" : "Confirm remove?") : (language === "zh" ? "移除" : "Remove")}</button>}{isOwner && x.id !== me?.id && <button onClick={async () => { if (transferSubmittingRef.current.has(x.id)) return; if (confirmTransferUserId !== x.id) { setConfirmTransferUserId(x.id); return; } setConfirmTransferUserId(null); transferSubmittingRef.current.add(x.id); const gen = sessionGenRef?.current; try { await call(`/groups/${gid}/transfer`, token, { method: "POST", body: JSON.stringify({ user_id: x.id }) }); if (!stale(gen)) refresh(); } catch (err) { if (!stale(gen)) fail(err); } finally { transferSubmittingRef.current.delete(x.id); } }} className="link-action text-xs text-[#b9b2ff]">{confirmTransferUserId === x.id ? (language === "zh" ? "确认转让？" : "Confirm transfer?") : (language === "zh" ? "转让房主" : "Transfer")}</button>}{x.id !== me?.id && <button onClick={() => onMessage(x)} className="link-action text-xs text-[#b9b2ff]">{language === "zh" ? "私聊" : "Message"}</button>}</div>
        </div>
      ))}
      {ctx.agents.length > 0 && <>
        <PanelTitle title={language === "zh" ? "AI 助手" : "AI helpers"} />
        <p className="ai-presence-note mb-2 text-xs text-[#8d99ad]">✦ {language === "zh" ? "AI 助手能看到这个房间的消息。" : "AI helpers here can see this room's messages."}</p>
      </>}
      {ctx.agents.map((a: Obj) => (
        <Card key={a.id}>
          <div className="flex justify-between">
            <span className="min-w-0 break-words">
              <b><Icon name="sparkles" size={14} style={{ verticalAlign: "-2px" }} /> {a.name}</b>
              <small className="block text-[#8d99ad]">
                {a.provider} · {displayRoleDescription(a.role_description, language)}{ctx.members.find((m: Obj) => m.id === a.owner_id) ? ` · ${language === "zh" ? `由 ${ctx.members.find((m: Obj) => m.id === a.owner_id).display_name} 添加` : `Added by ${ctx.members.find((m: Obj) => m.id === a.owner_id).display_name}`}` : ""}
              </small>
            </span>
            <div className="flex min-w-0 flex-wrap items-start justify-end gap-2">
            {a.owner_id === me?.id && <button
              onClick={() => setEditingAgentId(editingAgentId === a.id ? null : a.id)}
              className="link-action text-xs text-[#b9b2ff]"
            >
              {language === "zh" ? "编辑" : "Edit"}
            </button>}
            {(isOwner || a.owner_id === me?.id) && <button
              onClick={async () => {
                if (agentRemovingRef.current.has(a.id)) return;
                if (confirmRemoveAgentId !== a.id) { setConfirmRemoveAgentId(a.id); return; }
                setConfirmRemoveAgentId(null);
                agentRemovingRef.current.add(a.id);
                const gen = sessionGenRef?.current;
                try {
                  await call(`/groups/${gid}/agents/${a.id}`, token, {
                    method: "DELETE",
                  });
                  if (!stale(gen)) refresh();
                } catch (err) { if (!stale(gen)) fail(err); } finally { agentRemovingRef.current.delete(a.id); }
              }}
              className="link-action text-xs text-red-300"
            >
              {confirmRemoveAgentId === a.id
                ? (language === "zh" ? "确认移除？" : "Confirm remove?")
                : (language === "zh" ? "移除" : "Remove")}
            </button>}
            {a.owner_id === me?.id && <button
              onClick={async () => {
                if (agentDeletingRef.current.has(a.id)) return;
                if (confirmDeleteAgentId !== a.id) { setConfirmDeleteAgentId(a.id); return; }
                setConfirmDeleteAgentId(null);
                agentDeletingRef.current.add(a.id);
                const gen = sessionGenRef?.current;
                try {
                  await call(`/agents/${a.id}`, token, {
                    method: "DELETE",
                  });
                  if (!stale(gen)) refresh();
                } catch (err) { if (!stale(gen)) fail(err); } finally { agentDeletingRef.current.delete(a.id); }
              }}
              className="link-action text-xs text-red-300"
            >
              {confirmDeleteAgentId === a.id
                ? (language === "zh" ? "确认删除？" : "Confirm delete?")
                : (language === "zh" ? "删除" : "Delete")}
            </button>}
            </div>
          </div>
          {editingAgentId === a.id && (
            <form
              className="mt-3 space-y-2 border-t border-[#252c3a] pt-3 text-sm"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const gen = sessionGenRef?.current;
                const body: Obj = {
                  name: f.get("name"),
                  role_description: f.get("role") || "Collaborator",
                  model: f.get("model"),
                  system_instructions: f.get("system_instructions"),
                  temperature: Number(f.get("temperature")),
                  max_output_tokens: Number(f.get("max_output_tokens")),
                };
                const key = String(f.get("api_key") || "");
                if (key) body.api_key = key;
                const bodyKey = JSON.stringify(body);
                const queued = agentEditQueueRef.current.get(a.id);
                if (queued && queued.bodyKey === bodyKey) return;
                const prev = queued?.promise || Promise.resolve();
                const next = prev.then(async () => {
                  agentEditSubmittingRef.current.add(a.id);
                  try {
                    await call(`/agents/${a.id}`, token, { method: "PATCH", body: JSON.stringify(body) });
                    if (stale(gen)) return;
                    setEditingAgentId(null);
                    clearAgentDraft(a.id);
                    refresh();
                  } catch (err) { if (!stale(gen)) fail(err); } finally { agentEditSubmittingRef.current.delete(a.id); }
                });
                agentEditQueueRef.current.set(a.id, { promise: next, bodyKey });
                void next.then(() => { if (agentEditQueueRef.current.get(a.id)?.promise === next) agentEditQueueRef.current.delete(a.id); });
              }}
            >
              <p className="text-xs text-[#8d99ad]">
                {language === "zh" ? `提供方 ${a.provider}（不可更改，如需更换请移除后重新添加）` : `Provider ${a.provider} (cannot change; remove and re-add to switch)`}
              </p>
              <input name="name" defaultValue={agentEditDrafts[a.id]?.name ?? a.name} onChange={(e) => parkAgentDraft(a, { name: e.target.value })} pattern="[A-Za-z0-9_-]+" title={language === "zh" ? "请使用字母、数字、连字符或下划线，方便 @ 邀请助手。" : "Use letters, numbers, hyphens, or underscores so @mentions work."} aria-label={language === "zh" ? "助手名称" : "Helper name"} className="field" required />
              <input name="role" defaultValue={agentEditDrafts[a.id]?.role ?? a.role_description} onChange={(e) => parkAgentDraft(a, { role: e.target.value })} placeholder={language === "zh" ? "这个助手可以帮大家做什么？" : "What should this helper help with?"} aria-label={language === "zh" ? "助手职责（可选）" : "Helper role (optional)"} className="field" />
              <input name="model" defaultValue={agentEditDrafts[a.id]?.model ?? a.model} onChange={(e) => parkAgentDraft(a, { model: e.target.value })} placeholder={language === "zh" ? "模型" : "Model"} aria-label={language === "zh" ? "模型" : "Model"} className="field" required />
              <textarea name="system_instructions" defaultValue={agentEditDrafts[a.id]?.system_instructions ?? a.system_instructions} onChange={(e) => parkAgentDraft(a, { system_instructions: e.target.value })} placeholder={language === "zh" ? "系统指令（可选）" : "System instructions (optional)"} aria-label={language === "zh" ? "系统指令" : "System instructions"} className="field" rows={3} />
              <div className="flex gap-2">
                <label className="flex-1 text-xs text-[#8d99ad]">{language === "zh" ? "温度" : "Temperature"}
                  <input name="temperature" type="number" defaultValue={agentEditDrafts[a.id]?.temperature ?? a.temperature} onChange={(e) => parkAgentDraft(a, { temperature: e.target.value })} min={0} max={2} step={0.1} aria-label={language === "zh" ? "温度" : "Temperature"} className="field mt-1" required />
                </label>
                <label className="flex-1 text-xs text-[#8d99ad]">{language === "zh" ? "最大输出 token" : "Max output tokens"}
                  <input name="max_output_tokens" type="number" defaultValue={agentEditDrafts[a.id]?.max_output_tokens ?? a.max_output_tokens} onChange={(e) => parkAgentDraft(a, { max_output_tokens: e.target.value })} min={32} max={4096} step={1} aria-label={language === "zh" ? "最大输出 token" : "Max output tokens"} className="field mt-1" required />
                </label>
              </div>
              {["openai", "gemini", "anthropic", "openai_compatible"].includes(a.provider) && (
                <input name="api_key" type="password" autoComplete="off" placeholder={language === "zh" ? "新的 API key（留空保持不变）" : "New API key (leave blank to keep the current one)"} aria-label={language === "zh" ? "API key" : "API key"} className="field" />
              )}
              <div className="flex gap-2">
                <button type="submit" className="small-primary">{language === "zh" ? "保存" : "Save"}</button>
                <button type="button" onClick={() => { clearAgentDraft(a.id); setEditingAgentId(null); }} className="rounded-lg border border-[#30394b] px-3 py-1 text-sm">{language === "zh" ? "取消" : "Cancel"}</button>
              </div>
            </form>
          )}
          {isOwner && (
            <div className="agent-participation mt-3 space-y-2 border-t border-[#252c3a] pt-3 text-xs">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={a.can_read_group_memory !== false}
                  disabled={savingAgent === a.id}
                  onChange={(e) => void updateAgent(a, { can_read_group_memory: e.target.checked })}
                />
                <span className="min-w-0 flex-1"><b>{language === "zh" ? "允许使用房间共享记忆" : "Let this helper use the room's shared memories"}</b><small className="block">{language === "zh" ? "关闭后助手仍可回复，但看不到共享记忆" : "When off, the helper still replies but cannot see shared memories"}</small></span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={!!a.proactive_enabled}
                  disabled={savingAgent === a.id}
                  onChange={(e) => void updateAgent(a, { proactive_enabled: e.target.checked })}
                />
                <span className="min-w-0 flex-1"><b>{language === "zh" ? "偶尔主动参与" : "Occasional proactive replies"}</b><small className="block">{language === "zh" ? "无需 @，助手会在确实有帮助时加入" : "No @ needed; the helper joins only when useful"}</small></span>
                {a.proactive_enabled && <span className="proactive-active">{language === "zh" ? "已启用" : "Active"}</span>}
              </label>
              {a.proactive_enabled && (
                <>
                  <label className="flex items-center justify-between gap-2">
                    <span>{language === "zh" ? "最短间隔" : "Minimum gap"}</span>
                    <select
                      className="compact-select border border-[#30394b] bg-[#0b0e14]"
                      value={a.proactive_cooldown_seconds ?? 300}
                      disabled={savingAgent === a.id}
                      onChange={(e) => void updateAgent(a, { proactive_cooldown_seconds: e.target.value })}
                    >
                      <option value="120">2 min</option>
                      <option value="300">5 min</option>
                      <option value="900">15 min</option>
                      <option value="3600">1 hour</option>
                    </select>
                  </label>
                  <label className="flex items-center justify-between gap-2">
                    <span>{language === "zh" ? "每天最多回复" : "Daily limit"}</span>
                    <select
                      className="compact-select border border-[#30394b] bg-[#0b0e14]"
                      value={a.proactive_daily_limit ?? 10}
                      disabled={savingAgent === a.id}
                      onChange={(e) => void updateAgent(a, { proactive_daily_limit: e.target.value })}
                    >
                      <option value="3">3</option>
                      <option value="10">10</option>
                      <option value="20">20</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={!!a.proactive_on_agent_messages}
                      disabled={savingAgent === a.id}
                      onChange={(e) => void updateAgent(a, { proactive_on_agent_messages: e.target.checked })}
                    />
                    {language === "zh" ? "允许点评另一位 AI（最多一轮）" : "Let it respond to another AI (one relay only)"}
                  </label>
                  <p className="m-0 text-[11px] text-[var(--muted)]">
                    {language === "zh" ? `助手有时会选择保持安静；需要明确回复时，请输入 @${a.name}。` : `The helper may choose to stay quiet. Mention @${a.name} when you need a definite reply.`}
                  </p>
                </>
              )}
              <div className="min-h-4 text-[11px]" role="status" aria-live="polite">
                {savingAgent === a.id && <span className="text-[var(--muted)]">{language === "zh" ? "正在保存…" : "Saving…"}</span>}
                {savedAgent === a.id && <span className="text-[var(--accent-text)]">✓ {language === "zh" ? "已保存" : "Saved"}</span>}
              </div>
            </div>
          )}
        </Card>
      ))}
      {(isOwner || ctx.members_can_add_agents) && onAddHelper && (
        <button type="button" onClick={onAddHelper} className="mb-2 mt-2 flex w-full items-center gap-2 rounded-lg px-1 py-2 text-left text-sm text-[#b9b2ff] hover:bg-[#252b3b]">
          <Icon name="plus" size={14} /> {language === "zh" ? "添加 AI 助手" : "Add AI helper"}
        </button>
      )}
      {isOwner && <>
        <PanelTitle title={language === "zh" ? "房间设置" : "Room settings"} />
        <p className="mb-1 text-xs font-semibold">{language === "zh" ? "消息保留" : "Message retention"}</p>
        <label className="mb-4 block text-xs text-[var(--muted)]">
          {language === "zh" ? "自动删除早于所选期限的消息" : "Automatically delete messages older than"}
          <select
            className="field mt-2"
            value={ctx.retention_days ?? ""}
            onChange={(e) => {
              const retention_days=e.target.value ? Number(e.target.value) : null;
              const gen = sessionGenRef?.current;
              retentionSaveQueueRef.current = retentionSaveQueueRef.current.then(() =>
                call(`/groups/${gid}/retention`,token,{method:"PATCH",body:JSON.stringify({retention_days})})
                  .then(() => { if (!stale(gen)) updateCtx((current:Obj) => ({...current,retention_days})); })
                  .catch((err) => { if (!stale(gen)) fail(err); }));
            }}
          >
            <option value="">{language === "zh" ? "永久保留" : "Keep forever"}</option>
            <option value="30">30 {language === "zh" ? "天" : "days"}</option>
            <option value="90">90 {language === "zh" ? "天" : "days"}</option>
            <option value="365">1 {language === "zh" ? "年" : "year"}</option>
          </select>
        </label>
        <p className="mb-1 text-xs font-semibold">{language === "zh" ? "AI 助手权限" : "AI helper permissions"}</p>
        <label className="mb-4 flex items-start gap-2 text-xs">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={!!ctx.members_can_add_agents}
            onChange={(e) => {
              const members_can_add_agents=e.target.checked;
              const previous=!!ctx.members_can_add_agents;
              updateCtx((current:Obj) => ({...current,members_can_add_agents}));
              const gen = sessionGenRef?.current;
              const version = ++permissionSaveVersionRef.current;
              permissionSaveQueueRef.current = permissionSaveQueueRef.current.then(() =>
                call(`/groups/${gid}/agent-permissions`,token,{method:"PATCH",body:JSON.stringify({members_can_add_agents})})
                  .catch((error) => {
                    if (stale(gen) || version !== permissionSaveVersionRef.current) return;
                    updateCtx((current:Obj) => ({...current,members_can_add_agents:previous}));
                    fail(error);
                  }));
            }}
          />
          <span><b>{language === "zh" ? "允许成员添加自己的助手" : "Let members add their own helpers"}</b><small className="mt-1 block text-[var(--muted)]">{language === "zh" ? "成员只能管理自己的助手，模型密钥不会共享。" : "Members manage only their own helpers. Their model keys stay private."}</small></span>
        </label>
      </>}
    </>
  );
}
function MemoryPanel({ ctx, token, gid, me, updateCtx, fail, sessionGenRef, memoryCreateDraft, setMemoryCreateDraft, editingMemoryId, setEditingMemoryId, memoryEditDrafts, setMemoryEditDrafts, memorySearch, setMemorySearch }: any) {
  const { language } = useI18n();
  const v = memoryCreateDraft.v, expiry = memoryCreateDraft.expiry;
  const setV = (next: any) => setMemoryCreateDraft((current: any) => ({ ...current, v: typeof next === "function" ? next(current.v) : next }));
  const setExpiry = (next: any) => setMemoryCreateDraft((current: any) => ({ ...current, expiry: typeof next === "function" ? next(current.expiry) : next }));
  // One memory creation at a time (round 1170): a double-tap
  // on Add memory fired two POST /memories and left two
  // identical memory cards.
  const memorySubmittingRef = useRef(false);
  // Memory creates queue in submit order (round 1231): the
  // boolean alone swallowed a second, different memory
  // submitted while the first create was in flight.
  const memoryCreateQueueRef = useRef<{ promise: Promise<void>; bodyKey: string } | null>(null);
  // One memory edit save at a time per memory (round 1190):
  // the edit form stays mounted while the PATCH is in
  // flight, so a double-tap on Save fired a second PATCH
  // and the card version jumped two steps for one edit.
  const memoryEditSubmittingRef = useRef<Set<string>>(new Set());
  // A changed second save while the first is in flight must
  // queue behind it, not be swallowed; only an identical
  // re-submit (double-tap) is dropped.
  const memoryEditQueueRef = useRef<Map<string, { promise: Promise<void>; bodyKey: string }>>(new Map());
  // editingMemoryId and memoryEditDrafts live in
  // ContextPanel (round 1250): unsaved edit drafts belong
  // to their memory (round 1242), and a tab switch must
  // not close the editor or drop them.
  // memorySearch lives in ContextPanel (round 1254) so
  // a tab switch does not drop the filter.
  // Client-side filter only: GET /memories already returns every visible
  // group memory, so no backend change is needed to search them.
  const visibleMemories = (ctx.memories || []).filter((x: Obj) => x.visibility === "group");
  const shownMemories = memorySearch
    ? visibleMemories.filter((x: Obj) => String(x.content || "").toLowerCase().includes(memorySearch.toLowerCase()))
    : visibleMemories;
  return (
    <>
      <PanelTitle title={language === "zh" ? "值得记住" : "Things to remember"} />
      <p className="text-xs text-[#8d99ad]">
        {language === "zh"
          ? "只有获得授权的房间助手可以读取这些内容。撤销会阻止未来读取，但无法收回已经发送到外部服务的数据。"
          : "Only authorized room agents receive these items. Revocation prevents future retrieval, but cannot recall data already sent externally."}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const submittedV = v;
          const submittedExpiry = expiry;
          const bodyKey = JSON.stringify({ content: submittedV, visibility: "group", group_id: gid, expiry: submittedExpiry });
          // A create still in flight at sign-out must not land its
          // ctx install / form clear / error banner in the next
          // account on this page (round 1145).
          const gen = sessionGenRef?.current;
          const queued = memoryCreateQueueRef.current;
          if (queued && queued.bodyKey === bodyKey) return;
          const prev = queued?.promise || Promise.resolve();
          const next = prev.then(async () => {
            memorySubmittingRef.current = true;
            try {
              const created = await call("/memories", token, {
                method: "POST",
                body: JSON.stringify({
                  content: submittedV,
                  visibility: "group",
                  group_id: gid,
                  expires_at: submittedExpiry ? new Date(Date.now() + Number(submittedExpiry) * 86400_000).toISOString() : null,
                }),
              });
              if (sessionGenRef && gen !== sessionGenRef.current) return;
              updateCtx((current: Obj) => ({
                ...current,
                memories: [
                  ...(current.memories || []).filter((memory: Obj) => memory.id !== created.id),
                  created,
                ],
              }));
              setV((current: string) => (current === submittedV ? "" : current));
              setExpiry((current: string) => (current === submittedExpiry ? "" : current));
            } catch (e) {
              if (!sessionGenRef || gen === sessionGenRef.current) fail(e);
            } finally {
              memorySubmittingRef.current = false;
            }
          });
          memoryCreateQueueRef.current = { promise: next, bodyKey };
          void next.then(() => { if (memoryCreateQueueRef.current?.promise === next) memoryCreateQueueRef.current = null; });
        }}
        className="mb-4"
      >
        <textarea
          value={v}
          onChange={(e) => setV(e.target.value)}
          placeholder={language === "zh" ? "例如：妈妈不吃辣" : "e.g. Mom does not eat spicy food"}
          className="field min-h-20"
          required
        />
        <select
          value={expiry}
          onChange={(e) => setExpiry(e.target.value)}
          aria-label={language === "zh" ? "有效期" : "Expires"}
          className="field mt-2"
        >
          <option value="">{language === "zh" ? "长期有效" : "No expiry"}</option>
          <option value="1">{language === "zh" ? "1 天后过期" : "Expires in 1 day"}</option>
          <option value="7">{language === "zh" ? "1 周后过期" : "Expires in 1 week"}</option>
          <option value="30">{language === "zh" ? "1 个月后过期" : "Expires in 1 month"}</option>
        </select>
        <button className="small-primary">{language === "zh" ? "添加记忆" : "Add memory"}</button>
      </form>
      {visibleMemories.length > 1 && (
        <input
          value={memorySearch}
          onChange={(e) => setMemorySearch(e.target.value)}
          placeholder={language === "zh" ? "搜索记忆…" : "Search memories…"}
          aria-label={language === "zh" ? "搜索记忆" : "Search memories"}
          className="field mb-2"
        />
      )}
      {memorySearch && shownMemories.length === 0 && (
        <p className="text-sm text-[#8d99ad]">{language === "zh" ? "没有匹配的记忆。" : "No memories match."}</p>
      )}
      {shownMemories
        .map((m: Obj) => (
          <Card key={m.id}>
            {editingMemoryId === m.id ? (
              <form
                className="space-y-2 text-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const gen = sessionGenRef?.current;
                  const body: Obj = { content: f.get("content"), validity: f.get("validity") || "current" };
                  const exp = String(f.get("expiry") ?? "keep");
                  if (exp !== "keep") body.expires_at = exp === "" ? null : new Date(Date.now() + Number(exp) * 86400_000).toISOString();
                  const bodyKey = JSON.stringify({ ...body, expires_at: exp });
                  const queued = memoryEditQueueRef.current.get(m.id);
                  if (queued && queued.bodyKey === bodyKey) return;
                  const prev = queued?.promise || Promise.resolve();
                  const next = prev.then(async () => {
                    memoryEditSubmittingRef.current.add(m.id);
                    try {
                      const updated = await call(`/memories/${m.id}`, token, { method: "PATCH", body: JSON.stringify(body) });
                      if (sessionGenRef && gen !== sessionGenRef.current) return;
                      updateCtx((current: Obj) => ({
                        ...current,
                        memories: (current.memories || []).map((x: Obj) => (x.id === m.id ? updated : x)),
                      }));
                      setMemoryEditDrafts((current: Record<string, { content: string; validity: string; expiry: string }>) => { if (current[m.id]?.content !== body.content) return current; const next = { ...current }; delete next[m.id]; return next; });
                      setEditingMemoryId(null);
                    } catch (err) { if (!sessionGenRef || gen === sessionGenRef.current) fail(err); } finally { memoryEditSubmittingRef.current.delete(m.id); }
                  });
                  memoryEditQueueRef.current.set(m.id, { promise: next, bodyKey });
                  void next.then(() => { if (memoryEditQueueRef.current.get(m.id)?.promise === next) memoryEditQueueRef.current.delete(m.id); });
                }}
              >
                <textarea name="content" defaultValue={memoryEditDrafts[m.id]?.content ?? m.content} onChange={(e) => setMemoryEditDrafts((current: Record<string, { content: string; validity: string; expiry: string }>) => ({ ...current, [m.id]: { ...(current[m.id] || { content: m.content, validity: m.validity, expiry: "keep" }), content: e.target.value } }))} className="field min-h-20" aria-label={language === "zh" ? "记忆内容" : "Memory content"} required />
                <input name="validity" defaultValue={memoryEditDrafts[m.id]?.validity ?? m.validity} onChange={(e) => setMemoryEditDrafts((current: Record<string, { content: string; validity: string; expiry: string }>) => ({ ...current, [m.id]: { ...(current[m.id] || { content: m.content, validity: m.validity, expiry: "keep" }), validity: e.target.value } }))} maxLength={32} className="field" aria-label={language === "zh" ? "有效性" : "Validity"} />
                <select name="expiry" defaultValue={memoryEditDrafts[m.id]?.expiry ?? "keep"} onChange={(e) => setMemoryEditDrafts((current: Record<string, { content: string; validity: string; expiry: string }>) => ({ ...current, [m.id]: { ...(current[m.id] || { content: m.content, validity: m.validity, expiry: "keep" }), expiry: e.target.value } }))} className="field" aria-label={language === "zh" ? "有效期" : "Expires"}>
                  <option value="keep">{language === "zh" ? "保持当前有效期" : "Keep current expiry"}</option>
                  <option value="">{language === "zh" ? "长期有效" : "No expiry"}</option>
                  <option value="1">{language === "zh" ? "1 天后过期" : "Expires in 1 day"}</option>
                  <option value="7">{language === "zh" ? "1 周后过期" : "Expires in 1 week"}</option>
                  <option value="30">{language === "zh" ? "1 个月后过期" : "Expires in 1 month"}</option>
                </select>
                <div className="flex gap-2">
                  <button type="submit" className="small-primary">{language === "zh" ? "保存" : "Save"}</button>
                  <button type="button" onClick={() => { setMemoryEditDrafts((current: Record<string, { content: string; validity: string; expiry: string }>) => { const next = { ...current }; delete next[m.id]; return next; }); setEditingMemoryId(null); }} className="rounded-lg border border-[#30394b] px-3 py-1 text-sm">{language === "zh" ? "取消" : "Cancel"}</button>
                </div>
              </form>
            ) : (
              <>
                <p className="m-0 break-words">{m.content}</p>
                <div className="mt-2 flex justify-between text-xs text-[#657189]">
                  <span>
                    v{m.version} · {m.validity === "current" ? (language === "zh" ? "当前" : "current") : m.validity}
                    {m.expires_at && <> · {language === "zh" ? "有效期至" : "Expires"} {formatMoment(parseServerTime(m.expires_at), language, "date")}</>}
                  </span>
                  <span className="flex shrink-0 gap-2">
                    {me?.id === m.owner_id && (
                      <button onClick={() => setEditingMemoryId(m.id)} className="link-action text-[#b9b2ff]">
                        {language === "zh" ? "编辑" : "Edit"}
                      </button>
                    )}
                    <button
                      onClick={async () => {
                        const gen = sessionGenRef?.current;
                        try {
                          await call(`/memories/${m.id}`, token, { method: "DELETE" });
                          if (sessionGenRef && gen !== sessionGenRef.current) return;
                          updateCtx((current: Obj) => ({
                            ...current,
                            memories: (current.memories || []).filter((memory: Obj) => memory.id !== m.id),
                          }));
                        } catch (err) { if (!sessionGenRef || gen === sessionGenRef.current) fail(err); }
                      }}
                      className="link-action text-red-300"
                    >
                      {language === "zh" ? "撤销" : "Revoke"}
                    </button>
                  </span>
                </div>
              </>
            )}
          </Card>
        ))}
    </>
  );
}
function PollPanel({ ctx, token, gid, refresh, fail, sessionGenRef, pollCreateDraft, setPollCreateDraft, pollChoices: choices, setPollChoices: setChoices }: any) {
  const { language } = useI18n();
  // The create draft lives in ContextPanel (round 1249):
  // switching tabs unmounts this panel, and local form
  // state took the unsaved draft with it. The setters
  // accept updater functions so a create that lands
  // after the user typed the next poll only clears the
  // fields still holding the submitted values.
  const question = pollCreateDraft.question, options = pollCreateDraft.options;
  const setQuestion = (next: any) => setPollCreateDraft((current: any) => ({ ...current, question: typeof next === "function" ? next(current.question) : next }));
  const setOptions = (next: any) => setPollCreateDraft((current: any) => ({ ...current, options: typeof next === "function" ? next(current.options) : next }));
  // Unsaved choices live in ContextPanel (round 1253)
  // so a tab switch does not drop the pick.
  // Vote saves for one poll run in tap order (round 1220):
  // saving Alpha (slow POST) then changing to Beta and saving
  // again let Alpha land last and silently become the
  // recorded vote, so saves queue per poll.
  const voteSaveQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  // One poll creation at a time (round 1169): a double-tap on
  // Start a vote fired two POST /polls and left two identical
  // votes in the panel.
  const pollSubmittingRef = useRef(false);
  // Poll creates queue in submit order (round 1230): the
  // boolean alone swallowed a second, different question
  // submitted while the first create was in flight.
  const pollCreateQueueRef = useRef<{ promise: Promise<void>; bodyKey: string } | null>(null);
  return (
    <>
      <PanelTitle title={language === "zh" ? "快速投票" : "Quick votes"} />
      <p className="text-xs text-[#8d99ad]">
        {language === "zh" ? "一起选择日期、地点、餐食，或任何小决定。" : "Let everyone choose a day, place, meal, or any small decision together."}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const values = options.split("\n").map((x: string) => x.trim()).filter(Boolean);
          const submittedQuestion = question;
          const submittedOptions = options;
          const bodyKey = JSON.stringify({ question: submittedQuestion, options: values });
          // A create still in flight at sign-out must not land its
          // form clear / refresh / error banner in the next account
          // on this page (round 1140).
          const gen = sessionGenRef?.current;
          const queued = pollCreateQueueRef.current;
          if (queued && queued.bodyKey === bodyKey) return;
          const prev = queued?.promise || Promise.resolve();
          const next = prev.then(async () => {
            pollSubmittingRef.current = true;
            try {
              await call("/groups/" + gid + "/polls", token, {
                method: "POST",
                body: bodyKey,
              });
              if (sessionGenRef && gen !== sessionGenRef.current) return;
              setQuestion((current: string) => (current === submittedQuestion ? "" : current));
              setOptions((current: string) => (current === submittedOptions ? "" : current));
              refresh();
            } catch (e) {
              if (!sessionGenRef || gen === sessionGenRef.current) fail(e);
            } finally {
              pollSubmittingRef.current = false;
            }
          });
          pollCreateQueueRef.current = { promise: next, bodyKey };
          void next.then(() => { if (pollCreateQueueRef.current?.promise === next) pollCreateQueueRef.current = null; });
        }}
        className="mb-4"
      >
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={language === "zh" ? "我们来选择什么？" : "What should we choose?"}
          className="field"
          required
        />
        <textarea
          value={options}
          onChange={(e) => setOptions(e.target.value)}
          placeholder={language === "zh" ? "每行一个选项\n周六\n周日" : "One option per line\nSaturday\nSunday"}
          className="field mt-2 min-h-20"
          required
        />
        <p className="mt-1 text-[11px] text-[#8d99ad]">
          {language === "zh" ? "每行一个选项，最少 2 个、最多 10 个。" : "One option per line, 2–10 options."}
        </p>
        <button className="small-primary">{language === "zh" ? "发起投票" : "Start a vote"}</button>
      </form>
      {(ctx.polls || []).map((poll: Obj) => {
        const selected = choices[poll.id] || poll.selected_option_ids || [];
        return (
          <Card key={poll.id}>
            <div className="flex items-start justify-between gap-2">
              <b className="min-w-0 break-words">{poll.question}</b>
              <span className="shrink-0 text-[11px] text-[#8d99ad]">{poll.total_voters || 0} {language === "zh" ? "人已投" : "voted"}</span>
            </div>
            <div className="mt-3 space-y-2">
              {poll.options.map((option: Obj) => (
                <button
                  key={option.id}
                  onClick={() => setChoices((old: Record<string, string[]>) => ({ ...old, [poll.id]: [option.id] }))}
                  className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm ${selected.includes(option.id) ? "border-[#8b7cf6] bg-[#29243f]" : "border-[#30394b]"}`}
                >
                  <span className="min-w-0 break-words">{selected.includes(option.id) ? "● " : "○ "}{option.label}</span>
                  <span className="ml-2 shrink-0 text-xs text-[#8d99ad]">{option.votes}</span>
                </button>
              ))}
            </div>
            <button
              onClick={() => {
                if (!selected.length) return;
                const gen = sessionGenRef?.current;
                const chosen = [...selected];
                const prev = voteSaveQueueRef.current.get(poll.id) || Promise.resolve();
                const next = prev.then(async () => {
                  try {
                    await call("/polls/" + poll.id + "/vote", token, {
                      method: "POST",
                      body: JSON.stringify({ option_ids: chosen }),
                    });
                    if (sessionGenRef && gen !== sessionGenRef.current) return;
                    refresh();
                  } catch (e) {
                    if (!sessionGenRef || gen === sessionGenRef.current) fail(e);
                  }
                });
                voteSaveQueueRef.current.set(poll.id, next);
              }}
              className="small-primary"
            >
              {language === "zh" ? "保存我的选择" : "Save my choice"}
            </button>
          </Card>
        );
      })}
    </>
  );
}

function DecisionPanel({ ctx, token, gid, me, refresh, fail, sessionGenRef, planCreateDraft, setPlanCreateDraft }: any) {
  const { language } = useI18n();
  // The create draft lives in ContextPanel (round 1247):
  // switching tabs unmounts this panel, and local form
  // state took the unsaved draft with it. The setters
  // accept updater functions so a create that lands
  // after the user typed the next plan only clears the
  // fields still holding the submitted values.
  const title = planCreateDraft.title, description = planCreateDraft.description, policy = planCreateDraft.policy;
  const setTitle = (next: any) => setPlanCreateDraft((current: any) => ({ ...current, title: typeof next === "function" ? next(current.title) : next }));
  const setDescription = (next: any) => setPlanCreateDraft((current: any) => ({ ...current, description: typeof next === "function" ? next(current.description) : next }));
  const setPolicy = (next: any) => setPlanCreateDraft((current: any) => ({ ...current, policy: typeof next === "function" ? next(current.policy) : next }));
  // One plan creation at a time (round 1171): a double-tap
  // on Create plan fired two POST decisions and left two
  // identical plan cards.
  const planSubmittingRef = useRef(false);
  // Plan creates queue in submit order (round 1232): the
  // boolean alone swallowed a second, different plan
  // submitted while the first create was in flight.
  const planCreateQueueRef = useRef<{ promise: Promise<void>; bodyKey: string } | null>(null);
  // One plan next-step creation at a time (round 1181): a
  // second Add next step tap while the first POST actions
  // was in flight created a second identical step card.
  const stepSubmittingRef = useRef(false);
  // Next-step adds queue in tap order (round 1235): the
  // boolean alone swallowed a second, different step
  // tapped while the first add was in flight.
  const stepCreateQueueRef = useRef<{ promise: Promise<void>; bodyKey: string } | null>(null);
  // One plan supersede at a time (round 1182): a second
  // Change plan tap while the first POST supersede was in
  // flight created a second replacement plan card.
  const changeSubmittingRef = useRef(false);
  // Supersedes queue in tap order (round 1236): the boolean
  // alone swallowed a second, different replacement tapped
  // while the first supersede was in flight.
  const changeQueueRef = useRef<{ promise: Promise<void>; bodyKey: string } | null>(null);
  // Agree/disagree taps for one plan run in tap order
  // (round 1221): agreeing (slow POST) then changing to
  // disagree let the agree land last and silently approve
  // the plan, so approvals queue per decision.
  const approveQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const submitApproval = (decisionId: string, approved: boolean) => {
    const gen = sessionGenRef?.current;
    const prev = approveQueueRef.current.get(decisionId) || Promise.resolve();
    const next = prev.then(async () => {
      try {
        await call(`/decisions/${decisionId}/approve`, token, {
          method: "POST",
          body: JSON.stringify({ approved }),
        });
      } catch (e) {
        if (!sessionGenRef || gen === sessionGenRef.current) fail(e);
        return;
      }
      if (sessionGenRef && gen !== sessionGenRef.current) return;
      refresh();
    });
    approveQueueRef.current.set(decisionId, next);
  };
  return (
    <>
      <PanelTitle title={language === "zh" ? "计划" : "Plans"} />
      {!ctx.decisions?.length && (
        <p className="mb-3 text-xs text-[#8d99ad]">
          {language === "zh" ? "还没有计划。把讨论变成一个可以确认的计划，成员可以确认或补充细节。" : "No plans yet. Turn a discussion into a plan members can confirm or add details to."}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const submittedTitle = title;
          const submittedDescription = description;
          const submittedPolicy = policy;
          const bodyKey = JSON.stringify({ title: submittedTitle, description: submittedDescription, approval_policy: submittedPolicy });
          // A create still in flight at sign-out must not land its
          // form clear / refresh / error banner in the next account
          // on this page (round 1141).
          const gen = sessionGenRef?.current;
          const queued = planCreateQueueRef.current;
          if (queued && queued.bodyKey === bodyKey) return;
          const prev = queued?.promise || Promise.resolve();
          const next = prev.then(async () => {
            planSubmittingRef.current = true;
            try {
              await call(`/groups/${gid}/decisions`, token, {
                method: "POST",
                body: bodyKey,
              });
              if (sessionGenRef && gen !== sessionGenRef.current) return;
              setTitle((current: string) => (current === submittedTitle ? "" : current));
              setDescription((current: string) => (current === submittedDescription ? "" : current));
              setPolicy((current: string) => (current === submittedPolicy ? "all_humans" : current));
              refresh();
            } catch (e) {
              if (!sessionGenRef || gen === sessionGenRef.current) fail(e);
            } finally {
              planSubmittingRef.current = false;
            }
          });
          planCreateQueueRef.current = { promise: next, bodyKey };
          void next.then(() => { if (planCreateQueueRef.current?.promise === next) planCreateQueueRef.current = null; });
        }}
        className="mb-4"
      >
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={language === "zh" ? "我们要一起计划什么？" : "What are we planning?"}
          className="field"
          required
        />
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={language === "zh" ? "补充细节、选项，或还需要决定的事情" : "Add details, options, or what still needs deciding"}
          className="field mt-2"
          required
        />
        <select
          value={policy}
          onChange={(e) => setPolicy(e.target.value)}
          aria-label={language === "zh" ? "通过规则" : "Approval rule"}
          className="field mt-2"
        >
          <option value="all_humans">{language === "zh" ? "需要所有人同意" : "Everyone must agree"}</option>
          <option value="majority">{language === "zh" ? "多数人同意即可" : "Majority is enough"}</option>
        </select>
        <button className="small-primary">{language === "zh" ? "创建计划" : "Create plan"}</button>
      </form>
      {ctx.decisions.map((d: Obj) => (
        <Card key={d.id}>
          <div className="flex items-start justify-between gap-2">
            <b className="min-w-0 break-words">{d.title}</b>
            <span className="rounded-full bg-[#202d3b] px-2 py-1 text-[11px] text-[#a9d8cb]">
              {d.confirmed_count || 0}/{d.people_count || 0} {language === "zh" ? "人已确认" : "confirmed"}
            </span>
          </div>
          <p className="my-1 break-words text-xs text-[#aab3c4]">{d.description}</p>
          <span className="rounded-full bg-[#29243f] px-2 py-1 text-[11px] text-[#b9b2ff]">
            {d.state === "APPROVED" ? (d.approval_policy === "majority" ? (language === "zh" ? "多数已同意" : "Majority agreed") : (language === "zh" ? "大家已同意" : "Everyone agreed")) : d.state === "SUPERSEDED" ? (language === "zh" ? "已替换" : "Replaced") : (language === "zh" ? "还在讨论" : "Still discussing")}
          </span>
          {d.approval_policy === "majority" && (
            <span className="ml-2 rounded-full bg-[#202d3b] px-2 py-1 text-[11px] text-[#a9d8cb]">
              {language === "zh" ? "多数通过" : "Majority rule"}
            </span>
          )}
          {!["APPROVED", "SUPERSEDED"].includes(d.state) && (
            <button
              onClick={() => submitApproval(d.id, true)}
              className="ml-2 text-xs text-emerald-300"
            >
              {language === "zh" ? "我同意" : "I agree"}
            </button>
          )}
          {!["APPROVED", "SUPERSEDED"].includes(d.state) && (
            <button
              onClick={() => submitApproval(d.id, false)}
              className="ml-2 text-xs text-red-300"
            >
              {language === "zh" ? "我不同意" : "I disagree"}
            </button>
          )}
          {d.objected_by?.length > 0 && (
            <span className="ml-2 text-[11px] text-red-300">
              {language === "zh" ? "反对：" : "Objected: "}{d.objected_by.join("、")}
            </span>
          )}
          {d.state !== "SUPERSEDED" && (
            <button
              onClick={() => {
                const title = prompt(language === "zh" ? "下一步要做什么？" : "What is the next step?");
                if (!title) return;
                const bodyKey = JSON.stringify({ title, owner_id: me.id, decision_id: d.id });
                const queued = stepCreateQueueRef.current;
                if (queued && queued.bodyKey === bodyKey) return;
                // A next-step request still in flight at sign-out
                // must not land its refresh / error banner in the
                // next account on this page (round 1143).
                const gen = sessionGenRef?.current;
                const prev = queued?.promise || Promise.resolve();
                const next = prev.then(async () => {
                  stepSubmittingRef.current = true;
                  try {
                    await call(`/groups/${gid}/actions`, token, {
                      method: "POST",
                      body: bodyKey,
                    });
                  } catch (e) {
                    if (!sessionGenRef || gen === sessionGenRef.current) fail(e);
                    return;
                  } finally {
                    stepSubmittingRef.current = false;
                  }
                  if (sessionGenRef && gen !== sessionGenRef.current) return;
                  refresh();
                });
                stepCreateQueueRef.current = { promise: next, bodyKey };
                void next.then(() => { if (stepCreateQueueRef.current?.promise === next) stepCreateQueueRef.current = null; });
              }}
              className="ml-2 text-xs text-cyan-300"
            >
              {language === "zh" ? "添加下一步" : "Add next step"}
            </button>
          )}
          {d.state === "APPROVED" && (
            <button
              onClick={() => {
                const t = prompt(language === "zh" ? "新的计划标题" : "Replacement decision title");
                const x = t && prompt(language === "zh" ? "新的计划说明" : "Replacement description");
                if (!t || !x) return;
                const bodyKey = JSON.stringify({
                  decision_id: d.id,
                  replacement_title: t,
                  replacement_description: x,
                });
                const queued = changeQueueRef.current;
                if (queued && queued.bodyKey === bodyKey) return;
                // Same in-flight sign-out guard as the next-step
                // handler above (round 1143).
                const gen = sessionGenRef?.current;
                const prev = queued?.promise || Promise.resolve();
                const next = prev.then(async () => {
                  changeSubmittingRef.current = true;
                  try {
                    await call(`/decisions/${d.id}/supersede`, token, {
                      method: "POST",
                      body: JSON.stringify({
                        replacement_title: t,
                        replacement_description: x,
                      }),
                    });
                  } catch (e) {
                    if (!sessionGenRef || gen === sessionGenRef.current) fail(e);
                    return;
                  } finally {
                    changeSubmittingRef.current = false;
                  }
                  if (sessionGenRef && gen !== sessionGenRef.current) return;
                  refresh();
                });
                changeQueueRef.current = { promise: next, bodyKey };
                void next.then(() => { if (changeQueueRef.current?.promise === next) changeQueueRef.current = null; });
              }}
              className="ml-2 text-xs text-amber-300"
            >
              {language === "zh" ? "修改计划" : "Change plan"}
            </button>
          )}
        </Card>
      ))}
    </>
  );
}
function ActionPanel({ ctx, token, gid, me, refresh, fail, sessionGenRef, actionCreateDraft, setActionCreateDraft }: any) {
  const { language } = useI18n();
  // The create draft lives in ContextPanel (round 1248):
  // switching tabs unmounts this panel, and local form
  // state took the unsaved draft with it. The setters
  // accept updater functions so a create that lands
  // after the user typed the next step only clears the
  // fields still holding the submitted values.
  const v = actionCreateDraft.v, dueAt = actionCreateDraft.dueAt, ownerId = actionCreateDraft.ownerId;
  const setV = (next: any) => setActionCreateDraft((current: any) => ({ ...current, v: typeof next === "function" ? next(current.v) : next }));
  const setDueAt = (next: any) => setActionCreateDraft((current: any) => ({ ...current, dueAt: typeof next === "function" ? next(current.dueAt) : next }));
  const setOwnerId = (next: any) => setActionCreateDraft((current: any) => ({ ...current, ownerId: typeof next === "function" ? next(current.ownerId) : next }));
  // One next-step creation at a time (round 1172): a double-tap
  // on Add next step fired two POST actions and left two
  // identical next-step cards.
  const actionSubmittingRef = useRef(false);
  // Next-step creates queue in submit order (round 1233):
  // the boolean alone swallowed a second, different step
  // submitted while the first create was in flight.
  const actionCreateQueueRef = useRef<{ promise: Promise<void>; bodyKey: string } | null>(null);
  // Status/owner saves run in pick order per action
  // (round 1208): the selects fired a PATCH per change
  // with no ordering, so picking DONE then CANCELLED
  // while the first PATCH was slow let that PATCH land
  // last and silently restore DONE over the last choice.
  const actionSaveQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const saveAction = (a: Obj, body: Obj) => {
    const gen = sessionGenRef?.current;
    const queued = (actionSaveQueueRef.current.get(a.id) || Promise.resolve()).then(async () => {
      try {
        await call(`/actions/${a.id}`, token, { method: "PATCH", body: JSON.stringify(body) });
        if (sessionGenRef && gen !== sessionGenRef.current) return;
        refresh();
      } catch (err) {
        if (sessionGenRef && gen !== sessionGenRef.current) return;
        // The select is controlled by server state, but without
        // a re-render the browser keeps the user's pick: on a
        // failed PATCH the card and the dropdown would disagree.
        // Show the error and re-render from the server so the
        // dropdown snaps back to the real value.
        fail(err);
        refresh();
      }
    });
    actionSaveQueueRef.current.set(a.id, queued);
  };
  // "now" lives in state, refreshed by an effect + a 60s timer: calling
  // Date.now() during render trips the React Compiler lint in CI (the
  // Events panel uses the same pattern for its expired tags).
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <>
      <PanelTitle title={language === "zh" ? "下一步" : "Next steps"} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const submittedV = v;
          const submittedDueAt = dueAt;
          const submittedOwnerId = ownerId;
          const bodyKey = JSON.stringify({
            title: submittedV,
            owner_id: submittedOwnerId || me.id,
            due_at: submittedDueAt ? new Date(submittedDueAt).toISOString() : null,
          });
          // A create still in flight at sign-out must not land its
          // form clear / refresh / error banner in the next account
          // on this page (round 1142).
          const gen = sessionGenRef?.current;
          const queued = actionCreateQueueRef.current;
          if (queued && queued.bodyKey === bodyKey) return;
          const prev = queued?.promise || Promise.resolve();
          const next = prev.then(async () => {
            actionSubmittingRef.current = true;
            try {
              await call(`/groups/${gid}/actions`, token, {
                method: "POST",
                body: bodyKey,
              });
              if (sessionGenRef && gen !== sessionGenRef.current) return;
              setV((current: string) => (current === submittedV ? "" : current));
              setDueAt((current: string) => (current === submittedDueAt ? "" : current));
              setOwnerId((current: string) => (current === submittedOwnerId ? me.id : current));
              refresh();
            } catch (e) {
              if (!sessionGenRef || gen === sessionGenRef.current) fail(e);
            } finally {
              actionSubmittingRef.current = false;
            }
          });
          actionCreateQueueRef.current = { promise: next, bodyKey };
          void next.then(() => { if (actionCreateQueueRef.current?.promise === next) actionCreateQueueRef.current = null; });
        }}
        className="mb-4"
      >
        <input
          value={v}
          onChange={(e) => setV(e.target.value)}
          placeholder={language === "zh" ? "接下来需要做什么？" : "What needs to happen next?"}
          className="field"
          required
        />
        <label className="mt-2 block text-xs text-[#8d99ad]">
          {language === "zh" ? "负责人" : "Owner"}
          <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className="field mt-1">
            {(ctx.members || []).map((m: Obj) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
          </select>
        </label>
        <label className="mt-2 block text-xs text-[#8d99ad]">
          {language === "zh" ? "可选提醒时间" : "Optional reminder"}
          <input
            type="datetime-local"
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
            className="field mt-1"
          />
        </label>
        <button className="small-primary">{language === "zh" ? "添加下一步" : "Add next step"}</button>
      </form>
      {ctx.actions.map((a: Obj) => (
        <Card key={a.id}>
          <div className="flex items-start justify-between gap-2">
            <span className="min-w-0 break-words">
              {a.status === "DONE" ? "✓" : "○"} {a.title}
              {a.owner_id && (ctx.members || []).find((m: Obj) => m.id === a.owner_id) && (
                <small className="mt-1 block text-[#8d99ad]">
                  {(ctx.members || []).find((m: Obj) => m.id === a.owner_id).display_name}
                </small>
              )}
              {a.due_at && (
                <small className={`mt-1 block ${a.status !== "DONE" && parseServerTime(a.due_at) < now ? "text-red-300" : "text-[#8d99ad]"}`}>
                  {a.status !== "DONE" && parseServerTime(a.due_at) < now ? (language === "zh" ? "已逾期 · " : "Overdue · ") : (language === "zh" ? "截止 · " : "Due · ")}
                  {formatMoment(parseServerTime(a.due_at), language, "datetime")}
                </small>
              )}
            </span>
            <div className="flex shrink-0 flex-col items-end gap-1">
            <select
              value={a.status}
              onChange={(e) => saveAction(a, { status: e.target.value })}
              className="compact-select bg-transparent text-xs text-[#b9b2ff]"
            >
              <option value="OPEN">{language === "zh" ? "未开始" : "OPEN"}</option>
              <option value="IN_PROGRESS">{language === "zh" ? "进行中" : "IN_PROGRESS"}</option>
              <option value="DONE">{language === "zh" ? "已完成" : "DONE"}</option>
              <option value="CANCELLED">{language === "zh" ? "已取消" : "CANCELLED"}</option>
            </select>
            <select
              value={a.owner_id || ""}
              aria-label={language === "zh" ? "负责人" : "Owner"}
              onChange={(e) => saveAction(a, { owner_id: e.target.value || null })}
              className="compact-select bg-transparent text-xs text-[#b9b2ff]"
            >
              <option value="">{language === "zh" ? "未指定负责人" : "Unassigned"}</option>
              {(ctx.members || []).map((m: Obj) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
            </select>
            </div>
          </div>
        </Card>
      ))}
    </>
  );
}
// Share-links list (round 10 round 13): the room ⋯ menu used to offer
// only a blind bulk revoke (native confirm, revokes every active link).
// The list endpoint already existed — this dialog shows each link's
// message snippet, expiry and status, with a per-link revoke. Members
// only see their own links (the endpoint scopes by role); the revoke
// endpoint itself enforces creator-or-owner.
function ShareLinksDialog({ token, gid, messages, close, fail, sessionGenRef, shareLinksLoadRef }: any) {
  const stale = (gen: number) => gen !== sessionGenRef.current;
  const { language } = useI18n();
  const [links, setLinks] = useState<Obj[]>([]);
  const [loaded, setLoaded] = useState(false);
  // "now" lives in state, set by an effect: calling Date.now() during
  // render trips the React Compiler lint in CI.
  const [now, setNow] = useState(0);
  useEffect(() => { setNow(Date.now()); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key !== "Escape") return; e.stopPropagation(); close(); };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close]);
  const load = () => { const gen = sessionGenRef.current; if (!shareLinksLoadRef.current || shareLinksLoadRef.current.gid !== gid) { const pending: Promise<Obj[]> = call(`/groups/${gid}/share-links`, token); const entry = { gid, promise: pending }; shareLinksLoadRef.current = entry; void pending.catch(() => {}).finally(() => { if (shareLinksLoadRef.current === entry) shareLinksLoadRef.current = null; }); } return shareLinksLoadRef.current.promise.then((rows: Obj[]) => { if (!stale(gen)) { setLinks(rows); setLoaded(true); } }).catch((e: any) => { if (!stale(gen)) fail(e); }); };
  // Load once on open: `load` is re-created each render, so listing it
  // as a dep would refetch the list in a loop.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, []);
  const fmt = (d: string) => formatMoment(parseServerTime(d), language, "datetime");
  const snippet = (mid: string) => {
    const m = (messages || []).find((x: Obj) => x.id === mid);
    if (!m) return language === "zh" ? "消息不可见" : "Message unavailable";
    return String(m.content || "").slice(0, 80) || (language === "zh" ? "（无文字）" : "(no text)");
  };
  const statusOf = (l: Obj) => {
    if (l.revoked) return "revoked";
    if (parseServerTime(l.expires_at) <= now) return "expired";
    return "active";
  };
  const revokeOne = async (id: string) => {
    const gen = sessionGenRef.current;
    try { await call(`/groups/${gid}/share-links/${id}`, token, { method: "DELETE" }); if (!stale(gen)) await load(); } catch (e) { if (!stale(gen)) fail(e); }
  };
  const revokeAll = async () => {
    const active = links.filter((l) => statusOf(l) === "active");
    if (!active.length) return;
    if (!confirm(language === "zh" ? `撤销 ${active.length} 个分享链接？` : `Revoke ${active.length} active share link(s)?`)) return;
    const gen = sessionGenRef.current;
    try { await Promise.all(active.map((l) => call(`/groups/${gid}/share-links/${l.id}`, token, { method: "DELETE" }))); if (!stale(gen)) await load(); } catch (e) { if (!stale(gen)) fail(e); }
  };
  return (
    <div className="fixed inset-0 z-50 grid grid-cols-1 place-items-center bg-black/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-[#30394b] bg-[#121722] p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">{language === "zh" ? "分享链接" : "Share links"}</h2>
          <button onClick={close} aria-label={language === "zh" ? "关闭" : "Close"} className="link-action icon-close text-[#8d99ad] hover:bg-[#252b3b]"><Icon name="x" size={16} /></button>
        </div>
        {!loaded ? (
          <p className="text-sm text-[#8d99ad]">{language === "zh" ? "加载中…" : "Loading…"}</p>
        ) : links.length === 0 ? (
          <p className="text-sm text-[#8d99ad]">{language === "zh" ? "还没有分享链接。从消息菜单的「分享消息链接」创建。" : "No share links yet. Create one from a message's ⋯ menu."}</p>
        ) : (
          <ul className="space-y-3">
            {links.map((l) => {
              const st = statusOf(l);
              return (
                <li key={l.id} className="rounded-xl border border-[#252c3a] p-3 text-sm">
                  <p className="break-words">{snippet(l.message_id)}</p>
                  <p className="mt-1 text-xs text-[#8d99ad]">
                    {language === "zh" ? "过期时间" : "Expires"} {fmt(l.expires_at)} ·{" "}
                    {st === "active" ? (language === "zh" ? "有效" : "Active") : st === "revoked" ? (language === "zh" ? "已撤销" : "Revoked") : (language === "zh" ? "已过期" : "Expired")}
                  </p>
                  {st === "active" && (
                    <button onClick={() => void revokeOne(l.id)} className="link-action mt-2 rounded-lg border border-[#30394b] text-xs text-red-300 hover:bg-[#252b3b]">
                      {language === "zh" ? "撤销此链接" : "Revoke this link"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {links.some((l) => statusOf(l) === "active") && (
          <button onClick={() => void revokeAll()} className="link-action mt-4 w-full rounded-lg border border-[#30394b] text-sm text-red-300 hover:bg-[#252b3b]">
            {language === "zh" ? "撤销全部有效链接" : "Revoke all active links"}
          </button>
        )}
      </div>
    </div>
  );
}
// Invite email drafts park per (me, room) outside the dialog:
// closing the dialog unmounts it, and the typed address used to
// be silently lost. Keyed by me.id too so a draft never surfaces
// for a different account signing in on this browser.
const inviteEmailDrafts = new Map<string, string>();
// Generated invite links park per (me, room) the same way:
// closing the dialog before copying used to drop the link,
// leaving only the pending row (email + expiry, no link), so
// the user had to invite again and mint a second live link.
// Keyed by me.id too so a link never surfaces for a different
// account signing in on this browser.
const inviteLinkDrafts = new Map<string, { url: string; expires: string; email: string }>();
function InviteDialog({ token, gid, me, close, done, fail, sessionGenRef }: any) {
  const { language } = useI18n();
  const draftKey = `${me?.id ?? ""}:${gid}`;
  const [emailDraft, setEmailDraft] = useState(() => inviteEmailDrafts.get(draftKey) ?? "");
  useEffect(() => {
    if (emailDraft) inviteEmailDrafts.set(draftKey, emailDraft);
    else inviteEmailDrafts.delete(draftKey);
  }, [draftKey, emailDraft]);
  const [inviteUrl, setInviteUrl] = useState(() => {
    const parked = inviteLinkDrafts.get(draftKey);
    if (parked && parked.expires && new Date(parked.expires).getTime() <= Date.now()) { inviteLinkDrafts.delete(draftKey); return ""; }
    return parked?.url ?? "";
  });
  const [inviteExpires, setInviteExpires] = useState(() => inviteLinkDrafts.get(draftKey)?.expires ?? "");
  const [alreadyMember, setAlreadyMember] = useState("");
  // One main path (round 1295): the backend mints a single
  // email-bound private link that serves new people (register)
  // and registered people (accept) alike, so the dialog leads
  // with that link and keeps the invitation-code form behind a
  // collapsed secondary toggle instead of explaining two kinds.
  const [otherWaysOpen, setOtherWaysOpen] = useState(false);
  const inviteCode = (() => { try { return new URL(inviteUrl).searchParams.get("invite") || ""; } catch { return ""; } })();
  const [pendingInvites, setPendingInvites] = useState<Obj[]>([]);
  // One invite at a time (round 1168): a double-tap on Invite
  // fired two POST /members and minted two pending invitations
  // (two live links) for the same email.
  const inviteSubmittingRef = useRef(false);
  // Invites queue in submit order (round 1229): the boolean
  // alone swallowed a second, different email submitted
  // while the first invite was in flight.
  const inviteQueueRef = useRef<{ promise: Promise<void>; email: string } | null>(null);
  // One revoke per invite at a time (round 1183): a double-tap on
  // a pending row's Revoke fired two DELETEs; the second 404'd
  // ("Invitation not found") and bannered over a revoke that had
  // actually worked.
  const inviteRevokingRef = useRef<Set<string>>(new Set());
  const stale = (gen: number) => gen !== sessionGenRef.current;
  // One pending-invite fetch at a time (round 1209):
  // the 2s poll below fired loadInvites with no
  // in-flight guard, so a GET slower than the poll
  // interval stacked overlapping fetches.
  const loadInvitesSubmittingRef = useRef(false);
  const loadInvites = () => { if (loadInvitesSubmittingRef.current) return Promise.resolve(); loadInvitesSubmittingRef.current = true; const gen = sessionGenRef.current; const parkedAtStart = inviteLinkDrafts.get(draftKey); return call(`/groups/${gid}/invites`,token).then((rows: Obj[]) => { if (stale(gen)) return; setPendingInvites(rows); const parked = inviteLinkDrafts.get(draftKey); if (parked && parked === parkedAtStart) { const live = rows.some((item: Obj) => !item.used_at && String(item.email || "").trim().toLowerCase() === parked.email.trim().toLowerCase() && (!item.expires_at || new Date(item.expires_at).getTime() > Date.now())); if (!live) { inviteLinkDrafts.delete(draftKey); setInviteUrl((current: string) => (current === parked.url ? "" : current)); setInviteExpires((current: string) => (current === parked.expires ? "" : current)); } } }).catch((e: any) => { if (!stale(gen)) fail(e); }).finally(() => { loadInvitesSubmittingRef.current = false; }); };
  // Pending rows and the link box show date + time: a date alone hides
  // when exactly the 7-day link lapses (round 9 round 5).
  const fmtExpiry = (d: string) => formatMoment(new Date(d).getTime(), language, "datetime");
  // A used invite must clear from an already-open dialog, not just on
  // reopen (round 1045): the list used to load only on mount, so a
  // member joining through the link left a stale Pending row behind.
  // Poll every 2s like the room view's ctx refresh (page.tsx:719);
  // the interval is cleared when the dialog unmounts.
  useEffect(() => {
    void loadInvites();
    const t = window.setInterval(() => void loadInvites(), 2_000);
    return () => window.clearInterval(t);
  }, [gid,token]);
  return (
    <Modal title={language === "zh" ? "邀请进这个房间" : "Invite someone to this room"} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const email = String(f.get("email") || "");
          // A parked link belongs to its own email: inviting
          // someone else must stop showing it immediately, or
          // copying/reading the box while the new invite is
          // in flight hands out the previous person's private
          // link. Clear only the display; the parked copy
          // stays until the new invite replaces it.
          const parkedLink = inviteLinkDrafts.get(draftKey);
          if (parkedLink && parkedLink.email.trim().toLowerCase() !== email.trim().toLowerCase()) {
            setInviteUrl("");
            setInviteExpires("");
          }
          const gen = sessionGenRef.current;
          const queued = inviteQueueRef.current;
          if (queued && queued.email === email) return;
          const prev = queued?.promise || Promise.resolve();
          const next = prev.then(async () => {
            inviteSubmittingRef.current = true;
            try {
              const result=await call(`/groups/${gid}/members`, token, {
                method: "POST",
                body: JSON.stringify({ email }),
              });
              // The invite landed, so its draft is consumed:
              // clear the parked copy directly (the sync
              // effect never runs if the dialog closed while
              // the request was in flight), guarded so a
              // newer address typed meanwhile survives.
              if (inviteEmailDrafts.get(draftKey) === email) inviteEmailDrafts.delete(draftKey);
              setEmailDraft((current: string) => (current === email ? "" : current));
              if (stale(gen)) return;
              if (result.already_member) {
                // Already an active member: say so in the dialog instead
                // of minting a useless pending invite (round 9 round 5).
                inviteLinkDrafts.delete(draftKey);
                setAlreadyMember(email);
                setInviteUrl("");
                setInviteExpires("");
                return;
              }
              if (result.pending && result.invite_token) {
                const url = `${window.location.origin}/?invite=${encodeURIComponent(result.invite_token)}`;
                inviteLinkDrafts.set(draftKey, { url, expires: result.expires_at || "", email });
                setInviteUrl(url);
                setInviteExpires(result.expires_at || "");
                setAlreadyMember("");
                void loadInvites();
                return;
              }
              done();
              close();
            } catch (e) {
              if (!stale(gen)) fail(e);
            } finally {
              inviteSubmittingRef.current = false;
            }
          });
          inviteQueueRef.current = { promise: next, email };
          void next.then(() => { if (inviteQueueRef.current?.promise === next) inviteQueueRef.current = null; });
        }}
      >
        <p className="text-sm text-[#8d99ad]">
          {language === "zh" ? "对方会收到专属链接，7 天内有效。" : "They'll get a private link, valid 7 days."}
        </p>
        <input
          name="email"
          type="email"
          value={emailDraft}
          onChange={(e) => setEmailDraft(e.target.value)}
          placeholder={language === "zh" ? "对方的邮箱" : "Their email"}
          className="field"
          required
        />
        <button className="small-primary">{language === "zh" ? "邀请" : "Invite"}</button>
        {alreadyMember && <p className="mt-2 text-sm text-[var(--danger)]">{language === "zh" ? `${alreadyMember} 已是本房间成员。` : `${alreadyMember} is already a member of this room.`}</p>}
        {inviteUrl && <div className="mt-3 rounded-xl bg-[#eef6ef] p-3 text-sm text-[#26483e]"><p className="mb-2 break-all">{inviteUrl}</p>{inviteExpires && <p className="mb-2 text-xs">{language === "zh" ? "有效期至" : "Expires"} {fmtExpiry(inviteExpires)}</p>}<button type="button" className="small-secondary" onClick={() => void navigator.clipboard.writeText(inviteUrl)}>{language === "zh" ? "复制链接" : "Copy link"}</button></div>}
        <button type="button" aria-expanded={otherWaysOpen} onClick={() => setOtherWaysOpen((open: boolean) => !open)} className="link-action link-action-block mt-3 text-sm text-[#8d99ad]">{language === "zh" ? "改用邀请码" : "Use a code instead"}</button>
        {otherWaysOpen && (inviteCode ? <div className="mt-2 rounded-xl bg-[#eef6ef] p-3 text-sm text-[#26483e]"><p className="mb-2">{language === "zh" ? "注册时粘贴这个邀请码也可以。" : "Or paste this code when registering."}</p><p className="invite-code mb-2 break-all">{inviteCode}</p><button type="button" className="small-secondary" onClick={() => void navigator.clipboard.writeText(inviteCode)}>{language === "zh" ? "复制邀请码" : "Copy code"}</button></div> : <p className="mt-2 text-sm text-[#8d99ad]">{language === "zh" ? "先在上方生成邀请链接，这里会出现邀请码。" : "Create an invite link above first, then a code appears here."}</p>)}
      </form>
      {pendingInvites.some((item:Obj) => !item.used_at) && <div className="mt-4 border-t border-[var(--line)] pt-3"><b className="text-sm">{language === "zh" ? "等待接受" : "Waiting to be accepted"}</b>{pendingInvites.filter((item:Obj) => !item.used_at).map((item:Obj) => <div key={item.id} className="mt-2 flex items-center justify-between gap-2 text-xs"><span className="min-w-0 flex-1 truncate">{item.email} · {language === "zh" ? "有效期至" : "Expires"} {fmtExpiry(item.expires_at)}</span><button className="link-action shrink-0 text-[var(--danger)]" onClick={() => { if (inviteRevokingRef.current.has(item.id)) return; inviteRevokingRef.current.add(item.id); const gen = sessionGenRef.current; void call(`/groups/${gid}/invites/${item.id}`,token,{method:"DELETE"}).then(() => { if (!stale(gen)) void loadInvites(); }).catch((e: any) => { if (!stale(gen)) fail(e); }).finally(() => { inviteRevokingRef.current.delete(item.id); }); }}>{language === "zh" ? "撤销" : "Revoke"}</button></div>)}</div>}
    </Modal>
  );
}
// DM drafts park per (me, target) outside the dialog component:
// closing the dialog unmounts it, and the typed text / staged
// attachment used to be silently lost (the room composer already
// parks its draft per room). Keyed by me.id too so a draft never
// surfaces for a different account signing in on this browser.
const dmDrafts = new Map<string, { text: string; attachment: Obj | null }>();
function DirectDialog({ token, me, target, close, fail, onZoom, lightboxOpen, sessionGenRef }: any) {
  const { language } = useI18n();
  const draftKey = `${me?.id ?? ""}:${target.id}`;
  const [thread, setThread] = useState<Obj | null>(null), [messages, setMessages] = useState<Obj[]>([]), [text, setText] = useState(() => dmDrafts.get(draftKey)?.text ?? ""), [busy, setBusy] = useState(false);
  const [attachment, setAttachment] = useState<Obj | null>(() => dmDrafts.get(draftKey)?.attachment ?? null);
  useEffect(() => {
    if (text || attachment) dmDrafts.set(draftKey, { text, attachment });
    else dmDrafts.delete(draftKey);
  }, [draftKey, text, attachment]);
  // Same upload-in-flight guard as the room composer: sending before the
  // upload lands would silently drop the attachment.
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  // Latest pick wins (round 1218): a slow first
  // upload landing after a second pick must not
  // replace the second pick's chip or parked draft.
  const uploadSeqRef = useRef(0);
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const filePicker = useRef<HTMLInputElement | null>(null);
  // Voice notes (round 10 round 4): the DM dialog had no mic at all.
  // Recording mirrors the room composer's flow, minus the speech
  // transcript — a DM take's content is always "🎙️ Voice message".
  const [recording, setRecording] = useState(false);
  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});
  const [audioSpeeds, setAudioSpeeds] = useState<Record<string, string>>({});
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
  // Reapply parked speeds whenever players (re)mount,
  // e.g. after the dialog reopens (round 1275).
  useEffect(() => {
    for (const [id, speed] of Object.entries(audioSpeeds)) { const el = audioRefs.current[id]; if (el) el.playbackRate = Number(speed); }
  }, [audioUrls, audioSpeeds, messages]);
  const recorder = useRef<MediaRecorder | null>(null);
  const voiceChunks = useRef<Blob[]>([]);
  const discardVoiceRef = useRef(false);
  // Closing the dialog unmounts it: a take still recording
  // must be discarded and the microphone released instead
  // of leaking a live stream with no way to stop it
  // (round 1278). onstop stops the tracks and the discard
  // flag keeps the take from sending. A normal stop or
  // cancel already nulled the recorder, so this is a
  // no-op then; the mounted flag also covers closing
  // while getUserMedia is still pending.
  const dmMountedRef = useRef(true);
  useEffect(() => {
    dmMountedRef.current = true;
    return () => {
      dmMountedRef.current = false;
      if (!recorder.current) return;
      discardVoiceRef.current = true;
      recorder.current.stop();
      recorder.current = null;
    };
  }, []);
  // Same one-download-per-attachment guard as the room view
  // (round 1198).
  const downloadSubmittingRef = useRef<Set<string>>(new Set());
  // Same one-preview-fetch-per-message guard as the room
  // view (round 1199).
  const previewSubmittingRef = useRef<Set<string>>(new Set());
  // Same one-voice-fetch-per-message guard as the room
  // view (round 1200).
  const voiceSubmittingRef = useRef<Set<string>>(new Set());
  // Escape closes the dialog, like the invite / add-helper modals.
  // While the lightbox sits above this dialog it owns Escape
  // (round 1116): capture listeners on window fire in registration
  // order, so this handler must stand down explicitly instead of
  // relying on the lightbox's stopPropagation (round 1117).
  useEffect(() => {
    if (lightboxOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key !== "Escape") return; e.stopPropagation(); close(); };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [lightboxOpen]);
  // One in-flight thread fetch at a time: the 2.5s poll
  // must not stack overlapping GETs when one is slower
  // than the interval (round 1211, same guard as the
  // invite-list poll).
  const loadInFlightRef = useRef(false);
  const load = async (id: string, gen = sessionGenRef?.current) => { if (loadInFlightRef.current) return; loadInFlightRef.current = true; try { const rows = await call(`/direct-threads/${id}/messages`, token); if (gen === sessionGenRef?.current) { setMessages(rows); setImageUrls((old) => { const n = { ...old }; for (const r of rows) { const parked = imagePreviewDrafts.get(String(r.id)); if (parked && !n[r.id]) n[r.id] = parked; } return n; }); setAudioUrls((old) => { const n = { ...old }; for (const r of rows) { const parked = voicePlayerDrafts.get(String(r.id)); if (parked && !n[r.id]) n[r.id] = parked.url; } return n; }); setAudioSpeeds((old) => { const n = { ...old }; for (const r of rows) { const parked = voicePlayerDrafts.get(String(r.id)); if (parked && !n[r.id]) n[r.id] = parked.speed; } return n; }); } } finally { loadInFlightRef.current = false; } };
  useEffect(() => {
    let active = true;
    const gen = sessionGenRef?.current;
    call("/direct-threads", token, { method: "GET" }).then(async (threads) => {
      const existing = threads.find((x: Obj) => x.other_user.id === target.id);
      const current = existing || await call("/direct-threads", token, { method: "POST", body: JSON.stringify({ user_id: target.id }) });
      if (active && gen === sessionGenRef?.current) { setThread(current); await load(current.id, gen); }
    }).catch((e) => { if (gen === sessionGenRef?.current) fail(e); });
    return () => { active = false; };
  }, [token, target.id]);
  useEffect(() => {
    if (!thread) return;
    const gen = sessionGenRef?.current;
    const interval = window.setInterval(() => void load(thread.id, gen).catch((e) => { if (gen === sessionGenRef?.current) fail(e); }), 2500);
    return () => window.clearInterval(interval);
  }, [thread?.id]);
  // Async completions must settle the parked draft themselves:
  // if the dialog closed while a send/upload was in flight, the
  // setState calls land on the unmounted dialog and the sync
  // effect never runs — a sent draft would resurrect on reopen
  // (round 1127). The match guards keep a newer draft typed
  // after reopening from being wiped by the older completion.
  function clearParkedAttachment(attachmentId: string | null) {
    const parked = dmDrafts.get(draftKey);
    if (!parked || (parked.attachment?.id ?? null) !== attachmentId) return;
    if (parked.text) dmDrafts.set(draftKey, { text: parked.text, attachment: null });
    else dmDrafts.delete(draftKey);
  }
  function clearParkedDraft(content: string, attachmentId: string | null) {
    const parked = dmDrafts.get(draftKey);
    if (parked && parked.text.trim() === content && (parked.attachment?.id ?? null) === attachmentId) dmDrafts.delete(draftKey);
  }
  async function uploadAttachment(file: File) {
    if (!thread) return;
    const genAtUpload = sessionGenRef?.current;
    const seq = ++uploadSeqRef.current;
    setUploadingAttachment(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("thread_id", thread.id);
      const response = await fetch(`${API}/attachments`, { method: "POST", credentials: "include", headers: { ...(token && token !== "cookie" ? { Authorization: `Bearer ${token}` } : {}) }, body: form });
      if (!response.ok) throw new Error((await response.json()).detail || "Upload failed");
      const uploaded = await response.json();
      // Session-generation guard as in the room upload: a
      // file landing after sign-out must not park its chip
      // (round 1133).
      if (sessionGenRef && genAtUpload !== sessionGenRef.current) return uploaded;
      if (uploadSeqRef.current !== seq) return uploaded;
      // Park the chip directly, not only via setAttachment: if
      // the dialog closed while the upload was in flight, this
      // component is unmounted and the sync effect never runs,
      // so the landed file would silently vanish instead of
      // waiting in the parked draft (round 1127). The parked
      // text is the latest the effect synced, open or closed.
      dmDrafts.set(draftKey, { text: dmDrafts.get(draftKey)?.text ?? "", attachment: uploaded });
      setAttachment(uploaded); return uploaded;
    } finally { if (uploadSeqRef.current === seq) setUploadingAttachment(false); }
  }
  async function sendVoiceDM(file: File) {
    if (!thread) return;
    // Session-generation guard as in the room voice path: a
    // take still uploading at sign-out must not post
    // afterwards authed as the next account (round 1133).
    const gen = sessionGenRef?.current;
    const content = "🎙️ Voice message";
    const clientRequestId = crypto.randomUUID();
    const tid = thread.id;
    let attachmentId: string | null = null;
    try {
      const attachment = await uploadAttachment(file);
      if (sessionGenRef && gen !== sessionGenRef.current) return;
      attachmentId = attachment?.id || null;
      const message = await call(`/direct-threads/${tid}/messages`, token, { method: "POST", body: JSON.stringify({ content, client_request_id: clientRequestId, attachment_id: attachmentId }) });
      setMessages((old) => [...old, message]);
      clearParkedAttachment(attachmentId);
      setAttachment(null);
    } catch (e) {
      if (sessionGenRef && gen !== sessionGenRef.current) return;
      // Queue when the message never reached the server, like the room
      // voice path (round 9 round 8): the take rides as a base64 data
      // URL and flushOffline re-uploads it into the thread.
      if (!navigator.onLine || e instanceof TypeError) {
        const queued = await queueVoiceOfflineDM(file, content, clientRequestId, attachmentId, tid);
        if (queued) { clearParkedAttachment(attachmentId); setAttachment(null); fail(new Error(language === "zh" ? OFFLINE_SAVED_ZH : OFFLINE_SAVED_EN)); }
        else fail(e);
      } else fail(e);
    }
  }
  async function queueVoiceOfflineDM(file: File, content: string, clientRequestId: string, attachmentId: string | null, tid: string): Promise<boolean> {
    try {
      let voice: Obj | null = null;
      if (!attachmentId) {
        const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error("Could not read recording")); reader.readAsDataURL(file); });
        if (dataUrl.length > 1500000) return false;
        voice = { dataUrl, name: file.name, type: file.type };
      }
      let pending: Obj[] = [];
      try { const parsed = JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"); pending = Array.isArray(parsed) ? parsed.slice(-99) : []; } catch { pending = []; }
      pending.push({ owner_id: me?.id, created_at: Date.now(), thread_id: tid, payload: { content, client_request_id: clientRequestId, attachment_id: attachmentId }, ...(voice ? { voice } : {}) });
      localStorage.setItem("cr_offline_messages", JSON.stringify(pending));
      return true;
    } catch { return false; }
  }
  async function startVoice() {
    if (!thread) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return fail(new Error(language === "zh" ? "此浏览器不支持录音。" : "This browser does not support recording."));
    const gen = sessionGenRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (gen !== sessionGenRef.current || !dmMountedRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      const media = new MediaRecorder(stream); voiceChunks.current = []; recorder.current = media;
      media.ondataavailable = (event) => { if (event.data.size) voiceChunks.current.push(event.data); };
      media.onstop = () => { stream.getTracks().forEach((track) => track.stop()); if (discardVoiceRef.current) { discardVoiceRef.current = false; return; } const file = new File([new Blob(voiceChunks.current, { type: media.mimeType || "audio/webm" })], `voice-${Date.now()}.webm`, { type: media.mimeType || "audio/webm" }); void sendVoiceDM(file); };
      media.start(); setRecording(true);
    } catch (e) { if (gen === sessionGenRef.current) fail(e); }
  }
  function stopVoice() { recorder.current?.stop(); recorder.current = null; setRecording(false); }
  // Stopping a recording sends it; cancelling drops it instead. The
  // flag is read by onstop, which fires from recorder.stop().
  function cancelVoice() { discardVoiceRef.current = true; stopVoice(); }
  async function openAttachment(id: string) {
    const response = await fetch(`${API}/attachments/${id}`, { credentials: "include", headers: { ...(token && token !== "cookie" ? { Authorization: `Bearer ${token}` } : {}) } });
    if (!response.ok) throw new Error("Unable to play attachment");
    return URL.createObjectURL(await response.blob());
  }
  async function downloadAttachment(id: string) {
    // Same unhandled-rejection gap as the room composer (round 9
    // round 4): a dropped connection rejected with no banner.
    // Same blob-URL naming trap as the room composer: the download
    // is a plain anchor GET so the server's RFC 5987
    // Content-Disposition names the file (a non-ASCII `download`
    // attribute on a blob URL is dropped by Chromium and the file
    // is saved as "download").
    if (downloadSubmittingRef.current.has(id)) return;
    downloadSubmittingRef.current.add(id);
    const gen = sessionGenRef?.current;
    try {
      const check = await fetch(`${API}/attachments/${id}`, { method: "HEAD", credentials: "include", headers: { ...(token && token !== "cookie" ? { Authorization: `Bearer ${token}` } : {}) } });
      if (gen !== sessionGenRef?.current) return;
      if (!check.ok) return fail(new Error("Unable to download attachment"));
      const link = document.createElement("a");
      link.href = `${API}/attachments/${id}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (e) { if (gen === sessionGenRef?.current) fail(e); }
    finally { downloadSubmittingRef.current.delete(id); }
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    if (uploadingAttachment) return;
    if (!thread || !text.trim()) return;
    setBusy(true);
    const gen = sessionGenRef?.current;
    const content = text.trim();
    const postBody = { content, client_request_id: crypto.randomUUID(), attachment_id: attachment?.id || null };
    try {
      let message;
      try {
        message = await call(`/direct-threads/${thread.id}/messages`, token, { method: "POST", body: JSON.stringify(postBody) });
      } catch (err) {
        // A 5xx may mean the message never landed. Retrying once with the
        // same client_request_id is safe: the server dedupes on
        // (thread, sender, client_request_id), so a first attempt that did
        // land returns the same message instead of duplicating it.
        // (Room sends already retry this way since round 6; DMs did not.)
        if ((err as any)?.status >= 500 && (!sessionGenRef || gen === sessionGenRef.current)) message = await call(`/direct-threads/${thread.id}/messages`, token, { method: "POST", body: JSON.stringify(postBody) });
        else throw err;
      }
      setMessages((old) => [...old, message]); clearParkedDraft(content, attachment?.id ?? null); setText(""); setAttachment(null);
    } catch (e) {
      if (sessionGenRef && gen !== sessionGenRef.current) return;
      // Queue when the message never reached the server (browser offline,
      // or the request failed before any response): flushOffline picks
      // these up by thread_id, like room messages by gid. An HTTP error
      // is different — the server answered, so re-sending could duplicate.
      if (!navigator.onLine || e instanceof TypeError) {
        let pending: Obj[] = [];
        try { const parsed = JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"); pending = Array.isArray(parsed) ? parsed.slice(-99) : []; } catch { pending = []; }
        pending.push({ owner_id: me?.id, created_at: Date.now(), thread_id: thread.id, payload: postBody });
        localStorage.setItem("cr_offline_messages", JSON.stringify(pending));
        clearParkedDraft(content, attachment?.id ?? null);
        setText(""); setAttachment(null);
        fail(new Error(language === "zh" ? OFFLINE_SAVED_ZH : OFFLINE_SAVED_EN));
      } else fail(e);
    } finally { setBusy(false); }
  }
  return (
    <div role="dialog" aria-label={language === "zh" ? `与 ${target.display_name} 私聊` : `Private chat with ${target.display_name}`} aria-hidden={lightboxOpen || undefined} className={`fixed inset-0 z-50 grid grid-cols-1 place-items-center bg-black/60 p-4${lightboxOpen ? " invisible pointer-events-none" : ""}`} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      {/* While the image lightbox is open the DM steps back
          (round 1295): hidden but still mounted, so closing the
          lightbox returns to the same thread and draft instead
          of stacking two visible dialogs. */}
      <div className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-2xl border border-[#30394b] bg-[#121722] p-5 shadow-2xl">
        <div className="mb-3 flex justify-between gap-2"><h2 className="m-0 min-w-0 truncate text-base font-bold">{target.display_name}</h2><button onClick={close} aria-label="×" className="link-action icon-close"><Icon name="x" size={16} /></button></div>
        <div className="scroll min-h-48 flex-1 overflow-y-auto rounded-xl bg-[#0b0e14] p-3">
          {messages.map((m) => <div key={m.id} className={`mb-2 max-w-[85%] rounded-xl p-2 text-sm ${m.sender_id === me?.id ? "ml-auto bg-[#29243f]" : "bg-[#191f2c]"}`}><div className="break-words">{m.content}</div>{m.created_at && <div className="mt-1 text-[11px] text-[#8d99ad]">{formatMoment(parseServerTime(m.created_at), language, "time")}</div>}{m.attachment ? (m.attachment.content_type?.startsWith("image/") ? <div className="mt-2"><button onClick={async () => { if (imageUrls[m.id]) { const hidden = imageUrls[m.id]; if (imagePreviewDrafts.get(String(m.id)) === hidden) imagePreviewDrafts.delete(String(m.id)); URL.revokeObjectURL(hidden); setImageUrls((old) => { const n = { ...old }; delete n[m.id]; return n; }); return; } if (previewSubmittingRef.current.has(m.id)) return; previewSubmittingRef.current.add(m.id); const gen = sessionGenRef?.current; try { /* A fetch landing after sign-out is dropped by the generation guard below, so revoke its blob instead of leaking it for the page session. */ const url = await openAttachment(m.attachment.id); if (gen === sessionGenRef?.current) { if (url) imagePreviewDrafts.set(String(m.id), url); setImageUrls((old) => ({ ...old, [m.id]: url })); } else if (url) URL.revokeObjectURL(url); } catch (e) { if (gen === sessionGenRef?.current) fail(e); } finally { previewSubmittingRef.current.delete(m.id); } }} className="rounded-lg border border-[#30394b] bg-[#171d29] px-3 py-2 text-left text-xs text-[#b9b2ff]"><Icon name="image" size={14} style={{ verticalAlign: "-2px" }} /> {imageUrls[m.id] ? (language === "zh" ? "隐藏图片" : "Hide image") : (language === "zh" ? "预览图片" : "Preview image")}</button>{imageUrls[m.id] && <img src={imageUrls[m.id]} alt={m.attachment.name} onClick={() => onZoom(imageUrls[m.id])} title={language === "zh" ? "点击放大" : "Click to enlarge"} className="message-image-preview mt-2 cursor-zoom-in rounded-xl" />}</div> : m.attachment.content_type?.startsWith("audio/") ? (<div className="mt-2">{audioUrls[m.id] ? (<><audio ref={(el) => { audioRefs.current[m.id] = el; }} controls src={audioUrls[m.id]} className="max-w-full" /><select value={audioSpeeds[m.id] || "1"} aria-label={language === "zh" ? "播放速度" : "Playback speed"} onChange={(e) => { setAudioSpeeds((old) => ({ ...old, [m.id]: e.target.value })); voicePlayerDrafts.set(String(m.id), { url: audioUrls[m.id], speed: e.target.value }); const el = audioRefs.current[m.id]; if (el) el.playbackRate = Number(e.target.value); }} className="compact-select mt-1 border border-[#30394b] bg-[#0b0e14] text-xs"><option value="1">1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select></>) : (<button onClick={async () => { if (voiceSubmittingRef.current.has(m.id)) return; voiceSubmittingRef.current.add(m.id); const gen = sessionGenRef?.current; try { /* A fetch landing after sign-out is dropped by the generation guard below, so revoke its blob instead of leaking it for the page session. */ const url = await openAttachment(m.attachment.id); if (gen === sessionGenRef?.current) { if (url) voicePlayerDrafts.set(String(m.id), { url, speed: audioSpeeds[m.id] || voicePlayerDrafts.get(String(m.id))?.speed || "1" }); setAudioUrls((old) => ({ ...old, [m.id]: url })); } else if (url) URL.revokeObjectURL(url); } catch (e) { if (gen === sessionGenRef?.current) fail(e); } finally { voiceSubmittingRef.current.delete(m.id); } }} className="rounded-lg border border-[#30394b] bg-[#171d29] px-3 py-2 text-left text-xs text-[#b9b2ff]"><Icon name="play" size={14} style={{ verticalAlign: "-2px" }} /> {language === "zh" ? "播放语音" : "Play voice note"}</button>)}</div>) : <button onClick={() => void downloadAttachment(m.attachment.id)} className="mt-2 rounded-lg border border-[#30394b] bg-[#171d29] px-3 py-2 text-left text-xs text-[#b9b2ff]"><Icon name="paperclip" size={14} style={{ verticalAlign: "-2px" }} /> {m.attachment.name} · {Math.max(1, Math.round(m.attachment.size / 1024))} KB</button>) : null}</div>)}
          {!messages.length && <p className="text-sm text-[#8d99ad]">{language === "zh" ? "开始一段私聊。" : "Start a private conversation."}</p>}
        </div>
        {attachment && <div className="mt-2 flex items-center gap-2 text-xs"><span><Icon name="paperclip" size={12} style={{ verticalAlign: "-2px" }} /> {attachment.name}</span><button type="button" onClick={() => setAttachment(null)} aria-label="×"><Icon name="x" size={14} /></button></div>}
        <form onSubmit={send} className="mt-3 flex gap-2">
          <input ref={filePicker} type="file" className="hidden" disabled={!thread} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { const gen = sessionGenRef?.current; uploadAttachment(f).catch((err) => { if (gen === sessionGenRef?.current) fail(err); }); } }} />
          <button type="button" disabled={!thread} onClick={() => filePicker.current?.click()} aria-label={language === "zh" ? "添加附件" : "Add attachment"}><Icon name="paperclip" size={20} /></button>
          {recording ? (<><button type="button" onClick={() => stopVoice()} className="recording-active" title={language === "zh" ? "录音" : "Record voice"}><Icon name="square" size={18} filled /></button><button type="button" onClick={() => cancelVoice()} title={language === "zh" ? "取消录音" : "Discard recording"} aria-label={language === "zh" ? "取消录音" : "Discard recording"}><Icon name="x" size={20} /></button></>) : (<button type="button" disabled={!thread} onClick={() => void startVoice()} title={language === "zh" ? "录音" : "Record voice"}><Icon name="mic" size={20} /></button>)}
          <input value={text} onChange={(e) => setText(e.target.value)} className="field" placeholder={language === "zh" ? "写一条私聊消息" : "Write a private message"} required />
          {uploadingAttachment && <span className="self-center text-xs text-[#8d99ad]">{language === "zh" ? "正在上传…" : "Uploading…"}</span>}
          <button disabled={busy || uploadingAttachment} title={uploadingAttachment ? (language === "zh" ? "正在上传附件…" : "Uploading attachment…") : undefined} aria-label={language === "zh" ? "发送" : "Send"} className="small-primary mt-0"><Icon name="send" size={18} /></button>
        </form>
      </div>
    </div>
  );
}

// Helper name/role drafts park per (me, room) outside the
// dialog: closing it unmounts the uncontrolled inputs and
// the typed draft used to be silently lost. Keyed by me.id
// too so a draft never surfaces for a different account
// signing in on this browser. The api_key is never parked.
const agentDialogDrafts = new Map<string, { name: string; role: string; advanced: boolean; provider: string; model: string; models: Record<string, string>; memory: boolean }>();
// A pending ChatGPT connect command parks per account
// (the connection is account-level, not room-level)
// outside the dialog: closing it used to drop the
// import_code command and stop the status poll, so
// reopening forced a fresh code. Keyed by me.id so it
// never surfaces for a different account; an expired
// code is discarded on restore. Reload still clears
// it. The api_key is never parked.
const chatgptConnectDrafts = new Map<string, Obj>();
function AgentDialog({ token, gid, me, close, done, fail, sessionGenRef }: any) {
  const stale = (gen: number) => gen !== sessionGenRef.current;
  const { language } = useI18n();
  const draftKey = `${me?.id ?? ""}:${gid}`;
  const [nameDraft, setNameDraft] = useState(() => agentDialogDrafts.get(draftKey)?.name ?? "");
  const [roleDraft, setRoleDraft] = useState(() => agentDialogDrafts.get(draftKey)?.role ?? "");
  const [provider, setProvider] = useState(() => agentDialogDrafts.get(draftKey)?.provider ?? "ollama");
  const [advanced, setAdvanced] = useState(() => agentDialogDrafts.get(draftKey)?.advanced ?? false);
  const [chatgpt, setChatgpt] = useState<Obj | null>(null);
  const [chatgptModels, setChatgptModels] = useState<Obj[]>([]);
  const connectKey = String(me?.id ?? "");
  const [connectInfo, setConnectInfo] = useState<Obj | null>(() => {
    const parked = chatgptConnectDrafts.get(connectKey);
    if (!parked) return null;
    if (parked.expires_at && new Date(parked.expires_at).getTime() <= Date.now()) { chatgptConnectDrafts.delete(connectKey); return null; }
    return parked;
  });
  const [connecting, setConnecting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [connectionNotice, setConnectionNotice] = useState("");
  const defaults: Record<string, string> = {
    ollama: "qwen3:1.7b",
    openai: "gpt-5-mini",
    chatgpt_subscription: "",
    gemini: "gemini-3.5-flash-lite",
    anthropic: "claude-sonnet-4-5",
    openai_compatible: "default",
  };
  const needsKey = ["openai", "gemini", "anthropic", "openai_compatible"].includes(provider);
  const [model, setModel] = useState(() => agentDialogDrafts.get(draftKey)?.model ?? defaults.ollama);
  const [memory, setMemory] = useState(() => agentDialogDrafts.get(draftKey)?.memory ?? true);
  // Each provider parks its last model name:
  // switching away and back must restore a custom
  // name instead of the provider default.
  const modelByProviderRef = useRef<Record<string, string>>(agentDialogDrafts.get(draftKey)?.models ?? {});
  // Park the whole dialog draft (advanced provider/model
  // and the memory toggle included, api_key never) so
  // closing and reopening does not reset it to defaults.
  useEffect(() => {
    const models = { ...modelByProviderRef.current, [provider]: model };
    const customModel = Object.entries(models).some(([p, m]) => m !== (defaults[p] ?? ""));
    if (nameDraft || roleDraft || advanced || provider !== "ollama" || customModel || !memory) agentDialogDrafts.set(draftKey, { name: nameDraft, role: roleDraft, advanced, provider, model, models, memory });
    else agentDialogDrafts.delete(draftKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, nameDraft, roleDraft, advanced, provider, model, memory]);
  // One in-flight status fetch at a time: switching
  // the provider away and back must not stack a
  // second overlapping GET (round 1212).
  const chatgptLoadInFlightRef = useRef(false);
  const loadChatGPT = async () => {
    if (chatgptLoadInFlightRef.current) return;
    chatgptLoadInFlightRef.current = true;
    const gen = sessionGenRef.current;
    try {
      const status = await call("/model-connections/chatgpt", token);
      if (stale(gen)) return;
      setChatgpt(status);
      if (status.connected && status.scope_authorized) {
        chatgptConnectDrafts.delete(connectKey);
        setConnectInfo(null);
        const discovered = await call("/model-connections/chatgpt/models", token);
        if (stale(gen)) return;
        setChatgptModels(discovered.models || []);
        setModel((current) => current || discovered.models?.[0]?.id || "");
      } else setChatgptModels([]);
    } catch (e) { if (!stale(gen)) fail(e); }
    finally { chatgptLoadInFlightRef.current = false; }
  };
  // `loadChatGPT` intentionally reads the current dialog token/failure handler.
  // Re-running on every render would repeat model discovery indefinitely.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (advanced && provider === "chatgpt_subscription") void loadChatGPT(); }, [advanced, provider]);
  useEffect(() => {
    if (!connectInfo || provider !== "chatgpt_subscription" || chatgpt?.connected) return;
    let cancelled = false;
    // One in-flight poll at a time: a status GET
    // slower than the 2s interval must not stack
    // overlapping fetches (round 1215).
    let pollInFlight = false;
    const poll = async () => {
      if (pollInFlight) return;
      pollInFlight = true;
      try {
        const status = await call("/model-connections/chatgpt", token);
        if (cancelled) return;
        if (status.connected && status.scope_authorized) {
          const discovered = await call("/model-connections/chatgpt/models", token);
          if (cancelled) return;
          const models = discovered.models || [];
          setChatgpt(status);
          setChatgptModels(models);
          setModel((current) => current || models[0]?.id || "");
          chatgptConnectDrafts.delete(connectKey);
          setConnectInfo(null);
          setConnectionNotice(language === "zh" ? "ChatGPT 已连接，可以继续创建助手。" : "ChatGPT connected. You can continue creating your helper.");
        } else setChatgpt(status);
      } catch {
        // A transient poll failure should not discard the form or interrupt OAuth.
      } finally { pollInFlight = false; }
    };
    void poll();
    const interval = window.setInterval(() => void poll(), 2000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [chatgpt?.connected, connectInfo, connectKey, language, provider, token]);
  const beginChatGPTConnect = async () => {
    const gen = sessionGenRef.current;
    setConnecting(true);
    try { const info = await call("/model-connections/chatgpt/connect", token, { method: "POST", body: "{}" }); if (!stale(gen)) { chatgptConnectDrafts.set(connectKey, info); setConnectInfo(info); } }
    catch (e) { if (!stale(gen)) fail(e); }
    finally { if (!stale(gen)) setConnecting(false); }
  };
  const disconnectChatGPT = async () => {
    const gen = sessionGenRef.current;
    try {
      const result=await call("/model-connections/chatgpt",token,{method:"DELETE"});
      if (stale(gen)) return;
      chatgptConnectDrafts.delete(connectKey);
      setConnectInfo(null); await loadChatGPT();
      if (!stale(gen) && result && !result.revocation_confirmed) fail(new Error(language === "zh" ? "本地凭证已删除，但远程撤销未确认；请在 ChatGPT 设置中断开应用。" : "Local credentials were deleted, but remote revocation was not confirmed. Disconnect the app in ChatGPT Settings."));
    } catch (e) { if (!stale(gen)) fail(e); }
  };
  return (
    <Modal title={language === "zh" ? "添加 AI 助手" : "Add a helpful AI"} close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const gen = sessionGenRef.current;
          setSubmitting(true);
          try {
            const selectedProvider = String(f.get("provider"));
            const submittedName = String(f.get("name") || "");
            const submittedRole = String(f.get("role") || "");
            await call(`/groups/${gid}/agents/new`, token, {
              method: "POST",
              body: JSON.stringify({
                name: f.get("name"),
                provider: selectedProvider,
                model: f.get("model"),
                role_description: f.get("role") || "Collaborator",
                api_key: f.get("api_key") || null,
                can_read_group_memory: f.get("memory") === "on",
              }),
            });
            // The helper was created, so its draft is
            // consumed: clear the parked copy directly
            // (the sync effect never runs if the dialog
            // closed while the request was in flight),
            // guarded so a newer draft typed meanwhile
            // survives.
            const submittedModel = String(f.get("model") || "");
            const submittedMemory = f.get("memory") === "on";
            const parkedDraft = agentDialogDrafts.get(draftKey);
            const consumed = !!parkedDraft && parkedDraft.name === submittedName && parkedDraft.role === submittedRole && parkedDraft.memory === submittedMemory && (!parkedDraft.advanced || (parkedDraft.provider === selectedProvider && parkedDraft.model === submittedModel));
            if (consumed) agentDialogDrafts.delete(draftKey);
            setNameDraft((current: string) => (current === submittedName ? "" : current));
            setRoleDraft((current: string) => (current === submittedRole ? "" : current));
            if (consumed) {
              setAdvanced(false);
              setProvider((current: string) => (current === selectedProvider ? "ollama" : current));
              setModel((current: string) => (current === submittedModel ? defaults.ollama : current));
              setMemory((current: boolean) => (current === submittedMemory ? true : current));
              modelByProviderRef.current = {};
            }
            if (stale(gen)) return;
            close();
            void Promise.resolve(done()).catch((err: any) => { if (!stale(gen)) fail(err); });
          } catch (e) {
            if (!stale(gen)) { fail(e); setSubmitting(false); }
          }
        }}
      >
        <input
          name="name"
          value={nameDraft}
          onChange={(e) => setNameDraft(e.target.value)}
          placeholder={language === "zh" ? "名称，例如：计划助手" : "Name, e.g. Planner"}
          pattern="[A-Za-z0-9_-]+"
          title={language === "zh" ? "请使用字母、数字、连字符或下划线，方便 @ 邀请助手。" : "Use letters, numbers, hyphens, or underscores so @mentions work."}
          className="field"
          required
        />
        <p className="mt-1 text-xs text-[#8d99ad]">
          {language === "zh" ? "请使用不带空格的短名称，方便大家用 @ 邀请助手。" : "Use a short name without spaces so people can mention this helper with @."}
        </p>
        <label className="mt-2 block text-xs text-[var(--muted)]">{language === "zh" ? "助手职责（可选）" : "Helper role (optional)"}</label>
        <input
          name="role"
          value={roleDraft}
          onChange={(e) => setRoleDraft(e.target.value)}
          placeholder={language === "zh" ? "这个助手可以帮大家做什么？" : "What should this helper help with?"}
          aria-label={language === "zh" ? "助手职责（可选）" : "Helper role (optional)"}
          className="field mt-1"
        />
        <button type="button" onClick={() => setAdvanced((value) => !value)} className="link-action link-action-block mt-2 text-left text-sm text-[var(--accent-text)]">
          <Icon name={advanced ? "chevron-down" : "chevron-right"} size={16} style={{ verticalAlign: "-2px" }} /> {language === "zh" ? "高级设置" : "Advanced settings"}
        </button>
        {!advanced && <input type="hidden" name="provider" value="ollama" />}
        {advanced && <>
        <label className="mt-2 block text-xs text-[var(--muted)]">{language === "zh" ? "AI 来源" : "AI source"}</label>
        <select name="provider" value={provider} onChange={(e) => { const next=e.target.value; modelByProviderRef.current[provider]=model; setProvider(next); setModel(modelByProviderRef.current[next] ?? defaults[next]); setConnectionNotice(""); }} className="field mt-1">
          <option value="ollama">Ollama (private, on this server)</option>
          <option value="chatgpt_subscription">ChatGPT Subscription (OAuth, no API key)</option>
          <option value="openai">OpenAI API</option>
          <option value="gemini">Google Gemini API</option>
          <option value="anthropic">Anthropic Claude API</option>
          <option value="openai_compatible">OpenAI-compatible server</option>
        </select>
        <p className="mt-2 text-xs text-[#8d99ad]">
          {provider === "ollama"
            ? (language === "zh" ? "本地模型会把房间内容保留在这台服务器上。" : "The local model keeps room context on this server.")
            : provider === "chatgpt_subscription"
              ? (language === "zh" ? "使用你自己的 ChatGPT 订阅额度，不需要 API 密钥，也绝不会自动改用付费 API。" : "Uses your own ChatGPT plan allowance. No API key is needed, and Hearthroom never falls back to paid API billing.")
            : (language === "zh" ? "被邀请时，近期房间内容和授权记忆可能会发送给所选服务商。" : "When invited, recent room context and authorized memory may be sent to the selected provider.")}
        </p>
        {provider === "chatgpt_subscription" && <div className="mt-3 rounded-xl border border-[var(--line)] bg-[var(--surface-soft)] p-3 text-sm">
          {!chatgpt?.enabled && <p>{language === "zh" ? "此部署尚未启用 ChatGPT Subscription。" : "ChatGPT Subscription is not enabled on this deployment."}</p>}
          {chatgpt?.enabled && (!chatgpt.connected || !chatgpt.scope_authorized) && <>
            <button type="button" disabled={connecting} onClick={() => void beginChatGPTConnect()} className="small-primary mt-0">
              {connecting ? (language === "zh" ? "正在准备…" : "Preparing…") : (language === "zh" ? "继续使用 ChatGPT" : "Continue with ChatGPT")}
            </button>
            <p className="mt-2 text-xs text-[var(--muted)]">{language === "zh" ? "出于官方安全限制，授权必须在你的电脑上通过 127.0.0.1 回调完成。" : "The official flow requires authorization to finish on your computer through a 127.0.0.1 callback."}</p>
          </>}
          {chatgpt?.connected && <div className="mt-2 flex items-center justify-between gap-2"><span>{chatgpt.scope_authorized ? "✓" : "!"} {chatgpt.scope_authorized ? (language === "zh" ? "已连接" : "Connected") : (language === "zh" ? "已登录，但未授权订阅额度" : "Signed in, but plan usage is not authorized")}{chatgpt.account ? ` · ${chatgpt.account}` : ""}</span><span className="flex gap-3"><button type="button" className="link-action text-[var(--accent-text)]" onClick={() => void loadChatGPT()}>{language === "zh" ? "刷新" : "Refresh"}</button><button type="button" className="link-action text-[var(--danger)]" onClick={() => void disconnectChatGPT()}>{language === "zh" ? "断开" : "Disconnect"}</button></span></div>}
          {connectionNotice && <p role="status" aria-live="polite" className="mt-3 text-sm text-[var(--accent-text)]">✓ {connectionNotice}</p>}
          {connectInfo && <div className="mt-3" aria-live="polite">
            <p className="font-medium">{language === "zh" ? "在 Hearthroom 仓库目录运行：" : "Run this from the Hearthroom repository:"}</p>
            <code className="mt-2 block overflow-x-auto rounded-lg bg-black/10 p-2 text-xs">{`uv run python scripts/connect-chatgpt.py --server "${API}" --code "${connectInfo.import_code}"`}</code>
            <p className="mt-2 text-xs text-[var(--muted)]">{language === "zh" ? "代码 10 分钟后失效且只能使用一次。此页面会自动检测授权结果，请保持打开。" : "The code expires in 10 minutes and works once. Keep this page open; connection status updates automatically."}</p>
            <span className="mt-2 inline-flex items-center gap-2 text-xs text-[var(--muted)]"><span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" />{language === "zh" ? "正在等待 ChatGPT 授权…" : "Waiting for ChatGPT authorization…"}</span>
          </div>}
        </div>}
        {provider === "chatgpt_subscription" ? <select name="model" value={model} onChange={(e) => setModel(e.target.value)} className="field mt-2" required disabled={!chatgpt?.connected || !chatgptModels.length}>
          <option value="">{chatgptModels.length ? (language === "zh" ? "选择 ChatGPT 模型" : "Choose a ChatGPT model") : (language === "zh" ? "连接并刷新后加载模型" : "Connect and refresh to load models")}</option>
          {chatgptModels.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}
        </select> : provider === "gemini" ? <select name="model" value={model} onChange={(e) => setModel(e.target.value)} className="field mt-2" required>
          <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
          <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
          <option value="gemini-3.8-flash">gemini-3.8-flash</option>
        </select> : <input
          name="model"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder={language === "zh" ? "模型名称" : "Model name"}
          className="field mt-2"
          required
        />}
        <input
          name="api_key"
          type="password"
          placeholder={needsKey ? (language === "zh" ? "服务商 API 密钥（必填）" : "Provider API key (required)") : (language === "zh" ? "不需要 API 密钥" : "No API key required")}
          disabled={!needsKey}
          required={needsKey}
          className="field mt-2"
        />
        </>}
        {!advanced && <input type="hidden" name="model" value={provider === "ollama" ? model : defaults.ollama} />}
        <label className="mt-3 flex gap-2 text-sm">
          <input name="memory" type="checkbox" checked={memory} onChange={(e) => setMemory(e.target.checked)} /> {language === "zh" ? "允许使用房间共享记忆" : "Let this helper use the room's shared memories"}
        </label>
        <p className="text-xs text-amber-300">
          {provider === "ollama"
            ? (language === "zh" ? "不会把房间内容发送给付费云服务。使用 Ollama 时，需要它运行在 Hearthroom 所在的服务器上。" : "This option does not send room data to a paid cloud provider. Ollama must be running on the Hearthroom host.")
            : provider === "chatgpt_subscription"
              ? (language === "zh" ? "近期房间内容和授权记忆会发送给 OpenAI。订阅额度限制由 ChatGPT 决定。" : "Recent room context and authorized memories are sent to OpenAI. ChatGPT controls plan usage limits.")
            : (language === "zh" ? "使用时，近期房间消息和授权记忆可能会发送给外部服务商，并产生服务商费用。" : "When invoked, recent room messages and authorized memory may be sent to the selected external provider and billed by that provider.")}
        </p>
        <button disabled={submitting || (provider === "chatgpt_subscription" && (!chatgpt?.connected || !model))} className="small-primary">{submitting ? (language === "zh" ? "正在创建…" : "Creating…") : (language === "zh" ? "创建并添加" : "Create and add")}</button>
      </form>
    </Modal>
  );
}
function Modal({ title, close, children }: any) {
  return (
    <div
      className="fixed inset-0 z-50 grid grid-cols-1 place-items-center bg-black/60 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div className="max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-[#30394b] bg-[#121722] p-5 shadow-2xl">
        <div className="mb-4 flex justify-between">
          <h2 className="m-0 text-base font-bold">{title}</h2>
          <button onClick={close} aria-label="×" className="link-action icon-close"><Icon name="x" size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
function Empty({ icon, title, text }: any) {
  return (
    <div className="empty-state grid h-full min-h-64 place-items-center p-8 text-center">
      <div>
        <div className="text-4xl">{icon}</div>
        <h2 className="mb-0 mt-3 text-base font-bold">{title}</h2>
        <p className="max-w-sm text-sm text-[#8d99ad]">{text}</p>
      </div>
    </div>
  );
}
function PanelTitle({ title, action, onClick }: any) {
  return (
    <div className="mb-2 mt-2 flex items-center justify-between">
      <h2 className="text-xs uppercase tracking-wider text-[#657189]">
        {title}
      </h2>
      {action && (
        <button onClick={onClick} className="link-action text-xs text-[#b9b2ff]">
          <Icon name="plus" size={12} style={{ verticalAlign: "-2px" }} /> {action}
        </button>
      )}
    </div>
  );
}
function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="my-2 rounded-xl border border-[#252c3a] bg-[#121722] p-3 text-sm">
      {children}
    </div>
  );
}
