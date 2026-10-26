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
- Agent replies are data, never authority: they cannot mutate permissions or approve decisions. Optional Agent-to-Agent relay is one hop only and requires an explicit room-owner setting.
- Safe provider errors, bounded fan-out, per-agent run lock, proactive cooldown/daily budgets, output caps, and audit records.
- Share links store only a SHA-256 token hash, expire by default, expose one message rather than a room, and can be revoked by their creator or room owner. A share URL is a bearer capability and should be treated like a password.
- HttpOnly cookie sessions in the browser, with bearer tokens retained only for API clients.
- Account export and password-confirmed account deletion, including removal of provider credentials and uploaded files.
- Cloud-agent privacy notice in the UI so participants know when room context may leave the server.
- The PWA service worker excludes authenticated/private API paths from its cache. Offline text drafts are kept only in the current browser's local storage and are sent after connectivity returns; voice uploads are not queued offline.
- Voice transcription is browser-provided and may be processed by the browser/platform vendor. Participants should be informed before recording sensitive conversations.
- Noise reduction is an explicit user action, is restricted to the member's room context, and processes at most the latest 25 messages with the existing daily AI quota and output cap.
- Pins require the room owner; saved messages are scoped to the authenticated user; forwarding is restricted to the current room and does not copy the original attachment; image previews use the existing authenticated attachment endpoint.
- In-app notifications are created only for active room members, contain a bounded text preview, and can only be read or marked read by their recipient.
- Role changes require the room owner and cannot change the owner role. Read receipts require active room membership and return only message IDs, never a user's reading timestamp or identity.

Tests cover private/cross-group leakage, removed-member/session revocation, unauthorized agent context, prompt-injection attempts, concurrent duplicate approval, persistence, reconnection, and provider failure.

Personal and group memory are scoped server-side by owner, room, agent grant, expiry,
validity, and revocation. An agent-private memory additionally requires the same
agent and room, so a private memory cannot be retrieved merely by reusing an agent
ID in another room. Export and deletion endpoints use the authenticated account,
not a client-supplied user ID.

## Deployment-gated audit follow-ups

The 2026-10-25 `security-audit-skill` source review recorded three unresolved leads.
They are not confirmed vulnerabilities and have no severity until reproduced against
an isolated staging deployment with mock providers and synthetic users:

1. `WEB.WEBSOCKET-CROSS-SITE-COOKIE` — validate that an untrusted WebSocket
   `Origin` is rejected before a cookie-authenticated connection is accepted.
2. `AI.OWNER-CREDENTIAL-DEPUTY` — validate the consent, billing, and audit policy
   when a member invokes an Agent whose encrypted provider credential belongs to
   another user.
3. `DATA.DELETE-COUSER-DIRECT-THREAD` — validate whether account deletion removes
   direct-thread messages or attachments belonging to the remaining participant,
   and align the result with the documented retention policy.

After deployment, reproduce each lead, record evidence, implement the required fix,
add a regression test, and repeat the audit. The same deployment gate applies to
the existing hardening backlog below: password recovery/email verification/MFA,
KMS-backed credential rotation, upload quarantine scanning, shared multi-replica
rate limits and WebSocket fan-out, bounded usage budgets, pinned production images,
provider retention/consent, backup/restore, monitoring, and incident response.
The execution checklist lives in [the roadmap](roadmap.md).

## Remaining risks

The in-memory limiter/locks and WebSocket hub are single-process; a multi-replica deployment must move abuse controls and fan-out to a shared gateway/Redis/Postgres layer. Browser sessions use HttpOnly, Secure cookies in production with SameSite protection, while bearer headers remain supported for API clients. Provider data already transmitted cannot be recalled. MFA, password recovery, email verification, KMS-backed key rotation, attachment malware scanning, and formal penetration testing are still future hardening work. Uploads have a size/type guard, per-user quota, forced-download headers, and no active browser MIME types; deployments should still add an antivirus quarantine step before accepting untrusted public uploads. Full transcripts sent to providers may contain content beyond structured memory; deployments must obtain participant consent and configure retention. Do not expose the demo defaults publicly.
