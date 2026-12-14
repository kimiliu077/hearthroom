# Security and threat model

## Assets and boundaries

Private messages, personal/group memory, identity, decisions, provider credentials, and attachments are sensitive. The API—not the UI—is the authorization boundary. External AI providers are separate processors: explicit agent invocation can transmit recent room messages plus memory that agent is currently allowed to read. Private messages and attachments are checked against their participants or room membership before access.

## Implemented controls

- Argon2 password hashing; expiring HS256 sessions; token-version revocation.
- Email verification and password reset use purpose-bound, short-lived, single-use random tokens; only SHA-256 token hashes are stored, and password reset revokes every existing session.
- New accounts record acceptance of the current Terms and Privacy Policy. Public legal pages describe data processing and deletion semantics without claiming end-to-end encryption.
- Administrator access is an exact email allowlist supplied only through the deployment environment. Admin APIs expose bounded operational views and never serialize password hashes, session versions, provider credentials, raw reset tokens, or raw client IP addresses.
- Failed logins, verification/reset activity, and authentication throttling create pseudonymous security events using keyed, irreversible subject/client fingerprints.
- Active membership checks on every group route and WebSocket handshake.
- Centralized `GroupState` retrieval with group, owner, agent-grant, expiry, validity, and revocation filtering.
- Fernet authenticated encryption of provider keys using a deployment secret.
- Human identity is required for approvals; agent messages cannot approve decisions.
- Unique keys and retry handling for idempotent messages, memories, memberships, and approvals.
- Agent replies are data, never authority: they cannot mutate permissions or approve decisions. Optional Agent-to-Agent relay is one hop only and requires an explicit room-owner setting.
- Safe provider errors, bounded fan-out, per-agent run lock, proactive cooldown/daily budgets, output caps, and audit records.
- PostgreSQL-backed authentication/message/upload/invitation/WebSocket limits and per-user/per-room AI request budgets. Room token reservations are durable and serialized with PostgreSQL advisory locks.
- Invitation-only production registration after the bootstrap owner. Invitation secrets are random, hashed at rest, email-bound, single-use, expiring, owner-listable, and revocable.
- Fresh production databases bind the bootstrap owner to both `BOOTSTRAP_ADMIN_EMAIL` and a high-entropy `BOOTSTRAP_ADMIN_TOKEN`; existing accounts must explicitly accept room invitations.
- Unsafe cookie-authenticated requests require an exact trusted Origin; bearer API clients may omit Origin. Login and registration still reject an explicitly foreign Origin.
- Share links store only a SHA-256 token hash, expire by default, expose one message rather than a room, and can be revoked by their creator or room owner. A share URL is a bearer capability and should be treated like a password.
- HttpOnly cookie sessions in the browser; bearer tokens are returned for non-browser API clients but are not persisted by the web app. Legacy local-storage credentials are removed at startup.
- Rate-limited account export and password-confirmed account deletion, including removal of provider credentials and uploaded files.
- Owner-controlled room retention and deletion. Daily maintenance removes expired messages, orphaned files, expired invitation/rate-limit records, and old AI-accounting buckets.
- Agent-private memory is requester-owned: a shared room invocation never loads another member's agent-private memory. Provider context is capped and input/output estimates both count toward the room AI budget.
- Production uploads are streamed to an internal ClamAV daemon and rejected if the scanner is unavailable or does not return a clean result.
- Daily and pre-deployment database/upload backups run as a non-login service account. Database dumps are restored into an isolated database, upload archives are integrity-listed, and both are encrypted and signed before plaintext removal and independently checked for age and signature.
- Cloud-agent privacy notice in the UI so participants know when room context may leave the server.
- The PWA service worker excludes authenticated/private API paths from its cache. Offline text drafts are kept only in the current browser's local storage and are sent after connectivity returns; voice uploads are not queued offline.
- Voice transcription is browser-provided and may be processed by the browser/platform vendor. Participants should be informed before recording sensitive conversations.
- Noise reduction is an explicit user action, is restricted to the member's room context, and processes at most the latest 25 messages with the existing daily AI quota and output cap.
- Pins require the room owner; saved messages are scoped to the authenticated user; forwarding is restricted to the current room and does not copy the original attachment; image previews use the existing authenticated attachment endpoint.
- In-app notifications are created only for active room members, contain a bounded text preview, and can only be read or marked read by their recipient.
- Role changes require the room owner and cannot change the owner role. Read receipts require active room membership and return only message IDs, never a user's reading timestamp or identity.
- WebSocket handshakes enforce the configured Origin allowlist, bound the first frame and connection message size, and close a removed member's live socket without revoking unrelated sessions. Long-running AI work revalidates the requester session, active membership, and active Agent attachment before publishing; revocation also cancels matching local tasks.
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
owner-supplied provider credential. Attachment is owner-only, calls are attributed,
and durable room request/token ceilings now cap usage, but a future billing UI
should attribute exact provider cost per member.

Source controls and the production verification checklist cover exact HTTPS/CORS
configuration, secure cookies, private database/Ollama ports, validated database
and attachment backups, local health/backup/disk monitoring, and an external
HTTPS check. These are deployment-state claims only after the host audit and
restore drill pass on the current release. The execution checklist lives in
[the roadmap](roadmap.md).

## Provider data handling

The default production Ollama model runs on the Hearthroom VPS and does not send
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

The optional `chatgpt_subscription` adapter has a separate credential table and
never reads an Agent API-key field. Access, refresh, ID, identity-subject, and
account-label values are encrypted with the deployment credential key and bound
to one Hearthroom user. Agent execution resolves only the connection owned by
that Agent's `owner_id`; a room member who mentions the Agent cannot substitute
their own or another user's token. OAuth import uses a random, hashed,
single-use, ten-minute capability over HTTPS, and both the local helper and API
validate the signed ID token. Refresh-token rotation is committed atomically;
terminal refresh errors clear usable secrets and require reconnection. The
provider never falls back to an API key. See
[ChatGPT Subscription OAuth](chatgpt-subscription.md) for the preview eligibility
and local-loopback boundary.

## Remaining risks

The WebSocket hub and active generation/cancellation map are process-local; keep
one API replica until fan-out and cancellation move to shared infrastructure.
Browser sessions use HttpOnly, Secure cookies in production with SameSite
protection, while bearer headers remain supported for API clients. Provider data
already transmitted cannot be recalled. MFA, KMS-backed key rotation, exact provider-cost metering, and an
independent penetration test remain future hardening. The deployment user needs
Docker access and is therefore highly privileged on the single host even though
backup keys are owned by a separate non-login service account; protect and rotate
that SSH key as a root-equivalent credential. ClamAV reduces common
malware risk but is not a sandbox and cannot guarantee a file is harmless. Local
encrypted backups are not disaster recovery unless ciphertext and the key are
stored separately off the VPS. Do not expose development/demo defaults publicly.
