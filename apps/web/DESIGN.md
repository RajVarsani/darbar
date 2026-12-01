# Darbar web app: the workspace (DAR-478)

Plan: `/private/tmp/darbar-pm/merged.md` (Claude + Codex PM specs, decisions taken). React + Vite at `/app`,
local only. Share links stay on `/p/:capId` (server `web/board.html`), the only place kanban remains.

| Surface | Route | What it is |
|---|---|---|
| Desk | `/` (`/desk`, `/inbox` redirect) | List + reading pane. Needs you (agent asks, then items whose turn is Raj's), then Needs routing. Plain views: With orchestrators, Waiting on people, Done. Search. Row title is triage `why` as the ask, never raw Slack text. `?item=` deep link |
| Orchestrator | `/o/:prefix` | Header (name, prefix, context %, T3, Settings). Now-line, asks waiting on Raj, open tasks as a flat list grouped by status (backlog and done folded), task detail in the same pane (`?task=`), plain newest-first log. Config behind `,` |
| Memory | `/memory` | Reached by `g m` and ⌘K only |

| Navigation | |
|---|---|
| Rail | Thin, hideable: Desk (count badge) and `PREFIX · now-line` per orchestrator, a mark when it has an open ask. No top pills, no Boards dropdown |
| ⌘K | Places, orchestrators, desk items, open tasks, memory facts |
| Health | One red line only when a service is down |
| Theme | Follows system light/dark; one palette (neutral blue); no appearance menu |
| Phone | One pane at a time; Back restores the selected row; rail is a drawer |

| Keys | |
|---|---|
| Anywhere | ⌘K, `g d`, `g o` (orchestrator switcher), `g m`, `?` |
| Desk | `j/k`, Enter, `r` reply draft (copy + open Slack) or answer an ask, `s` send to orchestrator, `w` waiting on, `e` done/reopen, `z` undo, `o` open source, `t` open T3, `/` search, `1-4` views, Esc back |
| Orchestrator | `j/k`, Enter open task, `t` T3, `,` settings, Esc back |

DAR-483 fields (`turn`, `turnWhy`, `waitingOn`, `asks`, task `ask` and `now`) render only when the server sends them;
on an older server the Desk falls back to stored `state`.

Visual: HeroUI v3 primitives, three-layer tokens, hairline dividers instead of cards, regular weight, no counts
except small inline badges. Motion from `lib/motion/spec.ts`: opacity, translate and position only, never scale;
reduced motion keeps fades only.
