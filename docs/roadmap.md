# Roadmap

## Completed

Authentication, group membership/invitations, persistent realtime chat with threads/replies, search/edit/delete with edit history, reactions, pin/save/forward controls, image previews, in-app notifications, family-friendly roles and read receipts, one-click shared memory, family events/reminders, notification preferences, mention autocomplete, bounded Agent summaries/suggestions/feedback, explicit conversation noise reduction, expiring message shares, family daily/weekly digests, browser voice notes with optional transcription and inline speed-controlled playback, offline-friendly PWA shell and local send queue, run stop/retry UI, mock/Ollama/OpenAI/Gemini/Claude/OpenAI-compatible/operator-hosted adapters, interactive agent administration, permission-aware GroupState, memory revocation UI, auditable decision workflows, action-item management, family quick votes, one-click demo bootstrap, bounded proactive Agent participation, responsive UI, mobile PWA manifest, migrations, backend/component/browser tests, Compose, CI, and a synthetic benchmark.

## Next priorities

1. Richer private-chat threads, attachment previews/quarantine scanning, and transactional notifications.
2. Provider-native streaming and cancellable HTTP requests with visible, durable usage budgets.
3. PostgreSQL FTS ranking, conflict-resolution UX, credential rotation, and multi-instance WebSocket fan-out.

Technical debt includes richer validation, pagination, refresh-token/cookie sessions, transactional outbox delivery, rate limits backed by shared storage, and formal accessibility testing.

## Deployment-gated security and reliability queue

Status: queued for staging validation after the first VPS deployment. The items below are
not claims of confirmed vulnerabilities; the first three are review leads from the
2026-10-25 source audit and must be reproduced in an isolated staging environment
before a severity is assigned. Do not use real family conversations or production
credentials for these checks.

### First staging pass

- [ ] `WEB.WEBSOCKET-CROSS-SITE-COOKIE`: verify that the WebSocket handshake rejects
  an untrusted `Origin` before accepting an ambient session cookie. Add an explicit
  allowlist check and regression test if the deployed edge/API permits a cross-site
  connection.
- [ ] `AI.OWNER-CREDENTIAL-DEPUTY`: verify the product policy for a group member
  invoking an attached Agent owned by another person. Use a mock provider and confirm
  that credential use, consent, billing attribution, and audit records match policy;
  then restrict invocation or add consent/owner controls if needed.
- [ ] `DATA.DELETE-COUSER-DIRECT-THREAD`: run a two-user deletion fixture and verify
  whether deleting one account removes the other participant's direct messages and
  attachments. Align the implementation with the documented retention policy, then
  add a regression test for the chosen behavior.
- [ ] Verify production invariants: HTTPS-only access, exact `CORS_ORIGINS`, secure
  cookie behavior, `ENVIRONMENT=production`, `DEMO_MODE=false`, non-default secrets,
  no public PostgreSQL/Ollama ports, and reviewed SSH host keys.

### Fix after validation

- [ ] Add password recovery, email verification, and optional MFA before inviting
  untrusted users.
- [ ] Move provider-key encryption to a KMS-backed key lifecycle with rotation and
  a tested re-encryption procedure.
- [ ] Quarantine and scan public uploads for malware before making them available;
  keep the current size/type/download-header protections.
- [ ] Replace process-local rate limits, run locks, and WebSocket fan-out with shared
  gateway/Redis/Postgres primitives before running multiple API replicas.
- [ ] Bound and meter direct-message, memory, Agent-field/instruction, decision, and
  action-item inputs; add durable usage budgets and provider request cancellation.
- [ ] Pin production images, including Ollama, to reviewed versions or digests and
  add dependency/image SBOM and vulnerability review to release checks.
- [ ] Document provider retention/consent, account deletion semantics, backup/restore,
  monitoring, alerting, and incident response; run a restore drill.
- [ ] Run the full backend, browser, Ollama, migration, and deployment smoke suites,
  then repeat the security audit and close each item with evidence before production
  rollout.

Audit record: `security-audit-skill` run `commonroom/run-1` on 2026-10-25. The
generated detailed report remains outside the repository; this queue records its
actionable findings without committing local audit artifacts or secrets.
