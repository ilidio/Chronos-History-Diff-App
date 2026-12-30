# CLAUDE.md

Guidance for AI agents (Claude Code, Cowork, etc.) working in this repository.

## Project overview

**ChronosHistoryDiff** is a cross-platform **desktop application** (Electron + Next.js) for
local file-history tracking and version comparison. It is the **read-only viewer/comparer**
arm of the Chronos suite: the Chronos VS Code and Visual Studio extensions *capture*
snapshots on save into a shared `.chronos-history` store, and this app *reads* and compares
that history with rich, editable Monaco diffs. It also works standalone against any Git repo.

The app never writes snapshots — it is a consumer of history by design. See `FEATURES.md` for
the full suite/feature matrix and `README.md` for user-facing docs.

## Architecture

Two processes with a strict, audited boundary:

- **Main process** — `main.js` (Electron). Owns all filesystem, Git CLI, and AI/network
  access. Exposes capabilities to the UI exclusively via `ipcMain.handle(...)` channels
  (namespaced: `fs:*`, `git:*`, `ai:*`, `chronos:*`, `search:*`, `dialog:*`, `app:*`, `github:*`).
- **Preload** — `preload.js`. The only bridge; exposes `window.electron` and rejects any IPC
  channel missing from its `INVOKE_CHANNELS` / `EVENT_CHANNELS` allowlists.
- **Renderer** — Next.js app in `src/` (App Router, `'use client'`). Never touches Node/fs
  directly. All privileged calls go through the thin wrapper in **`src/lib/electron.ts`**,
  which is the single source of truth for the IPC surface.

**Golden rule:** any new privileged capability needs three coordinated edits — a handler in
`main.js`, a wrapper in `src/lib/electron.ts`, and the channel name in the `preload.js` allowlist.
Keep channel names namespaced and keep all Git/fs/AI logic in the main process.

### Directory layout
- `src/app/` — Next.js App Router entry (`page.tsx` is the main UI, `layout.tsx`, `globals.css`).
- `src/components/` — feature components (DiffView, MergeEditor, ExplorerTree, history graph,
  dialogs, sidebars). `src/components/ui/` holds shadcn/ui primitives.
- `src/lib/` — `electron.ts` (IPC wrappers), `utils.ts`, `simpleDiff.ts`, `diffReport.ts` (HTML report), `types.ts`.
- `main.js` / `preload.js` — Electron main + bridge (repo root).
- `main-utils.js` / `app-store.js` — main-process helpers; `app-store.js` handles milestones, the
  encrypted GitHub token and GitHub API calls.
- `out/` — static Next.js export consumed by Electron in production (via `electron-serve`).
- `dist/` — packaged installers from `electron-builder` (build output; do not edit).
- `public/` — static assets (logo, screenshots, icons).

## Tech stack
- Electron 45 + Next.js 16 (React 19), TypeScript 5, App Router, static export.
- Tailwind CSS v4, shadcn/ui (Radix primitives), lucide-react icons.
- Monaco Editor (`@monaco-editor/react`) for all diff/merge views.
- `@gitgraph/react` (history graph).
- AI: Google Gemini or OpenAI, chosen in Settings (merge resolution, semantic search, diff summaries, daily brief).
- Tests: Vitest + Testing Library (jsdom).

## Commands
- `npm run dev` — Next.js (HTTPS dev server) + Electron together via `concurrently`.
- `npm run build` — `next build --webpack` (webpack is required; do not switch to Turbopack).
- `npm run electron` — launch Electron against the current build.
- `npm run dist` — full production build + `electron-builder` packaging into `dist/`.
- `npm run lint` — ESLint (`eslint .`).
- `npm test` — Vitest. Run this before considering a change done.

Note: `postinstall` runs `generate-certs.sh` to create local HTTPS dev certs.

## Conventions
- **Path alias:** import from `@/*` (maps to `src/*`); configured in both `tsconfig.json`
  and `vitest.config.ts` — keep them in sync.
- TypeScript `strict` mode is on. Prefer explicit types on IPC payloads/returns.
- Renderer components are client components (`'use client'`); no server components/data fetching.
- Styling via Tailwind utility classes; reuse `src/components/ui/` primitives over new ad-hoc UI.
- Keep `main.js` IPC channels namespaced (`domain:action`) and mirror them in `electron.ts`.
- Tests live in `__tests__/` folders beside the code (`*.test.ts[x]`). Add/adjust tests when
  changing diff logic, IPC wrappers, or components with existing coverage.

## Guardrails for agents
- Do **not** add snapshot-*writing* features — this app is a read-only history consumer.
- Do **not** edit generated/build dirs: `out/`, `dist/`, `dist_archive/`, `.next/`, `node_modules/`.
- Don't bypass the IPC boundary by calling Node/fs/Git from the renderer.
- Don't commit secrets; AI API keys are user-supplied via Settings, not hardcoded.
- CI builds via `.github/workflows/build.yml` — keep `npm run build` and `npm test` green.
