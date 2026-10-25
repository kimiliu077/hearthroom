# Security and threat model

## Assets and boundaries

Private messages, personal/group memory, identity, decisions, provider credentials, and attachments are sensitive. The API—not the UI—is the authorization boundary. External AI providers are separate processors: explicit agent invocation can transmit recent room messages plus memory that agent is currently allowed to read. Private messages and attachments are checked against their participants or room membership before access.

## Implemented controls

- Argon2 password hashing; expiring HS256 sessions; token-version revocation.
- Active membership checks on every group route and WebSocket handshake.
- Centralized `GroupState` retrieval with group, owner, agent-grant, expiry, validity, and revocation filtering.
- Fernet authenticated encryption of provider keys using a deployment secret.
- Human identity is required for approvals; agent messages cannot approve decisions.
- Unique keys and retry handling for idempotent messages, memories, memberships, and approvals.
- Agent replies are data, never authority: they cannot invoke agents, mutate permissions, or approve decisions.
- Safe provider errors, bounded fan-out, per-agent run lock, output caps, and audit records.

Tests cover private/cross-group leakage, removed-member/session revocation, unauthorized agent context, prompt-injection attempts, concurrent duplicate approval, persistence, reconnection, and provider failure.

## Remaining risks

The in-memory limiter/locks and WebSocket hub are single-process; a multi-replica deployment must move abuse controls and fan-out to a shared gateway/Redis/Postgres layer. Browser sessions use HttpOnly, Secure cookies in production with SameSite protection, while bearer headers remain supported for API clients. Provider data already transmitted cannot be recalled. MFA, password recovery, email verification, KMS-backed key rotation, attachment malware scanning, and formal penetration testing are still future hardening work. Uploads have a size/type guard, per-user quota, forced-download headers, and no active browser MIME types; deployments should still add an antivirus quarantine step before accepting untrusted public uploads. Full transcripts sent to providers may contain content beyond structured memory; deployments must obtain participant consent and configure retention. Do not expose the demo defaults publicly.
