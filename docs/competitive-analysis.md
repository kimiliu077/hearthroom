# Competitive analysis

Research snapshot: 2026-10-23. “Verified” means repository structure or source-linked project documentation was inspected; marketing/README-only claims are labeled. This was intentionally time-boxed.

| Project | Stack / focus | Humans + agents | Providers | Memory / permissions | Decisions | License / activity |
|---|---|---|---|---|---|---|
| [Cheers](https://github.com/haowei2000/Cheers) | Rust gateway, realtime Slack-style clients (README; repository has 2,889 commits) | README claims human/agent channels and external bots | External agents/ACP | README claims channel memory; fine-grained personal-vs-agent authorization not verified | No structured decision state verified | License file present; 9 stars, 12 issues at snapshot |
| [Hivemind](https://github.com/hivementality-ai/hivemind) | Rails + containerized agent workspaces | Team chat and 13 channels claimed | OpenAI, Gemini, Anthropic, Ollama and compatible APIs claimed | README documents extracted facts, files and vault encryption; group decision provenance not verified | No human approval state machine verified | AGPL-3.0; 686 commits |
| [OpenBot](https://github.com/regnull/openbot) | FastAPI, React/Electron, LangGraph actor inboxes | Shared threads; docs explicitly describe single trusted operator and no user accounts | Multiple bot backends | Per-bot LangMem; project warns there is no privilege separation | Human approval tools, not a group decision ledger | MIT; 311 commits |
| [Open WebUI](https://github.com/open-webui/open-webui) | Large self-hosted Python/Svelte AI interface | Multi-user chat UI; multi-human same-room behavior not verified | Ollama/OpenAI-compatible ecosystem | RAG/memory features; CommonRoom-style owner/group/agent scopes not verified | No structured group decision ledger verified | Repository license; ~19,602 commits / 156k stars |
| [LibreChat](https://github.com/LibreChat-AI/LibreChat) | Node/React multi-user AI chat | Secure multi-user auth and agents; shared live group rooms not verified | Broad OpenAI, Gemini, Anthropic, Vertex, AWS and compatible set | Agent/RAG memory capabilities; decision provenance not verified | No structured group approval ledger verified | MIT; active, 46k stars |
| [GRP](https://github.com/Group-Resolution-Protocol/grp) | TypeScript protocol, CLI, SDK, conformance and pure decision engine; no server in repo | Agent-oriented rooms; human clients possible via protocol | Runtime-independent | Private/unlisted/public rooms and receipts; not an end-user memory store | Strongest decision mechanisms, receipts and actions in comparison | Apache-2.0 code / CC-BY docs; 20 commits |
| [Voterpool](https://github.com/Voterpool/Voterpool) | Self-hosted C++ consensus layer | AI-agent consensus focus | Runtime-independent | Atomic votes, WAL and audit log are README claims | Purpose-built voting/consensus | Apache-2.0; 40 commits |

## Product choice

CommonRoom does not claim invention of AI group chat, shared memory, approvals, or structured decisions. Its focused differentiation is combining an ordinary multi-human messaging UX with server-enforced personal/group/agent memory scopes and a simple human-authoritative decision history. Unlike broad agent workbenches, it does not execute arbitrary tools. Unlike protocol/consensus projects, it supplies a complete messaging application. Unlike single-user bot teams, it treats separate human identities and removal as authorization events.

Relevant sources: [OpenBot architecture/security](https://github.com/regnull/openbot#trust-model--security), [GRP packages and server boundary](https://github.com/Group-Resolution-Protocol/grp#what-is-in-this-repository), [LibreChat repository](https://github.com/LibreChat-AI/LibreChat), [Open WebUI repository](https://github.com/open-webui/open-webui), and [Voterpool repository](https://github.com/Voterpool/Voterpool).

## Code-informed interaction choices

The local source snapshots were inspected at Cheers `326929`, Hivemind `538f67`, OpenBot `117536`, Open WebUI `91ea4e`, LibreChat `94ae8a`, GRP `a59bb2`, and Voterpool `7e3594`.

- Cheers' message surfaces informed reply/edit/delete, mentions, stopping generation, and explicit member management. CommonRoom keeps the first pass room-oriented and omits its broader forwarding, draft, and file workflows.
- Hivemind and LibreChat informed visible agent run state, stop/retry controls, explicit provider configuration, and bounded multi-agent invocation. CommonRoom avoids autonomous recursive turns.
- OpenBot's setup experience informed the one-click deterministic demo and useful default agents, while preserving CommonRoom's separate-user authorization model.
- Open WebUI informed the collapsible contextual side panel and room-level member/agent controls.
- GRP informed explicit decision lifecycle/history and replacement semantics. CommonRoom deliberately reserves approvals for humans.
- Voterpool informed idempotent state-changing requests and reconnect-safe incremental behavior; CommonRoom reconciles POST responses immediately and uses periodic refresh as a WebSocket recovery path.

These are product-pattern adaptations, not copied source or visual assets. Claims above describe inspected behavior only where the source snapshot supported them; broader capability claims remain labeled as README/documentation claims.
