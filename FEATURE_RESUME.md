# ChronosHistoryDiff — Feature Resume

Cross-platform **desktop app** (Electron + Next.js) that is the read-only viewer/comparer arm of the Chronos suite. It reads the `.chronos-history` store written by the Chronos VS Code / Visual Studio extensions, and also works standalone against any Git repo. It never writes snapshots by design.

Inventory below is derived from the actual IPC handlers in `main.js`, the wrappers in `src/lib/electron.ts`, and the components in `src/components/`.

## Diff & comparison

- **Editable side-by-side diffs** — all diff/merge views rendered in Monaco Editor; edits can be saved back to the working file (`fs:writeFile`, `DiffView`, `InternalDiffView`).
- **Diff details with patches** — `git log -p --follow` patch extraction and per-commit diff details (`git:diffDetails`, `git:show`, `git:showBinary`).
- **Compare arbitrary files / revisions** — pick two files or revisions to compare (`git:compareFiles`, `CompareFilesDialog`).
- **Blame sidebar ("blame with a twist")** — porcelain Git blame parser showing the Git author *and* the Chronos snapshot that last touched each line (`git:blame`, `BlameSidebar`).
- **Selection-based history** — commits and Chronos snapshots where the selected lines changed, starting from the version on screen and following the block by its content (`src/lib/selectionHistory.ts`, `git:selectionHistory`). The diff shows only the block, with an option to show the whole file.
- **Time Machine slider** — scrub through historical versions of a file chronologically (`TimeMachineSlider`).
- **Line-level restore** — right-click a line in the history view to restore it into the working copy.

## History & navigation

- **File history viewer** — full commit history per file (`git:fileHistory`, `FileHistoryDialog`).
- **Interactive history graph** — visual branch/commit graph (`InteractiveHistoryGraph`, `@gitgraph/react`).
- **Chronos snapshot history** — reads the `.chronos-history` store: per-project index, blobs, and registry (`fs:readChronosHistoryIndex`, `fs:readChronosSnapshotContent`, `ChronosHistoryList`).
- **File explorer with heatmap** — file tree with color-coded churn "heat" indicators (`ExplorerTree`, `FileTree`, `git:lsFiles`).
- **Open recent files / projects** — persistent list of recently opened files with automatic project switching (`app:addToRecent`, `app:addToRecentFile`).

## Search

- **Deep history grep** — content search across the entire project history using Git primitives (`git:grepHistory`, `git:searchHistory`, `-S`/`-G`; `GrepSearchDialog`, search snippets via `git:getSearchSnippet`).
- **Indexed keyword search** — near-instant search across working files *and* Chronos snapshots via a prebuilt index (`search:indexedSearch`, `search:rebuildIndex`, `FileSearchDialog`).
- **AI semantic search** — AI-powered intent-based search over historical changes (`ai:semanticSearch`).

## AI (Google Gemini or OpenAI)

- **Merge-conflict resolver** — 3-way AI merge resolution of conflicts (`ai:resolveConflict`, `MergeEditor`, `git:getConflictVersions`, `git:getSearchSnippet`).
- **Diff summaries** — AI-generated natural-language summary of a diff, with context and output-language options (`ai:summarizeDiff`).
- **Daily progress briefing** — AI summary of the day's work from Git commits (`git:dailyBrief`, `git:commitsForDate`, `DailyBriefDialog`).

## GitHub integration

- **Pull Requests sidebar** — lists PRs with CI/check status and one-click branch checkout, using a stored GitHub token (`SidebarPRSection`).
- **Issues sidebar** — lists repository issues with state, linking out to GitHub (`SidebarIssuesSection`).

## Git operations

- **Repo status / log / branches** — `git:status`, `git:log`, `git:branches` with branch filtering.
- **Clone repositories** — clone a remote repo into a chosen destination (`git:clone`, `CloneDialog`).
- **Config read/write** — read Git config and set a limited set of keys (`git:config`, `git:setConfig`).
- **External diff tools** — launch Beyond Compare, VS Code, Meld, etc. directly (`git:externalDiff`).

## Reporting & collaboration

- **Shareable HTML diff reports** — export a comparison as a standalone, interactive HTML file with syntax highlighting and line filtering (`src/lib/diffReport.ts`, `dialog:saveFile`).
- **Milestones** — group related snapshots into named milestones (`chronos:createMilestone`, `chronos:getMilestones`, `MilestoneDialog`, `MilestoneListDialog`); stored in the app's data folder.

## Settings & app

- **Customizable settings** — font size, whitespace handling, AI provider/model (default `gemini-3-flash-preview`), and Chronos history excludes (`chronos:getExcludes`, `chronos:setExcludes`, `SettingsDialog`).
- **Light / dark theming.**
- **About / Help dialogs**, global loader, version reporting (`app:getVersion`, `AboutDialog`, `HelpDialog`).

## Architecture (suite context)

Strict main/preload/renderer split. All filesystem, Git CLI, and AI/network access lives in `main.js`, exposed only via namespaced `ipcMain.handle` channels (`fs:*`, `git:*`, `ai:*`, `chronos:*`, `search:*`, `dialog:*`, `app:*`, `github:*`), bridged through `preload.js`, and consumed by the Next.js renderer exclusively through `src/lib/electron.ts`. The app is a read-only consumer — it never captures snapshots; the VS Code and Visual Studio extensions are the writers.
