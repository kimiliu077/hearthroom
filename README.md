<p align="center"><img src="apps/web/public/logo.svg" alt="Hearthroom logo" width="120" height="120"></p>

# Hearthroom

### Self-hosted group chat where your people and AI agents share one room — with shared memory, plans, and follow-through.

[![CI](https://github.com/kimiliu077/hearthroom/actions/workflows/ci.yml/badge.svg)](https://github.com/kimiliu077/hearthroom/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/kimiliu077/hearthroom?style=social)](https://github.com/kimiliu077/hearthroom/stargazers)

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
- **Permission-aware memory** — personal, group, and agent-private memory with provenance, versioning, validity, expiry, and revocation.
- **Plans that become action** — propose, discuss, confirm, change, and track the resulting next step.
- **Quick votes** — let everyone choose a day, place, meal, or another small family decision without interrupting the conversation.
- **Gentle reminders** — give a next step an optional date and see what is due or overdue at a glance.
- **Private local inference by default** — Qwen 3 through Ollama is the zero-configuration default, with optional OpenAI, Gemini, Claude, and OpenAI-compatible adapters.
- **English and Chinese UI** — switch the interface language from the sign-in screen or room header; the core room experience is bilingual, the choice is remembered in the browser, and user messages support Unicode.
- **One-click translation** — translate an individual message into the other interface language with an attached Ollama or cloud AI helper; only that message is sent for translation. The free Mock demo helper does not provide translation.
- **Offline-friendly PWA** — the app shell remains available offline and unsent text messages are queued locally until the connection returns; private API responses are never cached by the service worker. The app is installable from the browser with home-screen icons.
- **Durable real-time rooms** — authenticated WebSockets with polling recovery, message search, reconnect probes, and idempotent client requests.

Plus private chats, voice notes, family digests, a notification center, message retention and export/delete controls, and an operator admin console. See [docs/](docs/) for the full surface.

## Try the demo

To try it, run it locally (see Quick start) and register freely. A self-hosted production deployment can be set to invitation-only registration.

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

Run the whole stack with Docker (PostgreSQL, API, and web):

```bash
git clone https://github.com/kimiliu077/hearthroom.git
cd hearthroom
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000), register, and choose **Try a shared plan**. No `.env` file or API key is needed for the local demo: registration is open, demo mode is on, and agents default to a local Ollama model. If Ollama runs on your host machine, the API container reaches it at `host.docker.internal:11434` by default; set `OLLAMA_BASE_URL` in a `.env` file to point elsewhere. API documentation is available at [http://localhost:8000/docs](http://localhost:8000/docs).

> The Compose defaults are for local evaluation only (development secrets, open registration, demo mode). For a real deployment, copy `.env.example` to `.env`, set production secrets, and follow the [VPS deployment guide](docs/deployment.md).

<details>
<summary>Run without Docker (Python 3.11+, uv, Node 22+)</summary>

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

Open [http://localhost:3000](http://localhost:3000), register, and choose **Try a shared plan**.

</details>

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

Every push to `main` must pass the backend, frontend, and security checks (including migration, container, and browser E2E steps) before GitHub Actions deploys it through a dedicated, host-key-pinned SSH credential. Daily validated backups, isolated restore drills, five-minute local health checks, and an hourly external HTTPS check cover the first production operations loop.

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

Hearthroom is licensed under the [Apache License 2.0](LICENSE).
