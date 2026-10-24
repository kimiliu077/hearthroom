"use client";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
const API = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";
type Obj = Record<string, any>;
type Panel = "people" | "memory" | "decisions" | "actions" | "polls";
async function call(path: string, token: string, init: RequestInit = {}) {
  const r = await fetch(API + path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!r.ok) {
    let d: any = {};
    try {
      d = await r.json();
    } catch {}
    throw new Error(d.detail || `Request failed (${r.status})`);
  }
  return r.status === 204 ? null : r.json();
}

export default function Home() {
  const [token, setToken] = useState("");
  const [me, setMe] = useState<Obj | null>(null);
  const [groups, setGroups] = useState<Obj[]>([]);
  const [gid, setGid] = useState("");
  const [messages, setMessages] = useState<Obj[]>([]);
  const [ctx, setCtx] = useState<Obj>({
    members: [],
    agents: [],
    memories: [],
    decisions: [],
    actions: [],
    polls: [],
  });
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<Panel>("people");
  const [showContext, setShowContext] = useState(true);
  const [registering, setRegistering] = useState(true);
  const [search, setSearch] = useState("");
  const [reply, setReply] = useState<Obj | null>(null);
  const [editing, setEditing] = useState<Obj | null>(null);
  const [runs, setRuns] = useState<
    Record<string, { status: string; content: string; error?: string; startedAt?: number }>
  >({});
  const [dialog, setDialog] = useState<"invite" | "agent" | null>(null);
  const [directTarget, setDirectTarget] = useState<Obj | null>(null);
  const [attachment, setAttachment] = useState<Obj | null>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const messageScroll = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const t = localStorage.getItem("cr_token") || "",
      u = localStorage.getItem("cr_user");
    if (t) {
      setToken(t);
      setMe(u ? JSON.parse(u) : null);
    }
  }, []);
  const loadGroups = () =>
    token &&
    call("/groups", token)
      .then((x) => {
        setGroups(x);
        if (!gid && x.length) setGid(x[0].id);
      })
      .catch(fail);
  useEffect(() => {
    void loadGroups();
  }, [token]);
  useEffect(() => {
    if (!token) return;
    const interval = window.setInterval(() => void loadGroups(), 10_000);
    return () => window.clearInterval(interval);
  }, [token, gid]);
  useEffect(() => {
    if (!gid || !token) return;
    const markRead = () => {
      if (document.visibilityState !== "visible") return;
      void call(`/groups/${gid}/read`, token, { method: "POST" }).then(() =>
        setGroups((old) => old.map((group) => group.id === gid ? { ...group, unread_count: 0 } : group)),
      ).catch(fail);
    };
    markRead();
    document.addEventListener("visibilitychange", markRead);
    return () => document.removeEventListener("visibilitychange", markRead);
  }, [gid, token]);
  const refresh = async () => {
    if (!gid) return;
    try {
      const [m, c] = await Promise.all([
        call(
          `/groups/${gid}/messages${search ? `?q=${encodeURIComponent(search)}` : ""}`,
          token,
        ),
        call(`/groups/${gid}/context`, token),
      ]);
      setMessages(m);
      setRuns((current) => {
        const next = { ...current };
        for (const [agentId, run] of Object.entries(current)) {
          if (
            run.startedAt &&
            m.some(
              (message: Obj) =>
                message.sender_type === "agent" &&
                message.sender_id === agentId &&
                new Date(message.created_at).getTime() >= run.startedAt!,
            )
          )
            delete next[agentId];
        }
        return next;
      });
      setCtx(c);
    } catch (e) {
      fail(e);
    }
  };
  useEffect(() => {
    void refresh();
  }, [gid, token, search]);
  useEffect(() => {
    if (!gid) return;
    const interval = window.setInterval(() => void refresh(), 2_000);
    return () => window.clearInterval(interval);
  }, [gid, token, search]);
  useEffect(() => {
    const area = messageScroll.current;
    if (area) area.scrollTo({ top: area.scrollHeight, behavior: "smooth" });
  }, [messages, runs]);
  useEffect(() => {
    if (!gid) return;
    const ws = new WebSocket(
      `${API.replace("http", "ws")}/ws/groups/${gid}?token=${encodeURIComponent(token)}`,
    );
    ws.onopen = () => ws.send("ping");
    ws.onmessage = (e) => {
      const v = JSON.parse(e.data);
      if (v.type === "message")
        setMessages((old) =>
          old.some((x) => x.id === v.data.id) ? old : [...old, v.data],
        );
      if (v.type === "message" && document.visibilityState === "visible")
        void call(`/groups/${gid}/read`, token, { method: "POST" }).catch(fail);
      if (v.type === "message" && document.visibilityState === "hidden" && v.data.sender_id !== me?.id && "Notification" in window && Notification.permission === "granted")
        new Notification("New room message", { body: v.data.content.slice(0, 120), tag: `commonroom-${gid}` });
      if (v.type === "message.updated")
        setMessages((old) => old.map((x) => (x.id === v.data.id ? v.data : x)));
      if (v.type === "message.deleted")
        setMessages((old) => old.filter((x) => x.id !== v.id));
      if (v.type === "agent.started")
        setRuns((x) => ({
          ...x,
          [v.agent_id]: { status: "Generating", content: "" },
        }));
      if (v.type === "agent.chunk")
        setRuns((x) => ({
          ...x,
          [v.agent_id]: { status: "Generating", content: v.content },
        }));
      if (v.type === "agent.stopped")
        setRuns((x) => {
          if (x[v.agent_id]?.status !== "Generating") return x;
          const n = { ...x };
          delete n[v.agent_id];
          return n;
        });
      if (v.type === "agent.cancelled")
        setRuns((x) => ({
          ...x,
          [v.agent_id]: {
            status: "Cancelled",
            content: x[v.agent_id]?.content || "",
          },
        }));
      if (v.type === "agent.error")
        setRuns((x) => ({
          ...x,
          [v.agent_id]: { status: "Failed", content: "", error: v.error },
        }));
    };
    ws.onerror = () =>
      setError(
        "Realtime connection interrupted. Messages still work; reconnecting when the room reloads.",
      );
    return () => ws.close();
  }, [gid, token, me]);
  function fail(e: any) {
    setError(e instanceof Error ? e.message : String(e));
  }
  async function auth(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const v = await call(registering ? "/auth/register" : "/auth/login", "", {
        method: "POST",
        body: JSON.stringify({
          email: f.get("email"),
          password: f.get("password"),
          ...(registering ? { display_name: f.get("name") } : {}),
        }),
      });
      localStorage.setItem("cr_token", v.access_token);
      localStorage.setItem("cr_user", JSON.stringify(v.user));
      setToken(v.access_token);
      setMe(v.user);
    } catch (e) {
      fail(e);
    }
  }
  async function send(e?: FormEvent, override?: string) {
    e?.preventDefault();
    let content = (override ?? composer.current?.value ?? text).trim();
    if (!content || !gid) return;
    if (reply)
      content = `> Replying to ${nameOf(reply)}: ${reply.content.slice(0, 160)}\n\n${content}`;
    setBusy(true);
    try {
      if (editing) {
        await call(`/groups/${gid}/messages/${editing.id}`, token, {
          method: "PATCH",
          body: JSON.stringify({ content }),
        });
        setEditing(null);
      } else {
        const invoked = (ctx.agents || []).filter((agent: Obj) =>
          new RegExp(`@${agent.name}\\b`, "i").test(content),
        );
        const startedAt = Date.now();
        if (invoked.length)
          setRuns((current) => ({
            ...current,
            ...Object.fromEntries(
              invoked.map((agent: Obj) => [
                agent.id,
                {
                  status: "Generating",
                  content:
                    agent.provider === "ollama"
                      ? "Running locally on CPU — this can take 20–60 seconds."
                      : "Waiting for the provider…",
                  startedAt,
                },
              ]),
            ),
          }));
        const sent = await call(`/groups/${gid}/messages`, token, {
          method: "POST",
          body: JSON.stringify({
            content,
            client_request_id: crypto.randomUUID(),
            attachment_id: attachment?.id || null,
          }),
        });
        setMessages((old) =>
          old.some((message) => message.id === sent.id)
            ? old
            : [...old, sent],
        );
      }
      setText("");
      setReply(null);
      setAttachment(null);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function uploadAttachment(file: File) {
    const form = new FormData();
    form.append("file", file);
    form.append("group_id", gid);
    const response = await fetch(`${API}/attachments`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    if (!response.ok) throw new Error((await response.json()).detail || "Upload failed");
    setAttachment(await response.json());
  }
  async function requestNotifications() {
    if (!("Notification" in window)) return setError("This browser does not support notifications.");
    const permission = await Notification.requestPermission();
    if (permission !== "granted") setError("Notifications are blocked. Enable them in browser settings.");
  }
  async function downloadAttachment(id: string, name: string) {
    const response = await fetch(`${API}/attachments/${id}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) return fail(new Error("Unable to download attachment"));
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a"); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url);
  }
  async function createGroup(name?: string) {
    const value = name || prompt("Room name");
    if (!value) return;
    try {
      const g = await call("/groups", token, {
        method: "POST",
        body: JSON.stringify({ name: value }),
      });
      await loadGroups();
      setGid(g.id);
    } catch (e) {
      fail(e);
    }
  }
  async function bootstrap() {
    try {
      const g = await call("/demo/bootstrap", token, { method: "POST" });
      await loadGroups();
      setGid(g.id);
    } catch (e) {
      fail(e);
    }
  }
  function signOut() {
    localStorage.removeItem("cr_token");
    localStorage.removeItem("cr_user");
    setToken("");
    setMe(null);
    setGroups([]);
    setGid("");
    setMessages([]);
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
  function chooseMention(a: Obj) {
    setText((x) => x.replace(/@[\w-]*$/, `@${a.name} `));
  }
  if (!token)
    return (
      <Auth
        registering={registering}
        setRegistering={setRegistering}
        onSubmit={auth}
        error={error}
      />
    );
  return (
    <main
      className={`layout grid h-dvh max-h-dvh ${showContext ? "grid-cols-[250px_minmax(360px,1fr)_340px]" : "grid-cols-[250px_minmax(360px,1fr)]"} overflow-hidden`}
    >
      <aside className="relative border-r border-[#252c3a] bg-[#0e121b] p-3">
        <div className="brand mb-5 flex items-center gap-3 px-2 text-lg font-bold">
          <b className="grid h-9 w-9 place-items-center rounded-xl bg-[#8b7cf6]">
            C
          </b>
          <span>CommonRoom</span>
        </div>
        <button
          onClick={() => createGroup()}
          className="mb-3 w-full rounded-xl border border-[#30394b] p-2 text-sm hover:bg-[#191f2c]"
        >
          ＋ <span className="nav-label">New room</span>
        </button>
        <p className="nav-label px-2 text-xs uppercase tracking-wider text-[#657189]">
          Rooms
        </p>
        {groups.map((g) => (
          <button
            key={g.id}
            onClick={() => setGid(g.id)}
            className={`my-1 w-full rounded-xl p-3 text-left ${gid === g.id ? "bg-[#252b3b]" : "hover:bg-[#171d29]"}`}
          >
            # <span className="nav-label">{g.name}</span>
            {!!g.unread_count && (
              <span className="float-right rounded-full bg-[#8b7cf6] px-1.5 text-xs text-white">
                {g.unread_count > 99 ? "99+" : g.unread_count}
              </span>
            )}
          </button>
        ))}
        <div className="absolute inset-x-3 bottom-3 flex items-center justify-between rounded-xl border border-[#252c3a] p-2 text-sm text-[#8d99ad]">
          <span>
            ◎ <span className="nav-label">{me?.display_name}</span>
          </span>
          <button
            onClick={signOut}
            className="rounded-lg px-2 py-1 text-[#b9b2ff] hover:bg-[#252b3b]"
          >
            ↪ <span className="nav-label">Sign out</span>
          </button>
        </div>
      </aside>
      <section className="flex min-h-0 min-w-0 flex-col overflow-hidden">
        {!gid ? (
          <Welcome onDemo={bootstrap} onCreate={() => createGroup()} />
        ) : (
          <>
            <header className="flex h-16 items-center justify-between border-b border-[#252c3a] px-5">
              <div>
                <b>{groups.find((g) => g.id === gid)?.name}</b>
                <p className="m-0 text-xs text-[#8d99ad]">
                  {ctx.members?.length || 0} people · {ctx.agents?.length || 0}{" "}
                  helpers
                </p>
              </div>
              <div className="flex gap-2">
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search messages"
                  className="w-40 rounded-lg border border-[#30394b] bg-[#0b0e14] px-3 py-1 text-sm"
                />
                <button
                  onClick={() => setDialog("invite")}
                  className="rounded-lg border border-[#30394b] px-3 py-1 text-sm"
                >
                  Invite people
                </button>
                <button
                  onClick={() => setShowContext(!showContext)}
                  className="rounded-lg border border-[#30394b] px-3 py-1 text-sm"
                >
                  Room info
                </button>
                <button
                  onClick={() => void requestNotifications()}
                  className="rounded-lg border border-[#30394b] px-3 py-1 text-sm"
                >
                  Notify me
                </button>
              </div>
            </header>
            <div ref={messageScroll} className="scroll min-h-0 flex-1 overflow-y-auto p-5">
              {messages.length === 0 && (
                <Empty
                  icon="💬"
                  title={
                    search ? "No matching messages" : "Start the conversation"
                  }
                  text={
                    search
                      ? "Try a different search."
                      : "Share an idea, ask for help, or mention an AI helper with @."
                  }
                />
              )}{" "}
              {messages.map((m) => (
                <Message
                  key={m.id}
                  m={m}
                  mine={m.sender_id === me?.id}
                  name={nameOf(m)}
                  onReply={() => {
                    setReply(m);
                    setEditing(null);
                  }}
                  onEdit={() => {
                    setEditing(m);
                    setReply(null);
                    setText(m.content);
                  }}
                  onDelete={async () => {
                    if (confirm("Delete this message?")) {
                      await call(`/groups/${gid}/messages/${m.id}`, token, {
                        method: "DELETE",
                      }).catch(fail);
                    }
                  }}
                  onDownload={downloadAttachment}
                />
              ))}
              {Object.entries(runs).map(([aid, r]) => (
                <RunCard
                  key={aid}
                  name={
                    ctx.agents?.find((a: Obj) => a.id === aid)?.name || "Agent"
                  }
                  run={r}
                  onStop={() =>
                    call(`/groups/${gid}/generations/${aid}`, token, {
                      method: "DELETE",
                    }).catch(fail)
                  }
                  onRetry={() =>
                    send(
                      undefined,
                      `@${ctx.agents?.find((a: Obj) => a.id === aid)?.name} Please retry the last request.`,
                    )
                  }
                />
              ))}
            </div>
            {error && (
              <div className="mx-4 rounded-lg border border-red-900 bg-red-950/50 p-2 text-sm text-red-300">
                {error}
                <button onClick={() => setError("")} className="float-right">
                  ×
                </button>
              </div>
            )}
            {(reply || editing) && (
              <div className="mx-4 mt-2 flex items-center justify-between rounded-xl bg-[#191f2c] px-3 py-2 text-xs">
                <span>
                  {editing
                    ? "Editing message"
                    : `Replying to ${nameOf(reply!)}`}
                </span>
                <button
                  onClick={() => {
                    setReply(null);
                    setEditing(null);
                    setText("");
                  }}
                >
                  ×
                </button>
              </div>
            )}
            {attachment && (
              <div className="mx-4 mt-2 flex items-center justify-between rounded-xl border border-[#30394b] bg-[#191f2c] px-3 py-2 text-xs">
                <span>📎 {attachment.name}</span>
                <button onClick={() => setAttachment(null)} className="text-red-300">Remove</button>
              </div>
            )}
            <form
              onSubmit={send}
              className="relative m-4 flex rounded-2xl border border-[#30394b] bg-[#121722] p-2 shadow-xl"
            >
              {mention.length > 0 && (
                <div className="absolute bottom-full left-2 mb-2 w-64 rounded-xl border border-[#30394b] bg-[#171d29] p-1 shadow-2xl">
                  {mention.map((a: Obj) => (
                    <button
                      type="button"
                      key={a.id}
                      onClick={() => chooseMention(a)}
                      className="block w-full rounded-lg p-2 text-left hover:bg-[#252b3b]"
                    >
                      <b>✦ {a.name}</b>
                      <small className="block text-[#8d99ad]">
                        {a.role_description}
                      </small>
                    </button>
                  ))}
                </div>
              )}
              <textarea
                ref={composer}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send(undefined, e.currentTarget.value);
                  }
                }}
                placeholder="Share a thought · type @ to ask a helper"
                rows={2}
                className="flex-1 resize-none bg-transparent p-2 outline-none"
              />
              <input ref={filePicker} type="file" className="hidden" onChange={(e) => e.target.files?.[0] && uploadAttachment(e.target.files[0]).catch(fail)} />
              <button type="button" onClick={() => filePicker.current?.click()} className="self-end rounded-xl px-3 py-2 text-lg" title="Attach a photo or file">📎</button>
              <button
                type="button"
                onClick={() => void send(undefined, composer.current?.value)}
                disabled={busy}
                className="self-end rounded-xl bg-[#8b7cf6] px-4 py-2 disabled:opacity-40"
              >
                {editing ? "Save" : "Send"}
              </button>
            </form>
          </>
        )}
      </section>
      {showContext && gid && (
        <ContextPanel
          active={panel}
          setActive={setPanel}
          ctx={ctx}
          token={token}
          gid={gid}
          me={me!}
          refresh={refresh}
          fail={fail}
          onAddAgent={() => setDialog("agent")}
          onMessage={setDirectTarget}
        />
      )}{" "}
      {dialog === "invite" && (
        <InviteDialog
          token={token}
          gid={gid}
          close={() => setDialog(null)}
          done={refresh}
          fail={fail}
        />
      )}{" "}
      {dialog === "agent" && (
        <AgentDialog
          token={token}
          gid={gid}
          close={() => setDialog(null)}
          done={refresh}
          fail={fail}
        />
      )}{" "}
      {directTarget && (
        <DirectDialog token={token} me={me} target={directTarget} close={() => setDirectTarget(null)} fail={fail} />
      )}
    </main>
  );
}

function Auth({ registering, setRegistering, onSubmit, error }: any) {
  return (
    <main className="min-h-screen grid place-items-center bg-[radial-gradient(circle_at_top,#27204b,#0b0e14_42%)]">
      <form
        onSubmit={onSubmit}
        className="w-[min(420px,92vw)] rounded-3xl border border-white/10 bg-[#121722]/95 p-8 shadow-2xl"
      >
        <div className="text-3xl font-bold">CommonRoom</div>
        <p className="text-[#8d99ad]">
          A shared space for friends, family, and helpful AI.
        </p>
        {registering && (
          <input
            name="name"
            placeholder="Display name"
            className="field mt-5"
            required
          />
        )}
        <input
          name="email"
          type="email"
          placeholder="Email"
          className="field mt-3"
          required
        />
        <input
          name="password"
          type="password"
          placeholder="Password (10+ characters)"
          minLength={10}
          className="field mt-3"
          required
        />
        {error && <p className="text-red-400">{error}</p>}
        <button className="mt-5 w-full rounded-xl bg-[#8b7cf6] p-3 font-semibold">
          {registering ? "Create account" : "Sign in"}
        </button>
        <button
          type="button"
          onClick={() => setRegistering(!registering)}
          className="mt-3 w-full text-sm text-[#a99dfb]"
        >
          {registering
            ? "Already registered? Sign in"
            : "Need an account? Register"}
        </button>
      </form>
    </main>
  );
}
function Welcome({ onDemo, onCreate }: any) {
  return (
    <div className="grid h-full place-items-center p-8">
      <div className="max-w-xl text-center">
        <div className="text-5xl">✨</div>
        <h1 className="mt-4 text-3xl font-bold">Make plans together</h1>
        <p className="text-[#8d99ad]">
          Create a room for people you care about, or try a ready-made room with
          helpful AI, shared memories, a plan, and a next step.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <button
            onClick={onDemo}
            className="rounded-xl bg-[#8b7cf6] px-5 py-3 font-semibold"
          >
            Try a shared plan
          </button>
          <button
            onClick={onCreate}
            className="rounded-xl border border-[#30394b] px-5 py-3"
          >
            Create empty room
          </button>
        </div>
      </div>
    </div>
  );
}
function Message({ m, mine, name, onReply, onEdit, onDelete, onDownload }: any) {
  return (
    <article className="group mb-5 flex gap-3">
      <div
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${m.sender_type === "agent" ? "bg-[#8b7cf6]" : "bg-[#2a6f68]"}`}
      >
        {m.sender_type === "agent" ? "✦" : name[0]}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <b>{name}</b>
          <time className="text-xs text-[#657189]">
            {new Date(m.created_at).toLocaleTimeString()}
          </time>
          <span className="invisible ml-auto flex gap-1 group-hover:visible">
            <button onClick={onReply} className="msg-action">
              Reply
            </button>
            {mine && (
              <>
                <button onClick={onEdit} className="msg-action">
                  Edit
                </button>
                <button onClick={onDelete} className="msg-action text-red-300">
                  Delete
                </button>
              </>
            )}
          </span>
        </div>
        <div className="prose prose-invert max-w-none text-sm leading-6">
          <ReactMarkdown>{m.content}</ReactMarkdown>
        </div>
        {m.attachment && (
          <button onClick={() => onDownload(m.attachment.id, m.attachment.name)} className="mt-2 rounded-lg border border-[#30394b] bg-[#171d29] px-3 py-2 text-left text-xs text-[#b9b2ff]">
            📎 {m.attachment.name} · {Math.max(1, Math.round(m.attachment.size / 1024))} KB
          </button>
        )}
      </div>
    </article>
  );
}
function RunCard({ name, run, onStop, onRetry }: any) {
  return (
    <div className="mb-5 ml-12 rounded-xl border border-[#4b4479] bg-[#17152a] p-3">
      <div className="flex justify-between">
        <b>
          ✦ {name} · {run.status}
        </b>
        {run.status === "Generating" ? (
          <button onClick={onStop} className="text-sm text-red-300">
            Stop
          </button>
        ) : run.status === "Failed" ? (
          <button onClick={onRetry} className="text-sm text-[#b9b2ff]">
            Retry
          </button>
        ) : null}
      </div>
      {run.content && (
        <p className="mb-0 text-sm text-[#c9c5df]">{run.content}</p>
      )}
      {run.error && <p className="mb-0 text-sm text-red-300">{run.error}</p>}
    </div>
  );
}
function ContextPanel({
  active,
  setActive,
  ctx,
  token,
  gid,
  me,
  refresh,
  fail,
  onAddAgent,
  onMessage,
}: any) {
  return (
    <aside className="context scroll min-h-0 overflow-y-auto border-l border-[#252c3a] bg-[#10151f]">
      <nav className="sticky top-0 z-10 flex border-b border-[#252c3a] bg-[#10151f] p-2">
        {(["people", "memory", "decisions", "actions", "polls"] as Panel[]).map((x) => (
          <button
            key={x}
            onClick={() => setActive(x)}
            className={`flex-1 rounded-lg px-1 py-2 text-xs capitalize ${active === x ? "bg-[#29243f] text-[#b9b2ff]" : "text-[#8d99ad]"}`}
          >
            {{ people: "People", memory: "Remember", decisions: "Plans", actions: "Next", polls: "Vote" }[x]}
          </button>
        ))}
      </nav>
      <div className="p-4">
        {active === "people" && (
          <People
            ctx={ctx}
            token={token}
            gid={gid}
            refresh={refresh}
            fail={fail}
            onAddAgent={onAddAgent}
            me={me}
            onMessage={onMessage}
          />
        )}{" "}
        {active === "memory" && (
          <MemoryPanel
            ctx={ctx}
            token={token}
            gid={gid}
            me={me}
            refresh={refresh}
            fail={fail}
          />
        )}{" "}
        {active === "decisions" && (
          <DecisionPanel
            ctx={ctx}
            token={token}
            gid={gid}
            me={me}
            refresh={refresh}
            fail={fail}
          />
        )}{" "}
        {active === "polls" && (
          <PollPanel
            ctx={ctx}
            token={token}
            gid={gid}
            refresh={refresh}
            fail={fail}
          />
        )}{" "}
        {active === "actions" && (
          <ActionPanel
            ctx={ctx}
            token={token}
            gid={gid}
            me={me}
            refresh={refresh}
            fail={fail}
          />
        )}
      </div>
    </aside>
  );
}
function People({ ctx, token, gid, refresh, onAddAgent, me, onMessage }: any) {
  return (
    <>
      <PanelTitle title="People" />
      {ctx.members.map((x: Obj) => (
        <div key={x.id} className="mb-2 flex items-center justify-between gap-2">
          <Chip label={`● ${x.display_name}`} />
          {x.id !== me?.id && <button onClick={() => onMessage(x)} className="text-xs text-[#b9b2ff]">Message</button>}
        </div>
      ))}
      <PanelTitle title="AI agents" action="Add" onClick={onAddAgent} />
      {ctx.agents.map((a: Obj) => (
        <Card key={a.id}>
          <div className="flex justify-between">
            <span>
              <b>✦ {a.name}</b>
              <small className="block text-[#8d99ad]">
                {a.provider} · {a.role_description}
              </small>
            </span>
            <button
              onClick={async () => {
                await call(`/groups/${gid}/agents/${a.id}`, token, {
                  method: "DELETE",
                });
                refresh();
              }}
              className="text-xs text-red-300"
            >
              Remove
            </button>
          </div>
        </Card>
      ))}
    </>
  );
}
function MemoryPanel({ ctx, token, gid, refresh, fail }: any) {
  const [v, setV] = useState("");
  return (
    <>
      <PanelTitle title="Things to remember" />
      <p className="text-xs text-[#8d99ad]">
        Only authorized room agents receive these items. Revocation prevents
        future retrieval, but cannot recall data already sent externally.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await call("/memories", token, {
              method: "POST",
              body: JSON.stringify({
                content: v,
                visibility: "group",
                group_id: gid,
              }),
            });
            setV("");
            refresh();
          } catch (e) {
            fail(e);
          }
        }}
        className="mb-4"
      >
        <textarea
          value={v}
          onChange={(e) => setV(e.target.value)}
          placeholder="e.g. Mom does not eat spicy food"
          className="field min-h-20"
          required
        />
        <button className="small-primary">Add memory</button>
      </form>
      {ctx.memories
        .filter((x: Obj) => x.visibility === "group")
        .map((m: Obj) => (
          <Card key={m.id}>
            {m.content}
            <div className="mt-2 flex justify-between text-xs text-[#657189]">
              <span>
                v{m.version} · {m.validity}
              </span>
              <button
                onClick={async () => {
                  await call(`/memories/${m.id}`, token, { method: "DELETE" });
                  refresh();
                }}
                className="text-red-300"
              >
                Revoke
              </button>
            </div>
          </Card>
        ))}
    </>
  );
}
function PollPanel({ ctx, token, gid, refresh, fail }: any) {
  const [question, setQuestion] = useState(""),
    [options, setOptions] = useState(""),
    [choices, setChoices] = useState<Record<string, string[]>>({});
  return (
    <>
      <PanelTitle title="Quick votes" />
      <p className="text-xs text-[#8d99ad]">
        Let everyone choose a day, place, meal, or any small decision together.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const values = options.split("\n").map((x) => x.trim()).filter(Boolean);
          try {
            await call("/groups/" + gid + "/polls", token, {
              method: "POST",
              body: JSON.stringify({ question, options: values }),
            });
            setQuestion("");
            setOptions("");
            refresh();
          } catch (e) {
            fail(e);
          }
        }}
        className="mb-4"
      >
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="What should we choose?"
          className="field"
          required
        />
        <textarea
          value={options}
          onChange={(e) => setOptions(e.target.value)}
          placeholder={"One option per line\nSaturday\nSunday"}
          className="field mt-2 min-h-20"
          required
        />
        <button className="small-primary">Start a vote</button>
      </form>
      {(ctx.polls || []).map((poll: Obj) => {
        const selected = choices[poll.id] || poll.selected_option_ids || [];
        return (
          <Card key={poll.id}>
            <div className="flex items-start justify-between gap-2">
              <b>{poll.question}</b>
              <span className="text-[10px] text-[#8d99ad]">{poll.total_voters || 0} voted</span>
            </div>
            <div className="mt-3 space-y-2">
              {poll.options.map((option: Obj) => (
                <button
                  key={option.id}
                  onClick={() => setChoices((old) => ({ ...old, [poll.id]: [option.id] }))}
                  className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm ${selected.includes(option.id) ? "border-[#8b7cf6] bg-[#29243f]" : "border-[#30394b]"}`}
                >
                  <span>{selected.includes(option.id) ? "● " : "○ "}{option.label}</span>
                  <span className="text-xs text-[#8d99ad]">{option.votes}</span>
                </button>
              ))}
            </div>
            <button
              onClick={async () => {
                if (!selected.length) return;
                try {
                  await call("/polls/" + poll.id + "/vote", token, {
                    method: "POST",
                    body: JSON.stringify({ option_ids: selected }),
                  });
                  refresh();
                } catch (e) {
                  fail(e);
                }
              }}
              className="small-primary"
            >
              Save my choice
            </button>
          </Card>
        );
      })}
    </>
  );
}

function DecisionPanel({ ctx, token, gid, me, refresh, fail }: any) {
  const [title, setTitle] = useState(""),
    [description, setDescription] = useState("");
  return (
    <>
      <PanelTitle title="Plans" />
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await call(`/groups/${gid}/decisions`, token, {
              method: "POST",
              body: JSON.stringify({
                title,
                description,
                approval_policy: "all_humans",
              }),
            });
            setTitle("");
            setDescription("");
            refresh();
          } catch (e) {
            fail(e);
          }
        }}
        className="mb-4"
      >
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="What are we planning?"
          className="field"
          required
        />
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Add details, options, or what still needs deciding"
          className="field mt-2"
          required
        />
        <button className="small-primary">Create plan</button>
      </form>
      {ctx.decisions.map((d: Obj) => (
        <Card key={d.id}>
          <div className="flex items-start justify-between gap-2">
            <b>{d.title}</b>
            <span className="rounded-full bg-[#202d3b] px-2 py-1 text-[10px] text-[#a9d8cb]">
              {d.confirmed_count || 0}/{d.people_count || 0} confirmed
            </span>
          </div>
          <p className="my-1 text-xs text-[#aab3c4]">{d.description}</p>
          <span className="rounded-full bg-[#29243f] px-2 py-1 text-[10px] text-[#b9b2ff]">
            {d.state === "APPROVED" ? "Everyone agreed" : d.state === "SUPERSEDED" ? "Replaced" : "Still discussing"}
          </span>
          {!["APPROVED", "SUPERSEDED"].includes(d.state) && (
            <button
              onClick={async () => {
                await call(`/decisions/${d.id}/approve`, token, {
                  method: "POST",
                  body: JSON.stringify({ approved: true }),
                });
                refresh();
              }}
              className="ml-2 text-xs text-emerald-300"
            >
              I agree
            </button>
          )}
          {d.state !== "SUPERSEDED" && (
            <button
              onClick={async () => {
                const title = prompt("What is the next step?");
                if (!title) return;
                await call(`/groups/${gid}/actions`, token, {
                  method: "POST",
                  body: JSON.stringify({ title, owner_id: me.id, decision_id: d.id }),
                });
                refresh();
              }}
              className="ml-2 text-xs text-cyan-300"
            >
              Add next step
            </button>
          )}
          {d.state === "APPROVED" && (
            <button
              onClick={async () => {
                const t = prompt("Replacement decision title");
                const x = t && prompt("Replacement description");
                if (t && x) {
                  await call(`/decisions/${d.id}/supersede`, token, {
                    method: "POST",
                    body: JSON.stringify({
                      replacement_title: t,
                      replacement_description: x,
                    }),
                  });
                  refresh();
                }
              }}
              className="ml-2 text-xs text-amber-300"
            >
              Change plan
            </button>
          )}
        </Card>
      ))}
    </>
  );
}
function ActionPanel({ ctx, token, gid, me, refresh, fail }: any) {
  const [v, setV] = useState(""), [dueAt, setDueAt] = useState("");
  return (
    <>
      <PanelTitle title="Next steps" />
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await call(`/groups/${gid}/actions`, token, {
              method: "POST",
              body: JSON.stringify({
                title: v,
                owner_id: me.id,
                due_at: dueAt ? new Date(dueAt).toISOString() : null,
              }),
            });
            setV("");
            setDueAt("");
            refresh();
          } catch (e) {
            fail(e);
          }
        }}
        className="mb-4"
      >
        <input
          value={v}
          onChange={(e) => setV(e.target.value)}
          placeholder="What needs to happen next?"
          className="field"
          required
        />
        <label className="mt-2 block text-xs text-[#8d99ad]">
          Optional reminder
          <input
            type="datetime-local"
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
            className="field mt-1"
          />
        </label>
        <button className="small-primary">Add next step</button>
      </form>
      {ctx.actions.map((a: Obj) => (
        <Card key={a.id}>
          <div className="flex items-start justify-between gap-2">
            <span>
              {a.status === "DONE" ? "✓" : "○"} {a.title}
              {a.due_at && (
                <small className={`mt-1 block ${a.status !== "DONE" && new Date(a.due_at) < new Date() ? "text-red-300" : "text-[#8d99ad]"}`}>
                  {a.status !== "DONE" && new Date(a.due_at) < new Date() ? "Overdue · " : "Due · "}
                  {new Date(a.due_at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                </small>
              )}
            </span>
            <select
              value={a.status}
              onChange={async (e) => {
                await call(`/actions/${a.id}`, token, {
                  method: "PATCH",
                  body: JSON.stringify({ status: e.target.value }),
                });
                refresh();
              }}
              className="bg-transparent text-xs text-[#b9b2ff]"
            >
              <option>OPEN</option>
              <option>IN_PROGRESS</option>
              <option>DONE</option>
              <option>CANCELLED</option>
            </select>
          </div>
        </Card>
      ))}
    </>
  );
}
function InviteDialog({ token, gid, close, done, fail }: any) {
  return (
    <Modal title="Invite a collaborator" close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          try {
            await call(`/groups/${gid}/members`, token, {
              method: "POST",
              body: JSON.stringify({ email: f.get("email") }),
            });
            done();
            close();
          } catch (e) {
            fail(e);
          }
        }}
      >
        <p className="text-sm text-[#8d99ad]">
          For this MVP, the collaborator must register first. Shareable invite
          links are next.
        </p>
        <input
          name="email"
          type="email"
          placeholder="Collaborator email"
          className="field"
          required
        />
        <button className="small-primary">Invite</button>
      </form>
    </Modal>
  );
}
function DirectDialog({ token, me, target, close, fail }: any) {
  const [thread, setThread] = useState<Obj | null>(null), [messages, setMessages] = useState<Obj[]>([]), [text, setText] = useState(""), [busy, setBusy] = useState(false);
  const load = async (id: string) => setMessages(await call(`/direct-threads/${id}/messages`, token));
  useEffect(() => {
    let active = true;
    call("/direct-threads", token, { method: "GET" }).then(async (threads) => {
      const existing = threads.find((x: Obj) => x.other_user.id === target.id);
      const current = existing || await call("/direct-threads", token, { method: "POST", body: JSON.stringify({ user_id: target.id }) });
      if (active) { setThread(current); await load(current.id); }
    }).catch(fail);
    return () => { active = false; };
  }, [token, target.id]);
  useEffect(() => {
    if (!thread) return;
    const interval = window.setInterval(() => void load(thread.id).catch(fail), 2500);
    return () => window.clearInterval(interval);
  }, [thread?.id]);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!thread || !text.trim()) return;
    setBusy(true);
    try {
      const message = await call(`/direct-threads/${thread.id}/messages`, token, { method: "POST", body: JSON.stringify({ content: text.trim(), client_request_id: crypto.randomUUID() }) });
      setMessages((old) => [...old, message]); setText("");
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-2xl border border-[#30394b] bg-[#121722] p-5 shadow-2xl">
        <div className="mb-3 flex justify-between"><b>Private chat with {target.display_name}</b><button onClick={close}>×</button></div>
        <div className="scroll min-h-48 flex-1 overflow-y-auto rounded-xl bg-[#0b0e14] p-3">
          {messages.map((m) => <div key={m.id} className={`mb-2 max-w-[85%] rounded-xl p-2 text-sm ${m.sender_id === me?.id ? "ml-auto bg-[#29243f]" : "bg-[#191f2c]"}`}>{m.content}</div>)}
          {!messages.length && <p className="text-sm text-[#8d99ad]">Start a private conversation.</p>}
        </div>
        <form onSubmit={send} className="mt-3 flex gap-2">
          <input value={text} onChange={(e) => setText(e.target.value)} className="field" placeholder="Write a private message" required />
          <button disabled={busy} className="small-primary mt-0">Send</button>
        </form>
      </div>
    </div>
  );
}

function AgentDialog({ token, gid, close, done, fail }: any) {
  const [provider, setProvider] = useState("mock");
  const defaults: Record<string, string> = {
    mock: "deterministic",
    ollama: "qwen3:1.7b",
    openai: "gpt-5-mini",
    gemini: "gemini-2.5-flash",
    anthropic: "claude-sonnet-4-5",
    openai_compatible: "default",
    commonroom_hosted: "default",
  };
  const needsKey = ["openai", "gemini", "anthropic", "openai_compatible"].includes(provider);
  return (
    <Modal title="Add an AI agent" close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          try {
            const selectedProvider = String(f.get("provider"));
            const a = await call("/agents", token, {
              method: "POST",
              body: JSON.stringify({
                name: f.get("name"),
                provider: selectedProvider,
                model: f.get("model"),
                role_description: f.get("role"),
                api_key: f.get("api_key") || null,
              }),
            });
            await call(`/groups/${gid}/agents`, token, {
              method: "POST",
              body: JSON.stringify({
                agent_id: a.id,
                can_read_group_memory: f.get("memory") === "on",
              }),
            });
            done();
            close();
          } catch (e) {
            fail(e);
          }
        }}
      >
        <input
          name="name"
          placeholder="Name, e.g. Researcher"
          className="field"
          required
        />
        <input
          name="role"
          placeholder="Role description"
          className="field mt-2"
          required
        />
        <select name="provider" value={provider} onChange={(e) => setProvider(e.target.value)} className="field mt-2">
          <option value="mock">Mock (free demo)</option>
          <option value="ollama">Ollama (free, on this computer)</option>
          <option value="openai">OpenAI API</option>
          <option value="gemini">Google Gemini API</option>
          <option value="anthropic">Anthropic Claude API</option>
          <option value="openai_compatible">OpenAI-compatible server</option>
          <option value="commonroom_hosted">CommonRoom hosted model (when enabled)</option>
        </select>
        <input
          key={provider}
          name="model"
          defaultValue={defaults[provider]}
          placeholder="Official model ID"
          className="field mt-2"
          required
        />
        <input
          name="api_key"
          type="password"
          placeholder={needsKey ? "Provider API key" : "No API key required"}
          disabled={!needsKey}
          className="field mt-2"
        />
        <label className="mt-3 flex gap-2 text-sm">
          <input name="memory" type="checkbox" defaultChecked /> Allow current
          group memory
        </label>
        <p className="text-xs text-amber-300">
          {provider === "ollama" || provider === "mock"
            ? "This option does not send room data to a paid cloud provider. Ollama must be running on the CommonRoom host."
            : provider === "commonroom_hosted"
              ? "The deployment operator pays for and controls this model service; availability and limits are server-defined."
              : "When invoked, recent room messages and authorized memory may be sent to the selected external provider and billed by that provider."}
        </p>
        <button className="small-primary">Create and attach</button>
      </form>
    </Modal>
  );
}
function Modal({ title, close, children }: any) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div className="w-full max-w-md rounded-2xl border border-[#30394b] bg-[#121722] p-5 shadow-2xl">
        <div className="mb-4 flex justify-between">
          <b>{title}</b>
          <button onClick={close}>×</button>
        </div>
        {children}
      </div>
    </div>
  );
}
function Empty({ icon, title, text }: any) {
  return (
    <div className="grid h-full min-h-64 place-items-center text-center">
      <div>
        <div className="text-4xl">{icon}</div>
        <b className="mt-3 block">{title}</b>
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
        <button onClick={onClick} className="text-xs text-[#b9b2ff]">
          ＋ {action}
        </button>
      )}
    </div>
  );
}
function Chip({ label }: { label: string }) {
  return (
    <div className="my-2 rounded-xl bg-[#191f2c] p-2 text-sm">{label}</div>
  );
}
function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="my-2 rounded-xl border border-[#252c3a] bg-[#121722] p-3 text-sm">
      {children}
    </div>
  );
}
