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

DMs and group DMs keep one conversation ticket. Triage reads up to 30 recent messages in order, including replies and acknowledgements. Startup merges legacy split DM tickets and their messages before polling.

Triage checks linked GitHub PRs with up to 40 gh calls per cycle. Merged states are cached
permanently. Open and closed states refresh after ten minutes. A complete conversation containing
only PR shares, review asks and acknowledgements from the owner or participants closes when every
linked PR is merged or closed. An owner reaction on the newest message closes the ticket (source
`reaction`; eyes/hourglass/thinking do not), and any reaction change clears the cached verdict. The
model sees which reactions are the owner's and treats the owner's own closing message or emoji as
settling; a promise to act later does not. An owner message that tags other people can be at most
`waiting`. App-only notifications close automatically. Other conversations
go to the model with linked PR states so independent asks can remain open. Cached model verdicts
are reconsidered when messages, policy or PR states change.
Manual Mark done (`closedAtTs`) and Reopen (`reopenedAtTs`, forces needs_reply) beat triage until
a newer message. History/replies reads are `inclusive` so the last stored message's reactions refresh.
Unreadable model answers are retried on later cycles, at most 3 times per `lastTs` (`triageFail`).
The same model call also returns `work`, `project` (from the active projects it is shown) and `why`.

Forwarding (DAR-440, `src/slack-forward.ts`): a ticket whose newest inbound message is after the
go-live cutoff (`slack_inbox_meta` `forward:cutoff`, stamped on first run, never backfilled) and is
triaged `needs_reply` + `work` is filed as PENDING feedback through `fileFeedback()` (the POST
/feedback path; its `internal` arg marks `source: 'slack-inbox'` + `slackInboxTicket`, forces
`slack: null` and skips the roster gate). Skips: Gabbar already tracks it, it is addressed to Gabbar
(bot mention, the Gabbar DM, Gabbar the only other party), before the cutoff, not actionable,
already filed for this `lastTs`. Project: manual link, then the channel's bound project, then the
model's (if an active prefix), then `SLACK_INBOX_DEFAULT_PROJECT` (missing = warning, nothing filed).
Idempotency key `slack-inbox:<ticket>:<trigger ts>`; later messages append to the row while it is
open, a new ask after it closed files a new row. Inbox rows never post to Slack (no slack ref) and
`/feedback/by-slack` cannot match them. `POST /api/slack-inbox/:id/forward {project}` is the manual
send (local only, any ticket). `SLACK_INBOX_FORWARD=off` stops the auto path only. Feedback on a
linear-native project is an ordinary darbar row; nothing inbox-specific happens there.
`/inbox`, `GET /api/slack-inbox`, `PATCH /api/slack-inbox/:id`, `POST /api/slack-inbox/:id/forward` are local only (403 on
`x-forwarded-host`).

Statuses and types come from `@darbar/core`; add new ones there first.
