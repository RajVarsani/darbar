# @darbar/server

Hono API + SSE + boards. The ONLY process that touches Mongo or posts Slack replies.

- `src/server.ts` — Bun.serve on `config.bindHost:config.port` (loopback). Serves
  `web/board.html` at `/p/:capId` (read per request, no restart for UI edits) and
  Slack-pulled files at `/files/:name` (non-image forced to download: XSS guard).
- `src/api.ts` — all routes. Body parsing via `readBody` + `str/strOrNull/strArr`
  guards; NEVER pass raw body values into Mongo operators. Feedback PATCH sends the
  in-thread Slack reply and logs failures as events.
- `src/sse.ts` — subscriber registry; `emit(capId, …)` after every mutation.
- `web/board.html` — single-file cypherpunk board (lime/ink/beige, JetBrains Mono).
  Every interpolation goes through `esc()`; attachment URLs through `safeUrl()`.

## Slack inbox (DAR-436)

`src/slack-inbox.ts` + `web/inbox.html` at `/inbox`: the owner's Slack conversations as tickets
(`slack_threads`, one per `${channel}:${threadTs}` or `${channel}:dm`). READ-ONLY against Slack:
never post, react or mark read. Off without `SLACK_USER_TOKEN`. One sequential loop under a
sliding-window ceiling (`SLACK_INBOX_CALLS_PER_MIN`, 429 honours Retry-After). With `search:read`
(exact scope; `search:read.private` is not it) channel threads come from `search.messages`
(from:me, to:me, owner mention; cursors in `slack_inbox_meta`); DMs and the PR review channel
are always read with `conversations.history` (cursors in `slack_inbox_cursors`). Without it,
every conversation the owner is in rotates. Watermarks only move over what was read: history
passes resume below the oldest message reached (`passFloor`), search falls back to an ascending walk
from its watermark when the new hits outrun its pages, replies are fetched after the ticket's
`lastTs` and an unfinished refresh rotates first next cycle. Gone/unreadable threads get `gone` and
leave the rotation. The sync never writes `project`/`projectSource`/`taskRef`; feedback attribution is
a separate update filtered on `projectSource != 'manual'`, and clearing a project resets the source to
automatic. State (`needs_reply|waiting|done`) is derived by `ticketState()`, never stored.
`/inbox`, `GET /api/slack-inbox`, `PATCH /api/slack-inbox/:id` are local only (403 on
`x-forwarded-host`).

Statuses and types come from `@darbar/core`; add new ones there first.
