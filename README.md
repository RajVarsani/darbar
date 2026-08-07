# Houston

Mission control for agent-orchestrated projects.

Self-hosted tracker + human feedback pipe: live boards, Gabbar Slack intake, MCP tools for agents.

## Pieces
- `src/server.ts` — Hono API + SSE + capability-URL boards (`/p/:capId`) on :4899
- `gabbar/bot.ts` — Slack Socket Mode intake scribe: DMs/mentions → feedback rows (pending). Executes nothing.
- `mcp/server.ts` — stdio MCP tools for orchestrator/builders/lanes (create_task, update_task, file_feedback, next_pending_feedback, resolve_feedback, …)
- `web/board.html` — v1 live board (static shell over the JSON API; React app can replace later)

Resolution replies to Slack threads are sent by the SERVER on feedback PATCH
(resolved / rejected / needs_clarification) — the bot is intake-only.

## Run
```
bun run server   # API + boards
bun run gabbar   # needs SLACK_APP_TOKEN (Socket Mode) in .env
```
Mongo: reuses the legacy-stack docker container (db `mission_control`).

## MCP registration (orchestrator sessions)
```json
{ "mcpServers": { "houston": { "command": "bun", "args": ["--env-file=/Users/rajvarsani/fafo/houston/.env", "/Users/rajvarsani/fafo/houston/mcp/server.ts"] } } }
```
