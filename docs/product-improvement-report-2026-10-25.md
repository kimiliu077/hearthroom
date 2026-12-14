# Product improvement report — 2026-10-25

## Executive view

Hearthroom already has more feature breadth than a normal MVP: rooms and private chat, familiar message controls, shared plans/actions/events/polls, scoped memory, multiple AI providers, proactive-agent limits, bilingual UI, PWA/offline behavior, and deployment automation. Its strongest product position is not “another AI chat.” It is a private room where friends and family can turn ordinary conversation into something remembered or done, while AI remains optional and permission-aware.

The next product goal should be **clarity and trust**, not feature count. The core loop is:

1. Talk naturally.
2. Find or save what matters.
3. Turn it into a plan, vote, event, or next step.
4. Let a bounded helper contribute only when useful.

## What we should learn from other products

| Proven pattern | Evidence | Hearthroom decision |
| --- | --- | --- |
| Plans belong inside conversation | [WhatsApp events](https://about.fb.com/news/2024/05/events-in-whatsapp-communities/) include responses and reminders; [Apple Reminders](https://support.apple.com/en-mide/guide/reminders/remnf1ce7672/mac) assigns shared tasks | Keep events, votes, plans, and actions in the room; improve conversion from a message instead of creating a separate productivity app |
| Busy chat needs retrieval and notification control | [Discord threads](https://support.discord.com/hc/en-us/articles/4403205878423-Threads-FAQ) have per-thread notification modes and searchable discussion; [Open WebUI Channels](https://docs.openwebui.com/features/channels/) combines threads, pins, unread state, and mention-only muting | Make Highlights and search first-class; group secondary room actions; add quiet hours and accurate unread/read behavior |
| Family coordination is broader than text | [FamilyWall](https://www.familywall.com/) combines messaging, calendars, lists, meals, and location | Prioritize lightweight events, reminders, lists, and check-ins. Defer budget, meal planning, and continuous location until the core loop is proven |
| Safety features should share the minimum needed | [Apple Check In](https://support.apple.com/en-ie/guide/personal-safety/ips56b5bc469/web) offers timer/destination flows and limited/full disclosure | A future check-in should be explicit, time-bounded, and disclose only the selected information; do not build passive family tracking |
| AI should be summonable and quiet by default | [Open WebUI Channels](https://docs.openwebui.com/features/channels/) uses mention-first participation and threaded model replies | Keep mention-first as the default; proactive mode remains owner-controlled, budgeted, cooled down, one-helper-at-a-time, and able to return `NO_REPLY` |
| Memory needs explicit boundaries and cost controls | LibreChat users request [per-agent memory controls](https://github.com/danny-avila/LibreChat/discussions/11497), while an issue documented [unbounded memory input](https://github.com/danny-avila/LibreChat/issues/13594) causing failures and inference stalls | Preserve personal/group/agent-private scopes, cap fields/context/output, expose revocation, and avoid an automatic extra memory-model call on every message |

## Current strengths

- Human-first rooms, direct messages, replies, reactions, edits/history, attachments, search, pin/save/forward, notifications, read receipts, and voice notes.
- Conversation-to-action surfaces: memory, plans with human approval, action owners/dates, quick votes, events/reminders, summaries, digests, and noise reduction.
- AI participation with explicit mentions, opt-in proactive behavior, per-helper cooldown/daily limit, global daily request limit, output caps, stop/retry, and one-hop Agent-to-Agent relay.
- Permission-aware memory and server-side membership checks, encrypted provider keys, account export/deletion, expiring single-message shares, local Ollama support, and a deterministic demo.
- English/Chinese UI, one-message translation, responsive PWA/offline queue, Compose/VPS deployment, CI, and browser tests.

## Problems found in this review

1. The room header exposed too many equal-weight controls, obscuring search, invites, highlights, and notifications.
2. Saved messages were not consistently annotated across reload/list endpoints, making Highlights unreliable.
3. Read receipts could be marked by loading rather than meaningful visibility.
4. Removing a person revoked every session instead of only that room and could leave an open room WebSocket alive.
5. Notification preferences were unusable in browsers because CORS omitted `PUT`.
6. Auth responses exposed internal password-hash and session-version fields.
7. Account deletion removed the other participant's direct-message history instead of only the departing user's data.
8. Production policy blocked the microphone, lacked a CSP/body cap, and the development Compose ports listened on all interfaces.
9. Several free-text/AI configuration inputs were unbounded, and the Python test dependency had a published vulnerability.
10. The web client duplicated its HttpOnly session into `localStorage`, unnecessarily exposing a bearer token to browser scripts.

## Implemented in this review

- Added a focused header and a Highlights surface for pinned and personally saved messages.
- Added quiet hours and corrected browser CORS for notification updates.
- Made read receipts visibility-based and added two-user browser coverage.
- Scoped member removal to the room, closed that member's live room sockets, and retained unrelated sessions.
- Removed auth-internal fields, enabled SQLite foreign keys, bounded high-risk inputs, constrained WebSocket origins/first frames/sizes, and completed deletion cleanup.
- Preserved the remaining participant's direct-message history after account deletion while removing the departing user's messages and identity.
- Kept shared rooms operable after owner deletion by promoting a remaining member, and anonymized retained shared events.
- Added CSP, API body limits, no-store API responses, microphone permission, loopback-only development ports, and proxy/WebSocket limits.
- Upgraded the vulnerable Python test dependency and added lint configuration plus browser/API regression tests.
- Removed browser-persisted bearer tokens and legacy cached identity; browser sessions now rely only on the HttpOnly cookie.

## Prioritized next work

### P0 — deploy safely and learn

- Production deployment completed on 2026-10-26 with HTTPS, same-origin browser sessions, exact CORS origins, private database/Ollama ports, real-Ollama browser smoke coverage, and CI-gated automatic deployment. Daily database and attachment backups, isolated restore verification, five-minute host monitoring, and an hourly external HTTPS check are active; copying backups off the VPS remains open.
- Run a small invited-family pilot and measure: successful room creation, first message, first invite, first saved highlight, first completed action, and helper opt-in/disable rate.
- Add monitoring for API health, provider errors, failed uploads, AI requests, and backup age.

### P1 — deepen the family loop

- “Turn this message into…” action sheet for reminder, event, vote, plan, or memory with prefilled content.
- Privacy-first timer check-in for trusted contacts, without continuous location tracking.
- Per-room retention/disappearing-message controls and a visible history event when policy changes.
- Durable room-level AI spend/token budget, with an owner dashboard and a hard off switch.

### P2 — scale only after usage proves it

- Richer private-chat threads, provider-native resumable streaming, full accessibility pass, and ranked PostgreSQL search.
- Shared rate limits and WebSocket fan-out for multiple API replicas, malware quarantine, MFA/password recovery, and managed key rotation.
- Native desktop/mobile shells after the responsive PWA workflow and notifications are stable in real use.

## Product guardrails

- Do not turn the room into an admin dashboard or developer agent workbench.
- Do not let AI silently store personal memory, invoke tools, or create unbounded multi-agent loops.
- Do not add passive location tracking; check-ins must be explicit and expire.
- Do not optimize for feature parity when a capability does not strengthen conversation, recall, coordination, or trust.
