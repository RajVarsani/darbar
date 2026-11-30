# Darbar web app (DAR-475)

React + Vite rebuild of `/`, `/inbox` and the local board, served at `/app`. The inbox is called
Desk in this app (`/app/desk`; `/app` and `/app/inbox` redirect there); server API routes keep
the `inbox` name until DAR-476. The old pages stay
until parity; `/p/:capId` share links keep serving `apps/server/web/board.html`.

## Who and what (jobs to be done)

One power user (Raj) on a 1440 to 1920px desktop, keyboard first, many times a day.

| Job | Primary flow | Must be above the fold |
|---|---|---|
| Clear what is owed by me | Desk: `j/k` through Needs you, read the thread, `e` done, `s` send to an orchestrator with a note, `r` draft a reply, copy and open Slack | Section counts, the list, the selected item's messages and actions |
| Know what each orchestrator is doing | Console: one row per orchestrator with open work by status, review load, inbox items it owes me, T3 context, recent activity | Every active orchestrator, system health |
| Act on a task | Board: kanban by status, open a card, change status, read notes, review lanes, feedback | Committed columns (todo to blocked), selected task detail |
| Keep memory honest | Memory: observed facts first with Verify / Dismiss, then verified facts by type and scope | Review queue, filters |

## Real data volumes (live API, 30 Nov 2026)

| Data | Volume | Design consequence |
|---|---|---|
| Desk items | 135 (8 needs_you, 1 needs_routing, 3 waiting, 123 done) | Sections as tabs with counts, Needs you default; Done is a long tail |
| Item title / summary | avg 178, max 300 chars | List rows clamp title to one line, summary to one line; detail shows full |
| Messages per item | up to 30 | Detail is a scrolling message log, newest at the bottom |
| Sources | Slack 137, Linear 2; up to 5 per item | Source chips in the detail header; split needs a source picker |
| Orchestrators | 15 (7 with T3 threads, 9 Linear-linked, several with 0 tasks) | Console sorts active first; idle ones fold into a quiet group |
| Open tasks across all | 27 | Console dot-matrix: one dot per open task, coloured by status |
| Tasks per board | up to 630 (SHOP), DAR 429 with 156 review rows | Backlog and Done fold to rails; review rows render as pips, never cards |
| Task title | avg 75, max 191 | Cards clamp to 2 lines |
| T3 threads (ctxwatch) | 12 with context % | Context meter per orchestrator, 10-dot row |
| Memory nodes | 140 verified, 0 observed | Review queue has a real empty state |
| Services | 8 (server, mongo, gabbar, ctxwatch, proxy, tunnel, watchdog, backup) | Sidebar footer health strip, console health list |

## Feature inventory carried over

Desk (was `inbox.html`): 5 sections, source filter (all / DMs / threads), search, orchestrator filter,
Slack mrkdwn rendering with names, mark done / reopen with 8s undo, link to orchestrator + task,
send to orchestrator with note, reply draft (source, outcome resolved/rejected/needs_clarification,
text) then copy + open Slack, merge into item, split a source out, `?item=` deep link.

Console (`home.html`): orchestrators with counts, archived, order, system health, ctxwatch threads.

Board (`board.html`): tabs Board / List / Feedback / Memory / Activity, review-lane chips with open
counts, kanban with folded Backlog and Done rails, review pips, dispatched badge with age, blocker,
subtasks, task drawer, feedback rows, event log, live SSE refresh.

## Visual system (v3, after the zentra reference)

- Read: calm, near-monochrome analytics tool. Flat soft grey canvas, near-white cards with a 1px
  hairline border, a faint top highlight and a barely-there shadow, 40px squircle corners.
- Navigation: horizontal top nav, text items, the active one a black rounded pill with an inner
  shadow. Board switcher, service health and appearance sit on the right.
- Type: Inter with optical sizing, regular weight almost everywhere. Page titles 56px, card titles
  22px, metric numerals 36px, hero numerals 72 to 96px. Tabular figures only where numbers align.
- Colour: monochrome UI; one blue for data, green and pink only inside charts, red only for
  blocked. Unfocused metric values grey, the focused value black.
- Data viz: metric columns with thin dividers (desk sections, board statuses, memory counts),
  hatched blue bars with capsule markers, a soft glow behind the focused column, pill tooltips
  with separators, hatched horizontal capsules, green dot-matrix with a dark peak column.
- One soft gradient tile per screen at most (Overview: services). The desk search well is the
  one accented surface on the Desk.
- Tokens: primitive (palettes + scale) -> semantic (roles, app) -> component. Default palette
  "Neutral blue"; the ten earlier palettes stay selectable. Light, dark and system.
- Motion: opacity and transform only, panel and list transitions, nothing moves on its own.

## Keyboard

| Scope | Keys |
|---|---|
| Global | `g d` Desk, `g o` Orchestrators, `g m` Memory, `/` search, `?` shortcuts |
| Desk | `j/k` move, `enter` focus detail, `e` done / reopen, `z` undo, `s` send, `r` reply, `m` merge, `1-5` sections, `esc` close |
| Board | `j/k` move in column, `enter` open, `1-5` tabs, `esc` close |

## Boundaries

`/app` is local only (403 on any forwarded request, same rule as `/inbox`), and the proxy does not
list it as public. Share links stay on `/p/:capId` and `/api/p/:capId`, so a capability link never
reaches the desk or memory.
