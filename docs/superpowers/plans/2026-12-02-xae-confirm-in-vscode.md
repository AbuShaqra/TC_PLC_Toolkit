# XAE build confirmation in the VS Code window — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `xae_build`'s confirmation is asked in a modal dialog in the user's VS Code window (via files in the shared MCP folder), so it works with agent clients that cannot show MCP forms.

**Architecture:** Two new vscode-free core modules — window presence (`src/core/windowPresence.js`) and the request/answer exchange (`src/core/xaeConfirm.js`) — plus a vscode-free responder (`src/xaeConfirmResponder.js`) the extension wires to `showWarningMessage`. `src/mcp/buildTools.js` asks the chosen window first, then falls back to elicitation, and never builds unasked once a window was chosen.

**Tech Stack:** plain CommonJS Node (no build step), JSDoc + `tsc --noEmit`, the repo's own harnesses under `test/` run by `test/run.js`.

**Spec:** `docs/superpowers/specs/2026-12-02-xae-confirm-in-vscode-design.md` (approved 2026-12-02). Read it with this plan.

## Global Constraints

- Shared folder: `mcpDir(env)` from `src/core/mcpConfig.js` (`~/.tc-toolkit/mcp`, or `TC_TOOLKIT_MCP_DIR`). New subfolders: `windows/` and `xae-confirm/`.
- Every file write atomic via `writeFileAtomic` (`src/core/fsio.js`). Reuse `isProcessAlive`, `pathKey`, `HEARTBEAT_MS` (30 000), `STALE_MS` (120 000) from `src/core/unsavedEdits.js` — import, never copy.
- Constants: poll 250 ms (server), "received" timeout 15 000 ms, answer timeout 600 000 ms (10 min), responder fallback poll 1 000 ms.
- Modal copy (exact): message `An AI agent asks to build ${what} with the XAE Shell.`; detail `Headless; it may take several minutes. It never activates or downloads to a PLC.`; one button `Build`. Withdrawn notice: `That build request was already withdrawn; nothing was built.`
- No `vscode` import in `src/core/*`, `src/xaeConfirmResponder.js`; `extension.js` injects it.
- Commits on branch `feat/xae-confirm-in-vscode` off `dev`. **No `Co-Authored-By` trailer, no "Generated with" line** (CLAUDE.md).
- `npm run lint`, `npm run typecheck`, `npm test` green after every task.
- User-facing text never uses "TwinCAT" as a product name ("TC Toolkit").

## Review Focus

1. **Window folder spelled differently from the `.sln` path** (case, trailing separator, `C:` vs `c:`) on Windows — must still match → Task 1 test `chooseWindow matches case-insensitively on win32`.
2. **Repo opened at a parent folder** (window folder = repo root, `.sln` two levels below) — must match; a *sibling* folder whose name is a prefix (`C:\a\Sample` vs `C:\a\Sample2\x.sln`) must not → Task 1 tests.
3. **Agent cancels while the modal is open, user then clicks Build** — nothing builds, notice shown, no files left → Task 3 test + Task 4 test.
4. **Window crashed (pid dead) but its presence file is fresh** — not chosen; elicitation/build path as if no window → Task 1 test.
5. **Two agents ask the same window at once** — second one still answered after the first, no 15 s fallback → Task 3 test `queued request is received at once and asked after the first`.

---

### Task 0: Branch and roadmap

**Files:** Modify `ROADMAP.md`, `docs/roadmap.html` (cards + `PLAN` row), `HANDOFF.md`; spec status line.

- [ ] **Step 1:** `git switch -c feat/xae-confirm-in-vscode dev` (carry no unrelated working-tree changes into commits: stage paths explicitly).
- [ ] **Step 2:** Add the item to ROADMAP.md and `docs/roadmap.html` (card + `PLAN` row with `status: 'progress'`, `actualStart` now), per CLAUDE.md "Keep the roadmap current". Load the page in a browser, confirm the chart draws, republish to its URL.
- [ ] **Step 3:** HANDOFF.md: one Status bullet — the Claude panel finding (declines elicitation silently, changelog 2.1.333), this item in progress, branch name.
- [ ] **Step 4:** Commit `docs: roadmap item for XAE confirmation in the VS Code window` (spec, plan, roadmap, HANDOFF, the memory note).

### Task 1: Window presence

**Files:** Create `src/core/windowPresence.js`, `test/test_window_presence.js`.

**Interfaces — Produces:**
- `PRESENCE_VERSION = 1`
- `presenceDir(env?: NodeJS.ProcessEnv): string` → `path.join(mcpDir(env), 'windows')`
- `writePresence(dir: string, s: {pid: number, heartbeat: number, folders: string[], focusedAt: number}): void` — writes `{version, pid, heartbeat, folders, focusedAt, confirms: 1}` to `<dir>/<pid>.json`
- `removePresence(dir: string, pid: number): void`
- `readLivePresence(dir: string, opts?: {now?: number, isAlive?: (pid:number)=>boolean}): {entries: WindowPresence[], ignored: number}` — same freshness rule as `readLiveStates`; also drops entries without `confirms === 1`
- `chooseWindow(entries: WindowPresence[], slnPath: string): WindowPresence|null` — folder equal to or an ancestor of `dirname(slnPath)` by `pathKey` (ancestor test appends `path.sep`); max `focusedAt`, tie → max `heartbeat`
- `prunePresence(dir: string, opts?: {isAlive?}): number`
- `createPresencePublisher(o: {dir: string, folders: () => string[], pid?: number, now?: () => number, heartbeatMs?: number, log?: (l: string) => void}): {focused(): void, foldersChanged(): void, dispose(): void}` — writes at creation, on both calls (focused sets `focusedAt = now()`), and every `heartbeatMs` (timer `unref`'d); `dispose` removes the file and stops the timer.

- [ ] **Step 1: Write the failing tests** in `test/test_window_presence.js` (same style as `test/test_unsaved_edits_state.js`: plain `assert`, temp dir, exit code). Cases: write→read round trip; heartbeat 3 min old → ignored; dead pid → ignored; entry without `confirms` → ignored; `chooseWindow` equal folder; ancestor folder; sibling-prefix folder (`…\Sample` vs `…\Sample2\x.sln`) → null; `chooseWindow matches case-insensitively on win32` (run only when `process.platform === 'win32'`); two matches → later `focusedAt` wins; publisher writes at creation, `focused()` raises `focusedAt`, `dispose()` removes the file; `prunePresence` removes a dead pid's file only.
- [ ] **Step 2:** `node test/test_window_presence.js` → FAIL (module missing).
- [ ] **Step 3:** Implement `src/core/windowPresence.js` with the file header style of `unsavedEdits.js`.
- [ ] **Step 4:** `node test/test_window_presence.js` → PASS; `npm run lint && npm run typecheck`.
- [ ] **Step 5:** Commit `feat(mcp): window presence for the XAE confirmation`.

### Task 2: The request/answer exchange (server side and file helpers)

**Files:** Create `src/core/xaeConfirm.js`, `test/test_xae_confirm.js`.

**Interfaces — Consumes:** Task 1's `WindowPresence` (`pid`). **Produces:**
- `CONFIRM_VERSION = 1`, `RECEIVED_TIMEOUT_MS = 15000`, `ANSWER_TIMEOUT_MS = 600000`, `POLL_MS = 250`
- `confirmDir(env?): string` → `path.join(mcpDir(env), 'xae-confirm')`
- `/** @typedef {{version:1, id:string, serverPid:number, windowPid:number, sln:string, what:string, createdAt:number, expiresAt:number}} ConfirmRequest */`
- `askWindow(o: {dir: string, windowPid: number, sln: string, what: string, cancelled: () => boolean, serverPid?: number, newId?: () => string, now?: () => number, sleep?: (ms:number) => Promise<void>, receivedTimeoutMs?: number, answerTimeoutMs?: number, pollMs?: number}): Promise<{outcome: 'build'|'cancel'|'no-response'|'timeout'|'cancelled', shown: boolean}>` — writes `<id>.request.json`; polls; an answer counts only with matching `id` **and** `windowPid`; **always** deletes `<id>.{request,received,shown,answer}.json` before resolving.
- Window-side helpers: `listRequestsFor(dir, pid): ConfirmRequest[]` (oldest `createdAt` first); `requestExists(dir, id): boolean`; `writeReceived(dir, id, pid)`, `writeShown(dir, id, pid)`, `writeAnswer(dir, id, pid, answer: 'build'|'cancel')`; `pruneConfirm(dir, opts?: {now?, isAlive?}): number` (removes every file of a request whose `serverPid` is dead or `expiresAt` passed, and orphan received/shown/answer files without a request).

- [ ] **Step 1: Write the failing tests** (injected `now`/`sleep` advancing a fake clock; a fake "window" that writes the files from inside `sleep`). Cases: received + answer `build` → `{outcome:'build', shown:true}` and dir empty; answer `cancel` → `'cancel'`; nothing for 15 s → `'no-response'`, dir empty; received but no answer for 10 min → `'timeout'`; `cancelled()` turns true mid-wait → `'cancelled'`, dir empty; answer with wrong `windowPid` ignored (→ eventually `'timeout'`); `pruneConfirm` drops a dead-server request and an orphan answer.
- [ ] **Step 2:** `node test/test_xae_confirm.js` → FAIL.
- [ ] **Step 3:** Implement `src/core/xaeConfirm.js`. Ids default to `crypto.randomUUID()`.
- [ ] **Step 4:** Run → PASS; lint + typecheck.
- [ ] **Step 5:** Commit `feat(mcp): XAE confirmation request/answer exchange`.

### Task 3: The window's responder

**Files:** Create `src/xaeConfirmResponder.js`; extend `test/test_xae_confirm.js` (responder section).

**Interfaces — Consumes:** Task 2 helpers. **Produces:**
`createXaeConfirmResponder(o: {dir: string, showModal: (message: string, detail: string) => Promise<boolean>, notify: (message: string) => void, pid?: number, now?: () => number, pollMs?: number, watch?: typeof fs.watch, log?: (l: string) => void}): {scan(): Promise<void>, dispose(): void}`
- `scan()`: `pruneConfirm`, then for each new request for `pid`, `writeReceived` at once; dialogs one at a time in `createdAt` order; before each: skip if `!requestExists` or expired; `writeShown`; `await showModal(...)` with the exact copy; on return, if `!requestExists` → `notify(withdrawn copy)` and write nothing; else `writeAnswer('build' | 'cancel')`.
- Triggers: `watch(dir)` (create the dir first; a watch error logs and relies on polling) plus `setInterval(scan, pollMs ?? 1000)` `unref`'d; re-entrant calls coalesce (a scan while one runs schedules one more).

- [ ] **Step 1: Write the failing tests:** `showModal` → true writes `build`, false writes `cancel`; exact message/detail strings asserted; request deleted while modal open → no answer file, `notify` called with the withdrawn copy; `queued request is received at once and asked after the first` (two requests: both `received` files exist while the first modal is pending, `showModal` called second time only after the first resolves); request for another pid ignored; expired request never shown.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; lint + typecheck.
- [ ] **Step 5:** Commit `feat: VS Code side of the XAE build confirmation`.

### Task 4: `xae_build` asks the window first

**Files:** Modify `src/mcp/buildTools.js` (`createBuildTools` env, `buildSolution` ~lines 462-493, `CONFIRM_WAYS`, the tool description ~line 397), `src/mcp/resources.js:42`; extend `test/test_mcp_server.js` (the `ctxFor` block near line 694).

**Interfaces — Consumes:** `readLivePresence`, `chooseWindow`, `askWindow`. **Produces:** `BuildEnv` gains `presenceDir?: () => string` (default `path.join(configDir(), 'windows')`), `confirmDir?: () => string` (default `path.join(configDir(), 'xae-confirm')`), `confirmTiming?: {now?, sleep?, receivedTimeoutMs?, answerTimeoutMs?, pollMs?}` passed through to `askWindow`.

Decision tree when `confirmXaeBuild` is on (spec §3):
1. `chooseWindow(readLivePresence(presenceDir()).entries, slnPath)` → if a window: `askWindow({... cancelled: ctx.cancelled})`.
   - `build` → build. `cancelled` → return `'Cancelled.'`.
   - `cancel` → `CoreError('declined', \`The user declined the XAE build of ${what} in VS Code. Nothing was started.\`)`.
   - `timeout` → `CoreError('not-confirmed', \`No answer in VS Code within 10 minutes to the XAE build of ${what}. Nothing was started. ${CONFIRM_WAYS}\`)`.
   - `no-response` → if client has elicitation: today's elicitation path, result notes `The VS Code window did not respond, so the client was asked instead.`; else `CoreError('not-confirmed', \`The VS Code window that has ${what}'s solution open did not respond. Nothing was started. ${CONFIRM_WAYS}\`)`.
2. Else elicitation as today. 3. Else build.
- `CONFIRM_WAYS` becomes: `To build, the user either confirms it in the dialog TC Toolkit shows in their VS Code window or when the client asks (tick "Build now", then accept), or turns off ${CONFIRM_XAE_BUILD} in VS Code's user settings so builds are not asked about; do not change that setting yourself.` (the regex at `test/test_mcp_server.js:699` must still match).
- `resources.js:42` guide line names the VS Code dialog first.

- [ ] **Step 1: Write the failing tests** (in-process `ctxFor`, presence written with `writePresence` into the injected dir with `pid: process.pid`, `folders: [broot]`, and a fake responder from Task 3 with scripted `showModal`; `confirmTiming` with a fast fake clock): window answers Build → driver called once; Cancel → `declined`, driver not called, elicitation `request` never called; window present but silent + client with elicitation → elicitation asked; silent + no elicitation → `not-confirmed`, driver not called; cancel mid-wait then responder answers Build → driver not called, no files left in confirm dir; no presence → existing elicitation tests unchanged (they must still pass untouched); `confirmXaeBuild` off → no window asked.
- [ ] **Step 2:** `node test/test_mcp_server.js` → new cases FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `node test/test_mcp_server.js` → PASS; lint + typecheck.
- [ ] **Step 5:** Commit `feat(mcp): xae_build asks in the VS Code window first`.

### Task 5: Wire it into the extension, docs

**Files:** Modify `extension.js` (next to the unsaved-edits publisher, ~line 386, and `deactivate` ~line 681); `DEVELOPMENT.md` ("The MCP server": new files and the exchange); `docs/user-guide.md` ("AI agents (MCP server)": where the question appears, the Remote limit); `test/run.js` only if harnesses are not auto-discovered (check).

- [ ] **Step 1:** In `activate`, only when `vscode.workspace.isTrusted`: `prunePresence`, `createPresencePublisher({dir: presenceDir(), folders: () => (vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath)})`; subscribe `onDidChangeWorkspaceFolders` → `foldersChanged()`, `window.onDidChangeWindowState(s => s.focused && focused())`, and call `focused()` once if `vscode.window.state.focused`; `createXaeConfirmResponder({dir: confirmDir(), showModal: async (m, d) => (await vscode.window.showWarningMessage(m, {modal: true, detail: d}, 'Build')) === 'Build', notify: m => vscode.window.showInformationMessage(m)})`. On `onDidGrantWorkspaceTrust`, start both. Dispose both in subscriptions and in `deactivate`.
- [ ] **Step 2:** `npm run lint && npm run typecheck && npm test` → green, Coverage FULL where fixtures allow.
- [ ] **Step 3:** Update DEVELOPMENT.md and `docs/user-guide.md`.
- [ ] **Step 4:** Commit `feat: publish window presence and answer XAE confirmations in VS Code`.

### Task 6: Verify and hand over

- [ ] **Step 1:** `REQUIRE_FULL_SUITE=1 npm test`, `npm run lint`, `npm run typecheck` — all exit 0; record counts.
- [ ] **Step 2:** Hand check owed by the user (Windows, real VS Code + Claude panel): open the sample, ask the agent for an XAE build with `confirmXaeBuild` on → modal appears → Build builds; Cancel → `declined`; agent cancel while open → withdrawn notice. Write this checklist into the PR body.
- [ ] **Step 3:** HANDOFF.md (status, hand check owed), ROADMAP.md + `docs/roadmap.html` (phase), commit, push, open PR into `dev` (privacy grep of diff, messages, branch name and PR text first; no attribution lines).
