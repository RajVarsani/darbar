# @darbar/web

React 19 + Vite app served by `@darbar/server` at `/app` (local only, 403 on forwarded requests).
Design brief, jobs, data volumes and keyboard map: `DESIGN.md`. The inbox is named Desk in this
app (`/app/desk`, `modules/desk`); the API it reads keeps `/api/inbox/*` until DAR-476.

| Run | Command |
|---|---|
| Dev against the live API | `bun run web` (Vite on 127.0.0.1:5173, `/api` proxied to `DARBAR_API` or :4899) |
| Build for `/app` | `bun run web:build` (writes `dist/`, gitignored) |
| Typecheck | `bun run typecheck` at the root checks this workspace too |

| Rule | Where |
|---|---|
| Tokens are three layers: primitive (`styles/tokens/primitive`, palettes + scale), semantic (`semantic/roles.css` palette contract, `semantic/app.css`), component (`component/components.css`). Module CSS reads semantic or component tokens only, never a colour literal. | `src/styles` |
| Palettes switch by `data-palette` on `<html>`; mode by `data-theme` (system/light/dark). | `lib/theme/theme.ts` |
| Data: SWR + axios through the generic `fetcher`/`post`/`patch`. | `lib/api` |
| Hotkeys: `useHotkeys` reads the latest map through a ref; no functions in hook deps. | `lib/keys` |
| Modules are kebab-case folders of small components with a CSS module each. | `src/modules` |
| Share links stay on `/p/:capId` (server `web/board.html`); this app never serves a capability route. | |
