# @darbar/server

Hono API + SSE + boards. The server owns Mongo and stores reply drafts for the local Desk panel.

- `src/server.ts` — Bun.serve on `config.bindHost:config.port` (loopback). Serves
  `web/board.html` at `/p/:capId` (read per request, no restart for UI edits) and
  Slack-pulled files at `/files/:name` (non-image forced to download: XSS guard).
- `src/web-app.ts` — serves `apps/web/dist` at `/app` (SPA shell) and `/app/assets/:name`.
  Local only: 403 on `x-forwarded-host`, like `/inbox`. 503 until `bun run web:build`.
- `src/api.ts` — all routes. Body parsing via `readBody` + `str/strOrNull/strArr`
  guards. Build Mongo updates from validated fields.
- `src/sse.ts` — subscriber registry; `emit(capId, …)` after every mutation.
- `web/board.html` — single-file cypherpunk board (lime/ink/beige, JetBrains Mono).
  Every interpolation goes through `esc()`; attachment URLs through `safeUrl()`.

## Slack Desk items (DAR-469)

`web/inbox.html` at `/inbox` shows one item per obligation across Needs you, Needs routing,
With orchestrators, Waiting on others, and Done. Each item can link several source message
groups. The panel merges retained messages chronologically, and source chips open them in Slack.
`inbox_items` stores item state, orchestrator/task links and closure provenance. `slack_threads`
stores source conversations, unread messages and recent history, and item-triage checkpoints.
At startup the item migration snapshots the legacy inbox before DM consolidation. It preserves
visible tickets, task completion, manual close/reopen marks, and separate DM obligations.

Slack polling in `src/slack-inbox.ts` is read-only and needs `SLACK_USER_TOKEN`. One sequential
loop respects `SLACK_INBOX_CALLS_PER_MIN` and Retry-After. With `search:read`, it discovers channel
threads through `search.messages` and polls DMs and the PR review channel through
`conversations.history`. Without that scope, the owner's conversations rotate. Watermarks
advance only over messages read. History resumes below the last page reached, search falls back
to an ascending walk when capped, and unfinished reply refreshes rotate first next cycle.
Inclusive reads refresh reactions. Unreadable threads leave the refresh rotation.

`src/inbox-item-triage.ts` batches new messages with recent context, relevant open items, and
active orchestrators and tasks as delimited JSON. Join is the default, new items require a distinct ask,
and an exact open task match may link to that task. Validated groups partition the fresh messages.
A saved plan resumes after a partial write. Invalid responses retry up to three times per newest
timestamp. Reactions, merged PRs and handoffs are evidence for the model, not rules.
App-only notifications become noise. PR checks use the shared 40-call gh budget and cache.

`src/inbox-handoff.ts` links one task per handoff. Confident Slack triage can route
conversations Raj participates in, including synced Gabbar messages. Unverified or unclear
ownership stays in Needs routing. Shared boards and SSE carry the task's neutral summary and
item ID. Local item reads carry source evidence and notes with owner or orchestrator attribution.
Handoff delivery (DAR-551): a new handoff task carries `handoff` (`queuedAt`, `deliveredAt`, `deliveryError`, `deliveryAttempts`) and
`src/handoff-delivery.ts` sends one message (task copy, shortId, item id, where to read evidence) into the orchestrator's T3 thread through
`sendToOrchestrator`; the T3 sweep retries with backoff up to 10 attempts, skips closed tasks and does nothing under `DARBAR_T3=off`. Local only.
Task status transitions preserve owner closure, undo and clarification. Merge carries a linked
task to the survivor and rejects items tied to different tasks. Original item IDs still resolve.

One source per thread (DAR-493): `src/item-sources.ts` keys a source by Slack channel + thread root
(`conversationId`), GitHub `repo#number`, or Linear issue id. Joins fold into that source
(`messageTs`, `sourceMessages`, `intakeTs`, `absorbedIds`), never add one. Gabbar's "Added to ... inbox item"
receipts are never stored or shown. Desk reads add `author` per message and `users`/`channels` maps
(`src/slack-directory.ts`, bot token, cached). `scripts/collapse-item-sources.ts` is the one-time migration.
One thread, one item (DAR-497): a message in a thread an item already owns (any state, DM streams excepted)
joins that item whatever the triage model chose, and the central decision (DAR-534) rules on its state
(`threadOwner` in `src/inbox-item-triage.ts`, `gabbarThreadItem` for intake). `scripts/merge-thread-items.ts`
merges items that already share a thread.
PR cards (DAR-500): GitHub sources carry `title` and `prState` (open, draft, merged, closed), refreshed at the end of
each triage cycle through `gh pr view` (`prMeta` in `src/slack-triage.ts`, same cache and 40-call budget as `prState`).
Short titles (DAR-503): an item's `title` is a noun phrase of at most 60 characters, `why` keeps the triage reasoning.
Triage writes it on `new` (`cleanTitle` in `src/item-titles.ts` coerces it), and `titleOpenItems` titles any open item
without `titled: true` at the end of each cycle, batched, on the shared model budget. `scripts/backfill-item-titles.ts` is the one-time pass.
Linked sources and auto-close (DAR-506): every GitHub PR and Linear issue URL in an item's stored messages becomes a source
(`mentionSources`, capped at 30 per item; `syncMentionSources` runs after every join and Gabbar intake; Linear is keyed by identifier).
At the end of each triage cycle `src/item-autoclose.ts` refreshes Linear state (a change is a `linear` signal) and raises one
`prs_finished` signal per PR set when an open item's PRs are all merged or closed (`prSignaledFor`; Linear never blocks it; task-linked
items follow their task). It closes nothing and never posts anywhere. `scripts/backfill-linked-sources.ts` is the one-time pass.
Desk send (DAR-504): `src/slack-send.ts` posts as Raj with `SLACK_USER_TOKEN`: `POST /api/desk/slack/reply`
`{itemId, sourceKey, text, alsoToChannel?}` and `POST`/`DELETE /api/desk/slack/reaction` `{itemId, sourceKey, ts, name}`,
mounted on `/desk/slack` only (not the `/inbox` alias). `sourceKey` is the source's thread key (`slack:<conversationId>`). Channel and
`thread_ts` come from the stored source, a reaction `ts` must be a message of it. Every request needs `x-darbar-intent: raj-send`,
`application/json`, an Origin of this server on loopback and `Sec-Fetch-Site: same-origin`, and is refused with `x-forwarded-host`.
Max 20 sends a minute, text 1 to 4000 characters, one `audit desk-slack {...}` log line per send with no text. After a post the message is
appended to the thread cache and the item source, so `turn` recomputes ("You spoke last"). No MCP tool, Gabbar or orchestrator code calls it.
`addSource` folds every duplicate source of a key into one on each write, and a reaction `ts` may be any message of any source of that thread.
Desk images (DAR-546): stored messages carry `files` metadata (`id`, `name`, `mimetype`, `size`; no URL), backfilled on the next read of the thread.
`GET /api/desk/slack-file/:itemId/:fileId` (`src/slack-files.ts`, /desk only, 403 on `x-forwarded-host` or a non same-origin `Sec-Fetch-Site`) streams a file of a message
the item holds: images only (never svg), `DESK_SLACK_FILE_MAX_BYTES`, the token only in a header to files.slack.com. `POST /api/desk/slack/upload`
`{itemId, sourceKey, text?, files: [{name, type, data}]}` posts png/jpeg/gif/webp (bytes checked, at most `DESK_SLACK_UPLOAD_MAX_FILES`) into the stored thread as Raj via
`files.getUploadURLExternal` + `files.completeUploadExternal`, behind the same guard, flag, rate limit and audit line as `/reply`; no broadcast.
PR detail (DAR-508): `GET /api/desk/items/:id/sources/:sourceId/pr` returns a PR source's GitHub conversation (`src/pr-detail.ts`, one
`gh api graphql` call under gh's own login, cached 5 minutes, `?refresh=1` at most every 15 seconds). Repo and number come from the stored source.
Linear detail (DAR-517): `GET /api/desk/items/:id/sources/:sourceId/linear` returns a Linear source's issue or project detail (`src/linear-detail.ts`,
through the sync's own `LinearClient` and key, cached 5 minutes, `?refresh=1` at most every 15 seconds; 503 when Linear is not configured). Linear project
URLs are sources too (`entity: 'project'`, `slugId`) and never block an auto-close.
Topic and living summary (DAR-521): `src/item-summaries.ts` writes `topic` (2 to 6 words), `aiSummary` (one sentence, at most 140 characters, "you" for Raj) and
`nextOwner` (`raj`, `agent`, `none` or a name) on every open item from all its threads and PR/Linear state, at the end of each triage cycle on the shared model
budget (at most 12 items per cycle, debounced 2 minutes, only when the content changed, previous values kept on failure). Topics are 2 to 6 words. A closed item shows `nextOwner: none` (`closeOwnerSweep` stores it each cycle). The Desk API shows the living one as
`summary` and the stored ask summary as `askSummary`. `scripts/backfill-item-summaries.ts` is the one-time pass.
Move and copy a source (DAR-529): `POST /api/desk/items/:id/sources/:sourceId/move` and `/copy` `{targetId}` fold a source into another item (a move never takes an item's last
source; a copy gets its own id and lets one thread live on several items), `DELETE /api/desk/items/:id/sources/:sourceId` undoes a copy. A new message in a thread held by
several items joins all of them (triage, Gabbar intake) and Raj's Desk reply is added to all of them, each getting a signal for the central decision (DAR-534). One `audit desk-source` line per change.
PR poll (DAR-528): `src/pr-poll.ts` re-reads every open PR source of every open item every `PR_POLL_MS` (60 s, 0 = off) in batched `gh api graphql` queries
(one alias per PR, 40 per query, about 1 GraphQL point each), writes only changes, then raises the `prs_finished` signals at once. Separate from the triage gh budget.
Central item decision (DAR-534): `src/item-decide.ts` owns every AI open, close, reopen, waiting and routing-state change. Former rules are
signals queued on the item (`pendingSignals`: reaction, prs_finished, linear, message, gabbar, event, reply) by triage, Gabbar intake, the PR poll,
Linear refresh, provider events and Raj's Desk reply. `decidePending` runs each triage cycle before titles and summaries (debounced 20 s per item,
one item per call so no thread can steer another item's decision, at most 3 calls, shared model budget) and returns `{action, openAsk, owedAsk, reason, nextOwner}` per item under a strict schema; the
grouping model's state for the item it chose goes through the same `applyDecision`. Rails: while a manual Desk Done/Reopen (`closedAtTs`/`reopenedAtTs`) stands, no AI state change applies;
it stands until someone other than Raj writes after it; no close while `openAsk` or the last human message asks Raj something (`lastHumanAsksRaj`);
reopening a closed item needs `owedAsk` quoted from the thread, never "unrouted", "no task" or "no explicit close" as the reason, and never against a living summary
that says nothing is needed unless the ask is newer than it (`openRefusal`);
a failed, invalid or budget-refused call changes nothing (3 failures drop the signals with a logged decision). Every decision, applied or refused,
is pushed to the item's `decisions` (last 30) and logged as `audit item-decision {...}`. `decisions` and `pendingSignals` are served on `GET /api/desk/items/:id` only, never in the list. AI closes carry `closedBy: triage`. Task-linked items still
mirror their task (`syncLinkedItems`), and Raj's Desk Done, Reopen, settle, merge and split stay manual. `scripts/backfill-item-decisions.ts` is the one-time re-decision of rule closes.
Done-when and delivery context (DAR-540): the decision runs on `ITEM_DECISION_MODEL`, the summary on `ITEM_SUMMARY_MODEL` (both default claude-haiku-5-5; grouping stays on
`SLACK_INBOX_TRIAGE_MODEL`). Each matter carries `doneWhen` (one sentence in the requester's terms), `doneWhenBy` (`ai`/`raj`) and `raisedBy`. A new matter raises an `event`
signal so the decision writes them; a merge or move marks `doneWhenStale` so an AI one is rewritten; Raj's own (`PATCH /api/desk/items/:id {doneWhen}` from the Desk page only,
empty hands it back) is used verbatim and never replaced. The decision view is compact: original ask always, newest 10 messages first (400 chars), linked task status and
notes tail, each PR's `base` and `inMain` (the PR poll reads `baseRefName`/`mergeCommit` and asks GitHub whether main contains a merge into another base; a PR reaching main
raises an `event` signal), Linear state and team, channels, summary. The schema orders the reasoning: doneWhen, raisedBy, doneWhenCheck (met/unmet with evidence), then action.
Only a real Desk click records `closedBy: owner` (and the manual-Done rail): Done, Reopen, Undo and settle need `x-darbar-intent: raj-desk` plus the DAR-504 same-origin checks;
anything else (scripts, agents, MCP) gets 202 and becomes a signal. Migrations record `migration`, sweeps `system`. Grouping counts Raj's own outgoing asks (a PR or Linear
link he shares, a request he makes) and never lets a closed matter swallow a later unrelated ask. `scripts/backfill-dar540.ts` holds the one-time passes.
Rewrite on merge/move (DAR-530): after a merge, split, source move or copy, or removal of a copy, `refreshTouched` (`src/item-refresh.ts`) rewrites the
touched matters' topic, summary and nextOwner and re-decides them at once (both debounces bypassed, at most 2 model calls per matter within the per-cycle
cap, out-of-cycle so cycle stats stay; failures keep the old values), one refresh at a time after the request returns. `GET /api/desk/stream` (local only,
SSE, keepalive pings) sends default data frames `{kind: "item.summary", phase: "started"|"finished", itemId}` per matter on the `#desk` key through
`emitOnly`, which never reaches '*' board subscribers; `finished` is always sent, even when the rewrite fails.
Slack edits and deletes (DAR-538): `src/slack-edits.ts` `applySlackEdit` rewrites an edited message's text (marked `edited`) or removes a deleted one from the
thread cache and from every item holding it (thread sources, `messageTs`, `sourceMessages`, Gabbar `gabbarMessage`/`intakeTs`; a source a delete empties goes unless
it is the item's last), clears `aiBasis` so the summary is rewritten, and raises an `edited`/`deleted` signal. Inputs: `POST /api/desk/gabbar/edit`
`{channel, channelType?, ts, threadTs?, deleted: "true"|"false", text?}` (local only, string-typed) from Gabbar, and `refreshThread` in the sync, which
compares texts it reads and re-reads a thread whose parent `reply_count` dropped below the stored count. One `audit slack-edit` line per change. Never calls Slack.
`scripts/cleanup-deleted-slack-message.ts` removes stored messages Slack confirms are gone (dry run first).
Tunnel health (DAR-522): `tunnel()` in `src/system.ts` marks the tunnel down only after two failed probes in a row (the first keeps it up as "<error> (re-checking)" and is re-probed after 10 seconds); a missing ZROK_NAME or board is down at once.
Slack lists (DAR-519): `GET /api/desk/slack-directory` (all) and `/slack-directory/{users,usergroups,channels,emoji}` return the composer's autocomplete lists
(`src/slack-lists.ts`, Raj's user token, cached 15 minutes in memory and `slack_inbox_meta`, stale copy served while one background refresh runs). Local only.

| Local API | Behavior |
|---|---|
| `GET /api/desk/items` and `GET /api/desk/items/:id` | Read items with source links and messages. The panel list uses `view=panel` for reply drafts. |
| `PATCH /api/desk/items/:id` | Mark done, reopen, undo or link existing work. |
| `POST /api/desk/items/:id/merge` and `/split-out` | Move sources. Saved moves resume at startup. |
| `POST /api/desk/items/:id/send` | Send to an orchestrator by prefix. An optional note is attributed to the orchestrator. |
| `POST /api/desk/items/:id/send-from-panel` | Send from the same-origin Desk panel with an optional note from Raj. |
| `POST /api/desk/items/:id/settle` | Apply an outcome and optionally save a Slack reply draft. |
| `GET /api/desk/gabbar` and `POST /api/desk/gabbar` | Find an item by thread and record a Slack message from Gabbar. |
| `GET /api/desk/asks` | Open agent asks (also returned as `asks` by `GET /api/desk/items`). |
| `POST /api/desk/asks/:taskRef/answer` | Same-origin Desk only. Stores the answer on the task (never in notes), appends a neutral note, sends it into the asking T3 thread (else the orchestrator's). |
| `PUT` and `DELETE /api/desk/items/:id/waiting-on` | Wait on a named person. Released when they post in the thread. |
| `POST /api/tasks/:ref/ask` and `PUT /api/tasks/:ref/now` | MCP `ask_raj` and `set_now`. Local only, never on shared boards. |

Every item carries a computed `turn` (you, them, agent, none, done), `turnWhy` and `needsYou`:
Raj spoke last, a wait on a person, and a Linear status echo with no ask all leave Needs you.
`src/desk-turn.ts` is the pure rule; asks live in `src/asks.ts`.

The Desk page and APIs refuse forwarded requests. The panel copies drafts and opens Slack
for Raj to send. Feedback tools support historical rows and review-lane findings.

Statuses and types come from `@darbar/core`.

## Memory trust

Owner sessions and the auto-memory inbox write verified facts by default. Pass
`source: "extracted"` when remembering material from Slack or GitHub. Each observation
has its own ID and trust. Each edge retains evidence, and verified evidence determines
the edge's verified confidence and sources. The local Memory drawer reviews an observed
fact by ID through POST /memory/verify or /memory/dismiss with kind observation or edge.
Recall, list and graph accept `trust=all|observed|verified` and default to all active facts.
The startup index and Slack triage use verified observations.

Local orchestrator routes use `/api/orchestrators` and `/crew`. The corresponding
`/api/projects` and `/agents` paths remain aliases. Capability URLs use `/p/:capId`.
