# Architecture

Hearthroom is a modular monolith. The browser calls a FastAPI REST API for durable commands/queries and an authenticated WebSocket for room events. SQLAlchemy maps the domain to PostgreSQL (SQLite is supported for development/tests). Provider calls execute behind adapters; only `GroupState.visible_to_agent` may assemble memory context.

## Domain and data flow

`User -> Membership -> Group -> Message` represents conversation. `GroupAgent` is both attachment and memory grant. `Memory` records ownership, scope, evidence, version, validity, expiry and revocation. `Decision`, `Approval`, and `DecisionHistory` preserve the state machine and provenance; `ActionItem` carries execution state. Protected changes append `AuditLog` rows.

A human message is committed before broadcast. Messages may reference an earlier message in the same room, while reactions, family events, notification preferences, feedback, and expiring single-message share links remain separate bounded records. `@mentions` resolve only active agents attached to that group. Room owners can additionally enable a bounded proactive mode per attached agent; the server enforces a durable cooldown, daily audit-backed budget, one-helper selection, and a 512-token proactive cap. For each invocation the server revalidates the requesting membership, retrieves no more than current authorized memory, invokes the adapter, persists the answer, and broadcasts it. Agent output can trigger at most one explicitly opt-in relay, never a recursive chain.

Authentication and product rate limits use database buckets. PostgreSQL advisory
transaction locks serialize each quota key across workers; SQLite uses a single
reentrant writer lock for local development. AI accounting reserves requests and
maximum output tokens per user and room before a provider call. The production
deployment intentionally runs one API replica because WebSocket fan-out and live
generation cancellation remain process-local.

## Authorization model

- Personal memory: owner only; never included merely because the owner belongs to a group.
- Group memory: active members and explicitly granted group agents only.
- Agent-private memory: only the named attached agent.
- Removed members are inactive and their session version is incremented.
- WebSocket authentication validates both the signed session and active membership before acceptance.

## Decision state machine

`PROPOSED -> DISCUSSING -> APPROVED` is derived from human approvals and the configured `all_humans` or `majority` policy. A replacement transaction sets the prior record to `SUPERSEDED`, links it to the new `PROPOSED` decision, and appends both histories. Unique approval keys make votes idempotent; conflicts are re-read after a concurrent insert.

## Tradeoffs

The single service makes authorization transactions and local development tractable. Process-local WebSockets and agent locks intentionally avoid distributed infrastructure; a multi-instance deployment needs Redis or Postgres notifications plus distributed cancellation. PostgreSQL full-text indexing is the next retrieval upgrade; embeddings are intentionally absent until evaluation demonstrates need.
