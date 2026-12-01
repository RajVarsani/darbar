# @darbar/web

React 19 + Vite app served by `@darbar/server` at `/app` (local only, 403 on forwarded requests).
Surfaces, keys and the DAR-478 workspace plan: `DESIGN.md`. Desk is `/` (`modules/desk`, API `/api/desk/*`),
orchestrators are `/o/:prefix` (`modules/orchestrator`), Memory is `/memory`; shell, rail and ⌘K live in `modules/shell`.

| Run | Command |
|---|---|
| Dev against the live API | `bun run web` (Vite on 127.0.0.1:5173, `/api` proxied to `DARBAR_API` or :4899) |
| Build for `/app` | `bun run web:build` (writes `dist/`, gitignored) |
| Typecheck | `bun run typecheck` at the root checks this workspace too |

| Rule | Where |
|---|---|
| Tokens are three layers: primitive (`styles/tokens/primitive`, palettes + scale), semantic (`semantic/roles.css` palette contract, `semantic/app.css`), component (`component/components.css`). Module CSS reads semantic or component tokens only, never a colour literal. | `src/styles` |
| One palette (neutral blue); `data-theme` follows the system's light/dark, no in-app menu. | `lib/theme/theme.ts` |
| Data: SWR + axios through the generic `fetcher`/`post`/`patch`. | `lib/api` |
| Every interactive primitive is HeroUI v3 (React Aria): Select, Autocomplete, ListBox, Popover, Modal, Tooltip, ToggleButton(Group), Button, Link, TextField/TextArea/SearchField, Chip, Kbd, Disclosure, Toast. Modules use the wrappers in `src/ui` (`Button`, `Toggle`, `IconButton`, `Pressable` for rows and cards, `Select`, `Segmented`, `Search`, `Tip`/`HoverTip`). No native `<select>`, `<dialog>`, `<details>` or `title=` tooltips. | `src/ui` |
| HeroUI theme variables read our semantic tokens (`tokens/component/heroui.css`, unlayered so they win); the v3 look is `styles/heroui-skin.css` in `@layer components`. HeroUI scopes `--button-*`, `--chip-*`, `--input-*` on its elements, so our component tokens use `--action-*`, `--tag-*`, `--entry-*`. HeroUI's enter keyframes are no-ops (Motion enters overlays); only a short opacity exit stays. | `src/styles` |
| Hotkeys: `useHotkeys` reads the latest map through a ref; no functions in hook deps. It listens in the capture phase and stops handled keys, so a focused HeroUI trigger never typeaheads `j/k/e/s`; it stands down while a HeroUI popover or modal is open. Two-key sequences (`g d`) are shared across every listener, so a page's single `o` never fires on the second key of `g o`. | `lib/keys` |
| Motion: every animation uses `motion/react` with values from `lib/motion/spec.ts` (durations, ease, springs, presets `rise`/`slide`/`fade`/`row`/`card`). Opacity, translate and layout only, never scale; content layout animates `layout="position"`. `MotionConfig reducedMotion="user"` in `app.tsx`. Moving highlights use `ui/motion/glide` (layoutId, position only), overlays draw through `ui/motion/surface` inside a bare HeroUI root, counts through `ui/motion/animated-number` inside `ui/badge/count-badge` (counts are small inline badges only; no stat strips or charts). | `lib/motion` |
| Modules are kebab-case folders of small components with a CSS module each. | `src/modules` |
| Kanban: Desk and orchestrator boards share `ui/kanban/lane` (board, hairline column, folded rail, card with optional per-source `tone`). Desk source views live in `modules/desk/sources`: one group per thread/PR/issue (`groupSources`), each a HeroUI tab (`source-tabs.tsx`, `[`/`]`), Slack mrkdwn via `mrkdwn.tsx`. | `src/ui/kanban` |
| Share links stay on `/p/:capId` (server `web/board.html`); this app never serves a capability route. | |
