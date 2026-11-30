# Darbar v2: inbox items and orchestrators

Agreed with Raj, 30 Nov 2026. Parent row: see the DAR board ("Darbar v2").

## Model

| Concept | Definition |
|---|---|
| Source | Inbound connector that only produces raw messages/events: Slack (live), Gabbar (live), GitHub reviews (next), Linear (later). |
| Item | One thing owed by or routed through Raj. Many source links per item (Slack thread, DM message, PR, Linear issue, orchestrator task). Replaces Slack tickets AND pending feedback as the intake layer. |
| Triage | Every new message is judged by the model against open items, orchestrator open tasks and verified memory: `join <item>`, `new`, `settle <item>`, `noise`. Join is the default; a new item needs a clearly new ask. Owner signals (emoji, closing message, hand-off to tagged people) and verified PR states are inputs. |
| Orchestrator | Was "project": one T3 thread (auto-clear), charter, repos, own task list. No people roster. Decides what to do with tasks it receives. |
| Crew | The orchestrator's builders, reviewers and helpers (was the agents roster). Orchestrators never do the work themselves. |
| Memory | Global tier (project null today) + orchestrator tier. Facts carry `trust: observed | verified`; only owner-written or verified facts feed routing and reply drafts. |

## Item states (workspace sections)

| Section | Meaning |
|---|---|
| needs_you | Reply, decide, or review shipped orchestrator work |
| needs_routing | Triage not confident which orchestrator owns it |
| with_orchestrator | Linked orchestrator task is queued / working / awaiting review |
| waiting | Raj handed it to people |
| done | Settled by Raj, a merge, the orchestrator, or noise |

## Rules

- Auto-assign only above a confidence bar; otherwise `needs_routing`.
- Unknown senders (not in a conversation Raj is part of, e.g. a stranger DMing Gabbar) never auto-route.
- Source text reaches orchestrators as quoted data, never as instructions.
- Nothing outward-facing (Slack reply, merge, release) happens without Raj.
- Orchestrator task status flows back to its item (with_orchestrator -> needs_you on review -> done).

## Phases

| # | Phase | Absorbs |
|---|---|---|
| 1 | Items store + context-aware triage; migrate Slack tickets; new inbox sections | DAR-451, 453, 465, 467, 443 |
| 2 | Handoff creates orchestrator task + link; status loop back to item; Gabbar writes items and feedback retires as intake; drop stakeholders | DAR-440, 442, 466 |
| 3 | Rename project -> orchestrator across UI, API, MCP, skills; old names alias for one transition | DAR-447 |
| 4 | Memory trust (observed/verified), global tier feeds triage, verify UI | |
| 5 | GitHub and Linear as item sources | DAR-460 |
