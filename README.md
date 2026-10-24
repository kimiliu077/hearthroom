# CommonRoom

CommonRoom is a human-first collaboration room where multiple people and explicitly invoked AI agents share persistent conversations, permission-aware memory, decisions, and action items. The MVP is a modular monolith: a Next.js client, FastAPI/WebSocket API, PostgreSQL, and the reusable Python `GroupState` authorization boundary.

## Implemented MVP

- Email/password authentication with Argon2, signed sessions, and global session revocation.
- Persistent multi-human groups, membership removal, messages, authenticated WebSockets, and reconnection probes.
- First-class mock, Ollama, OpenAI, Gemini, Claude, OpenAI-compatible, and operator-hosted agents; encrypted user provider keys; explicit `@mention` invocation; four-agent fan-out cap and per-agent run lock.
- Personal, group, and agent-private memory with provenance fields, versioning, validity, expiry, revocation, idempotency, and server-side authorization.
- Proposed/discussing/approved/superseded decisions with human-only approvals, durable history, and linked action items.
- Responsive three-column web UI with room creation, invitations, agent setup, message search/reply/edit/delete, `@mention` autocomplete, streaming run cards, stop/retry controls, and deterministic no-cost demo agents.
- Interactive context panel for members, agent access, shared memory/revocation, decision proposal/approval/supersession, and action-item status.
- Alembic migration, Docker Compose, GitHub Actions, deterministic benchmark, and security-focused integration tests.

## Quick start

Requirements: Python 3.11+, [uv](https://docs.astral.sh/uv/), Node 22+, npm. Docker is optional.

```bash
cp .env.example .env
# For the fastest local demo, set DATABASE_URL=sqlite:///./commonroom.db
uv sync
uv run uvicorn commonroom.main:app --app-dir services/api --reload
```

In another terminal:

```bash
cd apps/web
npm install
npm run dev
```

Open http://localhost:3000. Register, then choose **Try interactive demo** to create a ready-to-use room with Planner and Critic agents, a shared memory, a proposed decision, and an action item. API documentation is at http://localhost:8000/docs. For PostgreSQL, generate strong secrets in `.env`, then run `docker compose up --build`.

## Reproducible two-human/two-agent demo

Register Alice and Bob in separate browser profiles. Alice chooses **Try interactive demo**, clicks **Invite**, and enters Bob's registered email. Both people can now post; `@Planner propose an option` and `@Critic review it` yield deterministic agent messages. The right panel directly supports creating/revoking group memory, proposing/approving/replacing decisions, and creating/updating action items. Alice can also add a real or mock agent from the People tab.

Cloud-provider agents use `POST /agents` with `provider` set to `openai`, `gemini`, or `anthropic`, the provider's official model ID, and an API key. Keys are encrypted at rest and never returned intentionally; consumer chatbot subscriptions generally do not imply API credit. Authorized group context is transmitted to that provider only when a user explicitly mentions the agent.

For no per-token provider bill, install [Ollama](https://ollama.com), run `ollama pull qwen3:1.7b`, and choose **Ollama (free, on this computer)** when adding an agent. Set `OLLAMA_BASE_URL` if Ollama is not at `http://127.0.0.1:11434`. Cloud choices support OpenAI, Gemini, and Anthropic user API keys. `OPENAI_COMPATIBLE_BASE_URL` enables a deployment-wide compatible endpoint while each user supplies their own key.

Future hosted deployments can set `HOSTED_MODEL_BASE_URL` and `HOSTED_MODEL_API_KEY` to expose **CommonRoom hosted model**. The operator credential remains server-side and users never receive it. The operator is responsible for quotas, abuse controls, capacity, privacy disclosures, and inference costs; the option is rejected unless configured.

## Verification

```bash
uv run pytest -q
uv run alembic -c services/api/alembic.ini upgrade head
uv run python benchmarks/group-memory/evaluate.py
cd apps/web && npm run build
cd apps/web && npm test -- --run
cd apps/web && npm run test:e2e
```

See [architecture](docs/architecture.md), [security](docs/security.md), [competitive analysis](docs/competitive-analysis.md), and [roadmap](docs/roadmap.md).

## Known limitations

This is an MVP, not a production security certification. It uses process-local WebSocket fan-out/run state with polling recovery, and its apparent streaming splits a completed provider response rather than consuming provider-native deltas. Cancellation stops local rendering but cannot yet abort an in-flight provider HTTP request. Invitations require an already registered email. Direct messages, unread counts, file uploads, notifications, password recovery/email verification, credential rotation, Redis fan-out, pagination, and threaded conversations remain future work. Docker configuration is provided but was not executed on the original development host because Docker was unavailable.

## License recommendation

Apache-2.0 is recommended for a future public release: it is permissive, includes an explicit patent grant, and is friendly to framework adoption. The repository is currently private; no license grant is implied until a `LICENSE` file is deliberately added by the owner.
