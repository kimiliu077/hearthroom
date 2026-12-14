<p align="center"><img src="apps/web/public/logo.svg" alt="Hearthroom logo" width="120" height="120"></p>

# Hearthroom

### A shared room for friends, family, helpful AI, memories, plans, and follow-through.

Hearthroom is a warm, human-first space where friends and family can talk, make plans, remember what matters, and keep track of the next step. Helpful AI agents can join when invited, using only the room context people choose to share.

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#try-the-demo">Try the demo</a> ·
  <a href="#verification">Verification</a>
</p>

The fastest way to see it is the local demo room (see Try the demo below).

## Screenshots

A family room on desktop — people talk naturally, and an AI helper joins when mentioned:

![Hearthroom family room on desktop](docs/screenshots/desktop-room.png)

Shared memories the room chooses to keep, with edit and revoke controls:

![Shared memory panel](docs/screenshots/memory-panel.png)

Plans everyone confirms together, and quick votes for small decisions:

![Plans panel](docs/screenshots/plans-polls.png)

![Quick vote panel](docs/screenshots/vote-panel.png)

Add a helpful AI to a room in seconds — local Ollama by default, no cloud key required:

![Add a helpful AI dialog](docs/screenshots/add-helper.png)

<p>
  <img src="docs/screenshots/mobile-room.png" alt="Hearthroom room on a phone" width="300">
  <img src="docs/screenshots/room-list.png" alt="Room list on a phone" width="300">
</p>

The same room on a phone, and the room list. Screenshots use fictional demo data.

## Why Hearthroom

Most collaboration tools keep conversation, knowledge, and execution in separate places. Hearthroom puts them in one room:

| Conversation | Context | Follow-through |
| --- | --- | --- |
| Human messages, threads, replies, edits, search, reactions, and real-time updates | Shared memory with explicit visibility, one-click remember, and revocation | Plans, family events, reminders, and linked next steps |
| Explicit `@mention` invocation plus optional bounded proactive helpers | Ollama and optional cloud providers | Durable state that survives reloads and reconnects |

## What it does

- **Human-first shared rooms** — friends and family talk naturally; agents remain mention-first by default, with an owner-controlled proactive mode for lightweight, useful participation.
- **Gentle AI participation** — each proactive helper has a cooldown, daily reply budget, a 512-token output cap, and a `NO_REPLY` path. Optional Agent-to-Agent relay is limited to one hop so helpers cannot create an autonomous loop.
- **Family-friendly follow-through** — save a message as shared memory, add a lightweight event reminder, request a room summary, use suggestion cards, and share one expiring message link instead of exposing a whole room.
- **English and Chinese UI** — switch the interface language from the sign-in screen or room header; the core room experience is bilingual, the choice is remembered in the browser, and user messages support Unicode.
- **One-click translation** — translate an individual message into the other interface language with an attached Ollama or cloud AI helper; only that message is sent for translation. The free Mock demo helper does not provide translation.
- **Plans that become next steps** — turn a conversation into a lightweight plan, confirm it together, and keep the next action visible.
- **Quick votes** — let everyone choose a day, place, meal, or another small family decision without interrupting the conversation.
- **Gentle reminders** — give a next step an optional date and see what is due or overdue at a glance.
- **Private chats and sharing** — message a family member privately, or attach a photo/file to a room message.
- **Familiar message controls** — owners can pin important messages; everyone can save messages, forward them within the room, preview images, and inspect edit history.
- **Stay in the loop** — persistent unread counts and optional browser notifications for messages that arrive while a room is in the background. Re-entering a room jumps to the first unread message with a divider, and a Latest messages button appears while reading history so new messages never yank you away.
- **Frictionless room creation** — new rooms open an in-page dialog instead of a browser prompt, so creating a room works the same for people and automation.
- **Visible sharing** — sharing a message shows the link under the message with a copy button (and a clear error if creation fails), and forwarded messages credit the original author.
- **In-app notification center** — see mentions and replies in one place, jump back to the right room, and mark notifications read without relying on browser permissions.
- **Family-friendly roles and read receipts** — owners can designate caregivers, while message senders see a simple sent/seen indicator without exposing exact reading times.
- **Family digests** — generate a compact daily or weekly view of recent highlights, open actions, and upcoming family events.
- **Voice notes** — record a browser voice message, attach the audio to the room, and use browser speech recognition for an optional transcript.
- **Comfortable voice playback** — play voice notes inline, change playback speed from 1× to 2×, or download the original audio.
- **Conversation noise reduction** — ask the room helper to compress the latest discussion into up to four useful bullets; it is user-triggered and bounded by the existing AI quota.
- **Offline-friendly PWA** — the app shell remains available offline and unsent text messages are queued locally until the connection returns; private API responses are never cached by the service worker. The app is installable from the browser with home-screen icons.
- **Permission-aware memory** — personal, group, and agent-private memory with provenance, versioning, validity, expiry, and revocation.
- **Plans that become action** — propose, discuss, confirm, change, and track the resulting next step.
- **Private local inference by default** — Qwen 3 through Ollama is the zero-configuration default, with optional OpenAI, Gemini, Claude, and OpenAI-compatible adapters.
- **Official ChatGPT Subscription preview integration** — an optional, separately gated `chatgpt_subscription` provider uses Dynamic Client Registration, PKCE, encrypted per-user OAuth credentials, direct streaming Responses API calls, rotation-aware refresh, and no paid API-key fallback. Personal local and eligible self-hosted use can be enabled explicitly; remotely offered services must follow OpenAI's current access process. See [eligibility and setup](docs/chatgpt-subscription.md).
- **Durable real-time rooms** — authenticated WebSockets with polling recovery, message search, reconnect probes, and idempotent client requests.
- **A compact context surface** — people, agent access, memory, plans, quick votes, and next steps live beside the conversation.
- **Private-by-default onboarding** — production is invitation-only after the first owner account; links are email-bound, hashed, expire after seven days, are single-use, and can be revoked by the room owner.
- **Account recovery and ownership** — optional enforced email verification and one-time password-reset links use short-lived, hashed, single-use tokens and revoke old sessions after a reset.
- **Operator visibility** — an allowlisted admin console summarizes users, rooms, bounded Agent usage, failed logins, authentication throttling, and pseudonymous security events.
- **Clear user rights** — versioned Terms, Privacy, and Data Deletion pages explain server processing, Agent-provider boundaries, exports, retention, and deletion behavior.
- **Durable abuse and cost controls** — authentication, messaging, uploads, invitations, WebSockets, AI requests, and room token budgets are enforced in PostgreSQL, including across API workers.
- **Data lifecycle controls** — room owners can choose 30/90/365-day message retention, users can export or delete their account, and room owners can delete a room.
- **Production upload and backup safety** — uploads are forced-download and malware-scanned before acceptance; database dumps are restore-tested, upload archives are integrity-checked, and both are signed and encrypted before plaintext is removed.

## Try the demo

To try it, run it locally (see Quick start) and register freely. A self-hosted production deployment (for example at `https://your-domain.example`) can be set to invitation-only registration.

The fastest path is deliberately no-cost:

1. Start the API and web app.
2. Register a user.
3. Choose **Try a shared plan**.
4. Send `@Planner propose three next steps`.
5. Open **Remember**, **Plans**, **Next**, or **Vote** in the room panel.

The demo creates a ready-to-use room with Planner and Critic, an intentional shared memory, a proposed decision, and an action item. Planner and Critic run on the self-hosted Ollama default with no API key needed. The web app also includes a mobile-friendly PWA manifest for adding the room to a phone home screen.

Voice recording requires a secure browser context (HTTPS or localhost) and microphone permission. When supported, transcription uses the browser's speech-recognition implementation; otherwise the audio note is still sent without a transcript. Offline queued messages are stored in the current browser profile and should not be used on shared devices.

Attachments are limited by `MAX_UPLOAD_BYTES` (10 MB by default) and are stored in the persistent `uploads_data` volume in Compose deployments. Production refuses to start unless malware scanning is enabled.

## Quick start

Requirements: Python 3.11+, [uv](https://docs.astral.sh/uv/), Node 22+, and npm. Docker is optional.

```bash
cp .env.example .env
# For the fastest local demo, set DATABASE_URL=sqlite:///./hearthroom.db
uv sync
uv run uvicorn hearthroom.main:app --app-dir services/api --reload
```

In another terminal:

```bash
cd apps/web
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000), register, and choose **Try a shared plan**. API documentation is available at [http://localhost:8000/docs](http://localhost:8000/docs).

For PostgreSQL:

```bash
docker compose up --build
```

## Run with a local Ollama model

Hearthroom can keep inference on the Hearthroom host with Ollama:

```bash
ollama pull qwen3:1.7b
ollama serve
```

Choose **Ollama (free, on this computer)** when adding an agent. The default endpoint is `http://127.0.0.1:11434`; set `OLLAMA_BASE_URL` if Ollama runs elsewhere.

Cloud adapters support OpenAI, Gemini, and Anthropic API keys. Keys are encrypted at rest and are never intentionally returned by the API. An explicitly mentioned agent receives only the authorized room context needed for its response. The separate ChatGPT Subscription preview provider does not accept API keys and must remain disabled unless the deployment satisfies OpenAI's current eligibility rules.

## Deploy to a VPS

The production path is Docker Compose + PostgreSQL + Caddy + Ollama on one Ubuntu VPS. See the complete [VPS deployment guide](docs/deployment.md), including DNS, HTTPS, firewall, secrets, health checks, and upgrade commands.

A reference deployment runs at `https://your-domain.example`. Every push to `main` must pass the backend, frontend, and security checks (including migration, container, and browser E2E steps) before GitHub Actions deploys it through a dedicated, host-key-pinned SSH credential. Daily validated backups, isolated restore drills, five-minute local health checks, and an hourly external HTTPS check cover the first production operations loop.

## Architecture

Hearthroom is a modular monolith:

```text
Next.js web UI
       │ HTTP + authenticated WebSocket
FastAPI API ─── GroupState authorization boundary
       │
SQLAlchemy / SQLite or PostgreSQL
       │
Agent adapters: Ollama (Qwen 3 default) · OpenAI · optional ChatGPT Subscription OAuth · Gemini · Claude · OpenAI-compatible
```

- `apps/web` — Next.js client and browser E2E tests
- `services/api` — FastAPI routes, WebSockets, auth, persistence, and provider orchestration
- `packages/groupstate` — reusable memory visibility and authorization logic
- `packages/agent_adapters` — provider-neutral model adapters
- `docs` — architecture, security, roadmap, and research notes

## Verification

Frontend unit and production checks:

```bash
cd apps/web
npm test
npm run build
npm run test:e2e
```

Backend tests:

```bash
uv run pytest services/api/tests
```

The E2E suite covers registration, login/session recovery, room creation, whitespace-message rejection, message edit/reply/delete, search, memory revocation, decision approval, action status persistence, context visibility, Highlights persistence, quiet hours, visibility-based read receipts, member-removal WebSocket revocation, the interactive demo, and a real Ollama path when enabled. Signed-in users can also export their data or permanently delete the account from the sidebar:

```bash
cd apps/web
OLLAMA_E2E=1 npm run test:e2e
```

## Security notes

The API is the authorization boundary. Membership, agent access, memory visibility, decision approval, and provider context are enforced server-side. See [docs/security.md](docs/security.md) for the threat model and known limitations.

This is an MVP, not a production security certification. Current limitations include process-local WebSocket/run state, polling recovery, no MFA, no Redis fan-out, and provider HTTP calls that may continue briefly after the local task is cancelled. Email verification must be explicitly enabled only after SMTP delivery is configured and tested. Abuse limits are persisted in PostgreSQL and production uploads fail closed through ClamAV, but neither replaces external traffic protection or file sandboxing.

## Project docs

- [Architecture](docs/architecture.md)
- [Security](docs/security.md)
- [ChatGPT Subscription OAuth](docs/chatgpt-subscription.md)
- [Roadmap](docs/roadmap.md)
- [Competitive analysis](docs/competitive-analysis.md)
- [Product improvement report (2026-10-25)](docs/product-improvement-report-2026-10-25.md)
- [Research opportunities](docs/research-opportunities.md)

## License

Hearthroom is licensed under the [Apache License 2.0](LICENSE). The GitHub
repository may remain private during pre-release testing; repository visibility
is independent from the license grant. A private repository with a license is
not, by itself, a publicly available open-source release or proof of eligibility
for third-party open-source preview programs.
