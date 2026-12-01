# Darbar — Claude instructions

Mission control for Darbar orchestrators: live boards + human feedback pipe
(Slack via Gabbar) + MCP tools for orchestrator/builder sessions.

## Monorepo map (Bun workspaces)

| Workspace | What | Entry |
|---|---|---|
| `apps/server` | Hono API + SSE + capability-URL boards on `127.0.0.1:4899` | `src/server.ts` |
| `apps/gabbar` | Slack Socket Mode intake bot (creates or joins Desk items) | `src/bot.ts` |
| `apps/proxy` | Dynamic front door on `127.0.0.1:4800`; the tunnel fronts ONLY this | `src/server.ts` |
| `apps/ctxwatch` | T3 context meter: `NN% ·` title prefix, handoff + fresh resume at the threshold | `src/watcher.ts` |
| `apps/mcp` | stdio MCP tools wrapping the API (spawned by Claude sessions) | `src/server.ts` |
| `apps/web` | React + Vite app (Desk, Overview, boards, Memory) served at `/app`, local only | `src/main.tsx` |
| `packages/core` | Shared config + Mongo collections + types (`@darbar/core`) | `src/index.ts` |

Each workspace has its own CLAUDE.md with specifics. Read the one for whatever you touch.
Runtime is Bun everywhere: `bun install`, `bun run`, `bunx`, `Bun.file`, `bun test`.

## Run

```bash
bun dev              # EVERYTHING: mongo check -> server + gabbar + proxy + zrok tunnel
bun run server|gabbar|proxy|tunnel   # individual pieces
bun run mcp          # stdio; normally spawned via MCP registration (README)
bun run web:build    # build apps/web; the server serves it at /app
bun run web          # Vite dev for apps/web against the live API
bun run typecheck    # tsc --noEmit; run before committing
```

## Config doctrine

Root `.env` (gitignored) drives every value through `packages/core/src/config.ts`.
No default lives anywhere else; `.env.example` documents all vars. Never hardcode a
port, URL, db name, or token in an app. `data/` holds runtime state (files, logs,
routes.json) and is gitignored.
The root `.gitignore` ignores every `data/` directory at any depth, so never name a source folder `data` (apps/web/src/lib/data was silently dropped from a patch once).
The server reads `apps/server/web/*.html` from disk per request: edits there are live mid-edit, so UI builders work in a worktree.
`apps/web` is served from its build output: `bun run web:build` is enough, the server picks up the new `dist` without a restart (verified 1 Dec; check the served `assets/index-*.js` hash against `apps/web/dist`).
Restarting 4899 loads whatever is in `apps/server` right now, including a builder's half-done edits: check `git status` first and never restart over unreviewed send/close paths.

## Invariants (do not break)

- **Gabbar is intake-only.** It creates or joins Desk items with verified Slack identity
  silently. No text receipt, no localhost URL in Slack, and it never adds or removes a
  Slack reaction. The DM assistant thinking status is the only progress signal.
- **Orchestrators receive tasks through item handoff.** Confident triage can route
  work from conversations Raj belongs to. Raj can also send an item with a note.
  Tasks carry a neutral summary and item ID. Orchestrators read the source evidence
  and attributed notes through the local Desk API. Task transitions respect owner
  closure and clarification.
- **Only Raj sends Slack replies and reactions, from the Desk or Slack itself.** The Desk
  panel can post as Raj through `POST /api/desk/slack/reply` and `/reaction` (his user token,
  an explicit click, `apps/server/src/slack-send.ts`). Nothing else ever sends as him or
  reacts: not MCP, Gabbar, an orchestrator, triage or a saved draft. The routes refuse
  `x-forwarded-host`, wait for `x-darbar-intent: raj-send`, JSON, an Origin equal to the
  loopback app origin and `Sec-Fetch-Site: same-origin`, take channel and thread only from the
  item's stored source, and log one audit line per send without the text. Gabbar stays
  intake-only.
- **Nothing binds beyond loopback.** Outside traffic comes through the tunnel -> proxy,
  and the proxy's per-route `public` regex list defines the exposed surface
  (boards `/p/`, board API `/api/p/`, files `/files/` by default). The public/local
  switch is LOOPBACK, not a vendor header: public unless the request proves it came
  from loopback. The proxy then sets `x-forwarded-host` itself on public requests, so
  the server's local-only routes can tell. Keying this off one tunnel's header is what
  broke in DAR-252 — ngrok set it, zrok does not, and the API went world-readable.
- **API bodies are string-typed** (guards in `apps/server/src/api.ts`). Keep them:
  they block Mongo operator injection and untyped garbage reaching the board.
- **The review pipeline is server-side** (`spawnReviews`/`maybeAdvanceParent`/done-gate
  in `apps/server/src/api.ts`), so the rules hold for every writer (UI drag, MCP, curl):
  a dev task entering `in_review` spawns one `type=review` subtask per configured lane
  (`project.pipeline.reviews`, each assigned to its lane manager); `done` is rejected
  (409) while review children are open; closing the last review child auto-advances the
  parent to done unless `pipeline.autoAdvance` is false (then it waits for an explicit
  push). Never hand-create `type=review` tasks. Review tasks render as pips on the
  parent's kanban card, not as columns cards.
- **Orchestrator sessions run the standing drain loop** — triage verbs, dispatch,
  board audit, resume contract: `docs/orchestrator-loop.md`.

## Task statuses (Jira-style)

`backlog → todo → in_progress → in_review → qa → done`, plus `blocked` (with the
free-text `blocker` field carrying why) and `cancelled`. Task `type`:
`feature|bug|chore|review|regression`. Feedback lifecycle:
`pending → triaged → accepted → in_progress → resolved | rejected | needs_clarification`
for historical rows and review-lane findings.

## Test fixtures

Raj↔Gabbar DM channel `D0EXAMPLE01`. Slack app "Gabbar Singh" `A0EXAMPLEAP`,
Socket Mode on, bot user `U0BOTUSER01`. (Old TST/TODO test orchestrators were wiped
2026-08-08; the live dogfood orchestrator is DAR "Darbar Platform".)

## Conventions

- `bun run typecheck` clean before any commit.
- Commits: conventional-ish (`feat:`, `fix:`, `refactor:`); no session URLs in bodies.
- Git pushes use the repo-local credential helper (reads `~/fafo/.envrc`); remotes
  stay token-free.
- The Claude skills for this system (`gabbar` persona, plus the four darbar ones:
  `darbar-project-init`, `darbar-tick`, `darbar-handoff`, `darbar-resume`) live in the
  separate public repo `RajVarsani/skills`, NOT here. `darbar-project-init` is the
  authority; the other three point at it and restate nothing.

## Compact instructions

Run `/darbar-handoff` BEFORE compacting: it moves conversation-only facts onto the board,
which is the only thing compaction cannot reach. AFTER compaction the `SessionStart` hook
reprints live board state automatically, and then `/darbar-resume` re-loads the doctrine —
state survives a compaction, the operating manual does not.

When compacting a Darbar session, keep, in this order of priority:

1. **Anything not yet on the board** — work discussed but unfiled, decisions and the
   options rejected, what a blocked thing waits on. Say the shortId if it has one.
2. **Gotchas bought with time**: a command whose obvious form is wrong, env that must be
   sourced rather than passed, a flag that does not mean what it reads, a check that
   passes for the wrong reason. These cost the same hour twice when they are dropped.
3. **State that no file records**: what is running, migrated, deployed, killed, exposed.
4. **Exact identifiers**: shortIds, ports, container names, branch names, commit shas.

Drop freely: tool output already acted on, superseded plans, file contents still on disk,
narration of work whose result is committed, and any status the board can be re-asked for.

See the [v2 transition table](docs/architecture-v2.md#transition-aliases) for route, tool and type aliases.
