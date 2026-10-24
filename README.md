# CommonRoom

CommonRoom is a human-first collaboration room where multiple people and explicitly invoked AI agents share persistent conversations, permission-aware memory, decisions, and action items. The MVP is a modular monolith: a Next.js client, FastAPI/WebSocket API, PostgreSQL, and the reusable Python `GroupState` authorization boundary.

## Implemented MVP

- Email/password authentication with Argon2, signed sessions, and global session revocation.
- Persistent multi-human groups, membership removal, messages, authenticated WebSockets, and reconnection probes.
- First-class mock, OpenAI, and Gemini agents; encrypted provider keys; explicit `@mention` invocation; four-agent fan-out cap and per-agent run lock.
- Personal, group, and agent-private memory with provenance fields, versioning, validity, expiry, revocation, idempotency, and server-side authorization.
- Proposed/discussing/approved/superseded decisions with human-only approvals, durable history, and linked action items.
- Responsive three-column web UI and deterministic no-cost demo agents.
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

Open http://localhost:3000. API documentation is at http://localhost:8000/docs. For PostgreSQL, generate strong secrets in `.env`, then run `docker compose up --build`.

## Reproducible two-human/two-agent demo

Register Alice and Bob in separate browser profiles. Alice creates a group, then use `/docs` to call `POST /groups/{id}/members` with Bob's email. Alice creates and attaches two `mock` agents named `Planner` and `Critic`. Both people can now post; `@Planner propose an option` and `@Critic review it` yield deterministic agent messages. Use the documented endpoints to create a group memory, propose/approve/supersede a decision, add an action, then `DELETE /memories/{id}` and verify it disappears from context.

Provider agents use `POST /agents` with `provider` set to `openai` or `gemini`, the provider's official model ID, and an API key. Keys are encrypted at rest and never returned intentionally; a ChatGPT or Gemini consumer subscription does not imply API credit. Authorized group context is transmitted to that provider only when a user explicitly mentions the agent.

## Verification

```bash
uv run pytest -q
uv run alembic -c services/api/alembic.ini upgrade head
uv run python benchmarks/group-memory/evaluate.py
cd apps/web && npm run build
```

See [architecture](docs/architecture.md), [security](docs/security.md), [competitive analysis](docs/competitive-analysis.md), and [roadmap](docs/roadmap.md).

## Known limitations

This is an MVP, not a production security certification. It uses process-local WebSocket fan-out/rate state, does not stream provider-native deltas, and cancellation cannot yet abort an in-flight provider HTTP request. Invitations require an already registered email. Credential rotation, password reset/email verification, Redis fan-out, file uploads, and a full browser E2E suite remain future work. Docker configuration is provided but was not executed on the original development host because Docker was unavailable.

## License recommendation

Apache-2.0 is recommended for a future public release: it is permissive, includes an explicit patent grant, and is friendly to framework adoption. The repository is currently private; no license grant is implied until a `LICENSE` file is deliberately added by the owner.
