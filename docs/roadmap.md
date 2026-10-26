# Roadmap

## Completed

Authentication, group membership/invitations, persistent realtime chat with threads/replies, search/edit/delete with edit history, reactions, pin/save/forward controls, image previews, in-app notifications, family-friendly roles and read receipts, one-click shared memory, family events/reminders, notification preferences, mention autocomplete, bounded Agent summaries/suggestions/feedback, explicit conversation noise reduction, expiring message shares, family daily/weekly digests, browser voice notes with optional transcription and inline speed-controlled playback, offline-friendly PWA shell and local send queue, run stop/retry UI, mock/Ollama/OpenAI/Gemini/Claude/OpenAI-compatible/operator-hosted adapters, interactive agent administration, permission-aware GroupState, memory revocation UI, auditable decision workflows, action-item management, family quick votes, one-click demo bootstrap, bounded proactive Agent participation, responsive UI, mobile PWA manifest, migrations, backend/component/browser tests, Compose, CI, automatic production deployment, HTTPS, and a synthetic benchmark.

## Next priorities

1. Richer private-chat threads, attachment previews/quarantine scanning, and transactional notifications.
2. Provider-native streaming and cancellable HTTP requests with visible, durable usage budgets.
3. PostgreSQL FTS ranking, conflict-resolution UX, credential rotation, and multi-instance WebSocket fan-out.

Technical debt includes richer validation, pagination, refresh-token/cookie sessions, transactional outbox delivery, rate limits backed by shared storage, and formal accessibility testing.

## Deployment-gated security and reliability queue

Status: source-review defects were fixed on 2026-10-25. The remaining items require
an isolated staging deployment; do not use real family conversations or production
provider credentials for these checks.

### First staging pass

- [x] `WEB.WEBSOCKET-CROSS-SITE-COOKIE`: the API now rejects an untrusted Origin,
  bounds the first frame, and has a regression test.
- [ ] `AI.OWNER-CREDENTIAL-DEPUTY`: validate the production policy for a group member
  invoking an attached Agent owned by another person. Use a mock provider and confirm
  owner consent language, a durable room spend ceiling, billing attribution, and
  audit visibility before cloud keys are used by invited members.
- [x] `DATA.DELETE-COUSER-DIRECT-THREAD`: account deletion removes only the departing
  user's direct messages/files and preserves the other participant's messages under
  an inert deleted-user identity; a two-user regression test covers this behavior.
- [x] Verify production invariants: HTTPS-only access, exact `CORS_ORIGINS`, secure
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
- [x] Bound direct-message, memory, Agent-field/instruction, decision, action-item,
  WebSocket, and edge request inputs.
- [ ] Add durable room-level provider usage budgets and request cancellation.
- [ ] Pin production images, including Ollama, to reviewed versions or digests and
  add dependency/image SBOM and vulnerability review to release checks.
- [x] Document provider retention/consent, account deletion semantics, backup/restore,
  monitoring, alerting, and incident response; run a restore drill.
- [x] Run the full backend, browser, Ollama, migration, and deployment smoke suites,
  then repeat the security audit and close each item with evidence before production
  rollout.

Audit record: `security-audit-skill` run `commonroom/run-1` on 2026-10-25. The
generated detailed report remains outside the repository; this queue records its
actionable findings without committing local audit artifacts or secrets.
