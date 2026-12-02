# XAE build confirmation in the VS Code window — design

**Status:** approved by the user (2026-12-02), with the builder check's three gaps settled below (marked
"my call"). Follow-up to roadmap item R16 (the MCP server). Plan:
`docs/superpowers/plans/2026-12-02-xae-confirm-in-vscode.md`.

## Intent

When an agent calls the MCP tool `xae_build` and `tcToolkit.mcp.confirmXaeBuild` is on, the user must see
the question and answer it. Today the server asks through MCP elicitation (`elicitation/create`,
`src/mcp/buildTools.js` `buildSolution`). **Claude Code's VS Code chat panel advertises elicitation but
cannot show the form: it answers `{"action":"decline"}` without showing anything** (Claude Code changelog
2.1.333: "Added a notice when an MCP server asks for input that the panel cannot show, which was declined
silently"; reproduced three times on 2026-12-02, every answer `decline`, no prompt seen). So a user of that
panel can only build by turning the confirmation off.

The fix (user's choice, 2026-12-02): **the TC Toolkit extension asks the question itself, in a modal dialog
in the user's VS Code window**, carried over the shared folder the server and the extension already use.
The question then works with every agent client (Claude panel, Claude CLI, Copilot, Cursor), whatever it
can render.

## Goals

1. With a live VS Code window that has the project open, every confirmed `xae_build` shows one modal dialog
   in that window, and builds only on the user's **Build**.
2. No live window: today's behaviour, unchanged (elicitation where the client advertises it; no question
   where it does not).
3. A cancelled tool call stops waiting at once; nothing is built from a late answer.
4. Clear results: the agent learns whether the user declined, did not answer, or no window could ask, and
   what the user can do.

## Non-goals

- Changing when a confirmation is needed (`allowXaeBuild` and `confirmXaeBuild` keep their meaning and
  their trust rules in `src/mcp/settings.js`).
- Confirming anything other than `xae_build` (the write tools do not ask today).
- Fixing Claude Code's panel. (Report it upstream separately.)

## Anti-goals (a failure even if it works)

- **Stray dialogs.** A question shown in several windows, or one that stays answerable after its request
  died, and then builds or claims to.
- **A build the user did not confirm** because an answer was matched to the wrong request.
- **A hang.** An agent waiting forever because the window never saw the request.

## Constraints

- The server runs without VS Code and without `vscode`; the extension and the server share only the folder
  `mcpDir()` (`~/.tc-toolkit/mcp`, or `TC_TOOLKIT_MCP_DIR`).
- Plain CommonJS, no build step; the shared modules stay vscode-free so `test/` runs them under plain Node
  (the pattern of `src/core/unsavedEdits.js` + `src/unsavedEditsPublisher.js`).
- **VS Code cannot close a modal from code**, so exactly one window may be asked per request.
- **Trust limit (stated, not solved):** whoever can write the shared folder can write an answer, as they
  can already write `config.json` or point `TC_TOOLKIT_MCP_DIR` elsewhere (`src/mcp/settings.js` header).
  The confirmation protects against an agent's mistake, not against a hostile process on the machine.

## Approaches

- **A. Request and answer files in the shared folder — chosen (user, 2026-12-02).** Windows publish a
  presence file; the server writes a request for one window, which shows the modal and writes the answer;
  the server polls. Reuses the atomic-write, heartbeat and dead-process rules of `unsavedEdits.js`; fully
  testable under Node. Cost: up to ~250 ms polling delay, irrelevant next to a minutes-long build.
- **B. A local socket served by each window**, its address in the shared folder. Instant, but a server in
  every window, Windows named-pipe handling and reconnection cases: more to get wrong for no visible gain.
- *Dropped:* the server as a client of the extension's language server (the MCP server must run without
  VS Code and is a separate process by design).

**Dialog form — modal (user, 2026-12-02)** rather than a notification with buttons, which hides itself in
the notification centre after a few seconds and leaves the agent waiting.

## Design

### 1. Window presence (new, `src/core/windowPresence.js`, vscode-free)

Each window with TC Toolkit active keeps `<mcpDir>/windows/<pid>.json`:
`{version: 1, pid, heartbeat, folders: [abs paths], focusedAt, confirms: 1}` — `confirms` says the window
answers XAE confirmation requests (protocol version; a reader ignores a window without it).

- Published by every window where TC Toolkit is active **in a trusted workspace** (my call: it costs one
  small file, and a setting or an MCP-setup gate would only add a way for the question to vanish again;
  `allowXaeBuild` off already stops a build before any question). Restricted Mode publishes nothing.
- Written at activation, on `workspace.onDidChangeWorkspaceFolders`, on `window.onDidChangeWindowState`
  when the window gains focus (`focusedAt = now`), and every `HEARTBEAT_MS` (30 s) regardless; removed on
  deactivate. Same freshness rule as `unsavedEdits.readLiveStates`: process alive **and** heartbeat under
  `STALE_MS` (120 s). Dead entries pruned at activation. `isProcessAlive` and `pathKey` are reused from
  `unsavedEdits.js`, not copied.
- **Choosing the window** for a solution: the live windows with a folder equal to or above the `.sln`'s
  folder (`pathKey` comparison, so case and links do not matter on Windows); of those, the latest
  `focusedAt`, ties by the newest heartbeat.

### 2. The request/answer exchange (new, `src/core/xaeConfirm.js`, vscode-free)

Folder `<mcpDir>/xae-confirm/`. Ids are `crypto.randomUUID()`.

- **Request** `<id>.request.json` (server, atomic):
  `{version: 1, id, serverPid, windowPid, sln, what, createdAt, expiresAt}` (`what` = the text results
  already use: `TcToolkitSample.sln (Release | TwinCAT OS (x64))`).
- **Received** `<id>.received.json` (window, atomic, written as soon as it sees the request, even while
  another dialog of its own is open and this one waits in its queue): `{id, windowPid, at}`. It stops
  the server's 15 s "is the window there?" clock (my call, from the review: a queued request must not
  time out while the user answers the first one).
- **Shown** `<id>.shown.json` (window, atomic, written just before the modal opens): `{id, windowPid, at}`;
  informational (results say whether the user ever saw the question).
- **Answer** `<id>.answer.json` (window, atomic): `{id, windowPid, answer: 'build' | 'cancel', at}`.
- The server deletes all four files when it stops waiting (answer, cancel, expiry, error). The extension
  prunes files whose request's `serverPid` is dead or whose `expiresAt` passed, at activation and before
  each scan.

### 3. Server side (`src/mcp/buildTools.js` `buildSolution`)

Order, when `confirmXaeBuild` is on:

1. **A window can ask** (step 1's choice found one): write the request with `expiresAt = now + 10 min`;
   poll every 250 ms for `received`/`answer`; the tool's cancel ends the wait at once (as the elicitation
   race does today).
   - `answer: 'build'` with matching `id` and `windowPid` → build.
   - `answer: 'cancel'` → refuse, code `declined`: "The user declined the XAE build of … in VS Code."
   - **No `received` within 15 s** (the window is hung, or missed the request) → delete the request; then
     ask by elicitation if the client advertises it, **otherwise refuse** with code `not-confirmed` ("the
     VS Code window did not respond"). Once a window was chosen, the server **never** falls through to
     step 3 (my call, from the review: that path would build with nobody asked — an anti-goal).
   - `received` but no answer by `expiresAt` → refuse, code `not-confirmed`: "No answer in VS Code within
     10 minutes."
2. **Else, the client advertises elicitation** → today's form, unchanged.
3. **Else** (no window was chosen *and* no elicitation) → build without a question (today's behaviour).

`CONFIRM_WAYS` and the guide line in `src/mcp/resources.js` name the VS Code dialog first.

### 4. Extension side (new `src/xaeConfirmResponder.js`, vscode-free; wired in `extension.js`)

- Polls `<mcpDir>/xae-confirm/` every 1 s for requests whose `windowPid` is this extension host. Polling only, no `fs.watch` (build-time
  ruling, 2026-12-02): a real watcher on a folder that is later deleted aborts libuv on Windows, which would
  take the extension host down.
- One dialog at a time; a second request for this window waits until the first is answered (requests are
  rare; queueing beats two stacked modals).
- Before opening: re-read the request; skip it if expired or its server is dead. Writes `shown`, then
  `vscode.window.showWarningMessage(message, {modal: true, detail}, 'Build')` (injected as `showModal`):
  - message: "An AI agent asks to build TcToolkitSample.sln (Release | TwinCAT OS (x64)) with the XAE Shell."
  - detail: "Headless; it may take several minutes. It never activates or downloads to a PLC."
  - **Build** → `answer: 'build'`; Cancel / Escape / closing → `answer: 'cancel'`.
- **Late answer:** if, when the user answers, the request file is gone (the agent cancelled or it expired),
  write nothing and show an information message: "That build request was already withdrawn; nothing was
  built." (This is what the modal cannot do for itself.)

## Tests (all under `npm test`, plain Node)

- `test/test_window_presence.js`: write/read/stale/dead/prune; window choice (equal folder, ancestor folder,
  unrelated folder, case-different path on win32, focus order, no `confirms` field ignored).
- `test/test_xae_confirm.js`: the exchange with an injected clock and `showModal` — build, cancel, no
  `received` in 15 s → elicitation fallback or refusal (never a build), a queued second request past 15 s
  still answered, expiry, tool cancel mid-wait (files removed, late answer ignored and the
  "withdrawn" notice shown), wrong `id`/`windowPid` answer ignored, two requests queued, dead-server prune.
- `test/test_mcp_server.js` (extend): `xae_build` with a fake responder window builds on `build`, refuses on
  `cancel`, falls back to elicitation when no window, and the existing elicitation cases still pass.
- Browser/dev-host: none needed (no webview change); a hand check in real VS Code with the Claude panel is
  owed: the modal appears, Build builds, Cancel refuses.

## Docs and tracking

DEVELOPMENT.md "The MCP server" (new files, the exchange); `docs/user-guide.md` "AI agents (MCP server)"
(where the question appears); ROADMAP.md + `docs/roadmap.html` (new item, R16 follow-up); HANDOFF.md
(the Claude panel finding); `.claude/memory/` (a note: Claude Code's VS Code panel declines elicitation
silently — never rely on elicitation alone for a needed yes).

## Left to the builder

File and function names inside the new modules; the exact poll/heartbeat constants within the values
above; result wording beyond the lines quoted.
