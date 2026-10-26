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
- HttpOnly cookie sessions in the browser; bearer tokens are returned for non-browser API clients but are not persisted by the web app. Legacy local-storage credentials are removed at startup.
- Account export and password-confirmed account deletion, including removal of provider credentials and uploaded files.
- Cloud-agent privacy notice in the UI so participants know when room context may leave the server.
- The PWA service worker excludes authenticated/private API paths from its cache. Offline text drafts are kept only in the current browser's local storage and are sent after connectivity returns; voice uploads are not queued offline.
- Voice transcription is browser-provided and may be processed by the browser/platform vendor. Participants should be informed before recording sensitive conversations.
- Noise reduction is an explicit user action, is restricted to the member's room context, and processes at most the latest 25 messages with the existing daily AI quota and output cap.
- Pins require the room owner; saved messages are scoped to the authenticated user; forwarding is restricted to the current room and does not copy the original attachment; image previews use the existing authenticated attachment endpoint.
- In-app notifications are created only for active room members, contain a bounded text preview, and can only be read or marked read by their recipient.
- Role changes require the room owner and cannot change the owner role. Read receipts require active room membership and return only message IDs, never a user's reading timestamp or identity.
- WebSocket handshakes enforce the configured Origin allowlist, bound the first frame and connection message size, and close a removed member's live socket without revoking unrelated sessions.
- Browser auth responses use an explicit public user shape and never serialize password hashes or session-version fields.
- Account deletion removes the departing user's direct messages and attachments while preserving the other participant's own messages under an inert “Deleted user” counterpart. Retained shared records are anonymized, and a remaining room member is promoted when the departing user was owner.
- Production edge policy includes a scoped CSP (with inline Next.js bootstrap allowed until nonce middleware is added), request-body cap, no-store API responses, and microphone access only from the app origin. Development Compose ports bind to loopback.

Tests cover private/cross-group leakage, removed-member/session revocation, unauthorized agent context, prompt-injection attempts, concurrent duplicate approval, persistence, reconnection, and provider failure.

Personal and group memory are scoped server-side by owner, room, agent grant, expiry,
validity, and revocation. An agent-private memory additionally requires the same
agent and room, so a private memory cannot be retrieved merely by reusing an agent
ID in another room. Export and deletion endpoints use the authenticated account,
not a client-supplied user ID.

## Audit follow-up

The 2026-10-25 source review confirmed and fixed browser-persisted bearer tokens,
cross-site WebSocket acceptance,
over-broad room removal, internal auth-field disclosure, cross-participant direct
message deletion, unbounded high-risk fields, notification CORS, and edge-policy
gaps. Regression tests cover these boundaries. One product-policy risk remains:
when a room owner attaches a cloud Agent, other room members can consume that
owner-supplied provider credential. Attachment is owner-only, calls are attributed
to the requesting member and rate-limited, but production still needs a durable
room-level spend ceiling and explicit owner-facing consent text.

Production evidence recorded on 2026-10-26 covers exact HTTPS/CORS configuration,
secure cookies, private database/Ollama ports, validated database and attachment
backups, an isolated 29-table restore drill, local health/backup/disk monitoring,
and an external HTTPS check. The execution checklist lives in
[the roadmap](roadmap.md).

## Provider data handling

The default production Ollama model runs on the CommonRoom VPS and does not send
prompts to a third-party model provider. A cloud provider is contacted only when
someone explicitly invokes or selects an Agent using that provider (including
one-message translation). The request may include the recent room transcript and
only memory that the API currently authorizes for that Agent. The UI must keep
this disclosure visible to room participants.

Cloud-provider retention, training, deletion, and regional-processing terms are
controlled by that provider and the account plan. Operators must review those
terms before enabling a cloud adapter, obtain participant consent, choose the
shortest available retention, and avoid cloud Agents for conversations whose
participants have not agreed. Revoking a memory prevents future retrieval but
cannot recall a prompt already transmitted. Removing an Agent or deleting its
credential stops future calls; it does not delete provider-side history.

## Remaining risks

The in-memory limiter/locks and WebSocket hub are single-process; a multi-replica deployment must move abuse controls and fan-out to a shared gateway/Redis/Postgres layer. Browser sessions use HttpOnly, Secure cookies in production with SameSite protection, while bearer headers remain supported for API clients. Provider data already transmitted cannot be recalled. MFA, password recovery, email verification, KMS-backed key rotation, attachment malware scanning, and formal penetration testing are still future hardening work. Uploads have a size/type guard, per-user quota, forced-download headers, and no active browser MIME types; deployments should still add an antivirus quarantine step before accepting untrusted public uploads. Full transcripts sent to providers may contain content beyond structured memory; deployments must obtain participant consent and configure retention. Do not expose the demo defaults publicly.
