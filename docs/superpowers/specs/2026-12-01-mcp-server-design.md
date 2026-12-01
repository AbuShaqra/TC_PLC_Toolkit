# TC Toolkit MCP server — design

**Status:** approved by the user (2026-12-01) with the review amendments folded in below; roadmap item R16.
**Built**, phases 1–6 (PRs #54–#60, then the phase 6 docs). This file records the design as
approved; where the build settled a detail differently, the code and DEVELOPMENT.md "The MCP server" win.
Settled in the build: `xae_build` is left out of `tools/list` off Windows *and* refused if called there;
it has no XAE Shell pre-check or substitution and a stall keeps waiting until the timeout; `compile` and
`xae_build` name files with unsaved edits rather than refusing; the gate `tcToolkit.mcp.allowXaeBuild` is
`scope: application` and taken from `config.json` alone once that file exists; Claude Desktop's entry gets
`--root`, since that client has no project folder; when the recorded install is gone, the launcher first
looks for a copy of the same or a newer version before it exits non-zero. User documentation:
`docs/user-guide.md`, "AI agents (MCP server)".

## Intent

Ship an MCP server inside the TC Toolkit VSIX so that any coding agent (Claude Code, Cursor, VS Code
Copilot agent mode, Codex, Claude Desktop, …) can work on a Beckhoff TwinCAT 3 PLC project **through
the toolkit's own engine**, never by hand-editing the XML. The failure this exists to prevent: an agent
that rewrites a `.TcPOU` wrapper, mints a bad GUID, drops `LineIds`, or adds a file without its
`<Compile>` entry, leaving a project TwinCAT rewrites or refuses.

What the user asked for (2026-12-01), in their words: the agent should *know the syntax and how to
write with the XML wrappers, register the changes, delete or add files without breaking the plcproj,
and use the bundled compiler or build with XAE Shell if asked to*. Also: *include or use the files
under `templates/`*.

## Goals

1. **Knowledge.** The agent knows ST, the TwinCAT dialect and the object file formats before it acts.
2. **Safe code edits.** Read and replace the declaration / implementation of any component (POU, method,
   property accessor, action, transition, GVL, DUT, interface) with every byte outside the edited CDATA
   block unchanged.
3. **Safe structure edits.** Create and delete objects (FB, PROGRAM, FUNCTION, INTERFACE, GVL, DUT),
   physical and virtual folders, and methods / properties / actions inside a POU, with the `.plcproj`
   kept in sync in the same operation.
4. **Checking.** A fast language-server diagnostics pass; the bundled STruC++ compile check by default;
   an XAE Shell build **only when the user asks for one** (Windows with XAE installed).
5. **Works everywhere.** Any MCP client, whether or not VS Code is open.

## Non-goals (v1)

- Online/ADS features (watch, write, start/stop the PLC). The agent never touches a running machine.
- Activation (`twincat.xaeBuildAndActivate`). Build only.
- Rename. The rename engine needs its own review for headless use; it is the first follow-up. Until then
  the guide's "a rename is never a find-and-replace" rule stands and the agent is told rename is not
  available through the server. *(Claude's call — see "Calls made".)*
- Visualisations, task configs, `.tsproj` / I/O editing.
- An npm-published standalone package. The layout must not prevent it later.

## Anti-goals (failures even if it "works")

- Any write to a `.Tc*` object file that changes bytes outside the intended CDATA block or inserted/removed
  element. (A `.plcproj` need not stay byte-identical when entries are registered or removed; it must stay
  well-formed and work in TwinCAT — user, 2026-12-01.)
- A tool that reports success while the `.plcproj` is out of sync with the files on disk.
- A server write that silently overwrites unsaved edits the user has open in the TC Toolkit editor.
- A write outside the project the server was started for.
- Two implementations of add/delete (tree view vs. server) that drift apart.
- "TwinCAT" naming the server or any of its user-visible text (trademark rule, CLAUDE.md).

## Constraints (from the repo)

- Plain CommonJS, no build step; `npm run typecheck` and `npm run lint` must pass on the new code.
- `sample/` diagnostics stay at zero; byte-exact XML writes (CLAUDE.md "Design constraints").
- `engines.vscode` stays `^1.66.0`; anything newer is feature-detected.
- The compiler needs Node ≥ 22 (`MIN_NODE_MAJOR`, `src/compileCheck.js:37`), found by `findNode`.
- XAE builds need Windows, PowerShell and an installed XAE Shell; the driver is
  `resources/xae/build-plc-project.ps1` (`-Json` event protocol, parsed by `src/xaeBuild.js`).
- Multi-project workspaces: every index and every write is scoped to one `.plcproj`
  (`.claude/memory/multi-project-workspaces.md`).
- Privacy rule (CLAUDE.md): nothing from a private repository in code, tests, docs or artifacts.

## Lessons from a real project (2026-12-01, generic form)

The engine was run read-only over a real TwinCAT 3.1.4024 project that compiles (about 100 objects,
almost 400 components). Recorded here without names, code or data, by the user's leave.

**What held.** Every object parsed. Writing each declaration and implementation back unchanged gave
byte-identical files, UTF-8 BOM and CRLF included. The write path the server builds on is sound.

**What failed: diagnostics on correct code.** 30 false alarms, from three engine gaps (ROADMAP Backlog,
"Diagnostics false alarms on correct code"):
1. enum values used without the type prefix, from an enum that is not `qualified_only`;
2. the Event Logger's generated `TC_EVENTS` type, which is in the `.tmc`;
3. the implicit `pValue` / `diSize` members of an `ANY` input.

An agent told to "run diagnostics after every edit" would try to "fix" working code. So these gaps are
**fixed before phase 2 ships the `diagnostics` tool** (Delivery, step 1b). Until then, and for any gap
found later, the tool's description calls its findings advisory: the compiler check decides.

**What the project's shape requires:**
- **The solution can sit in a subfolder** of a larger, multi-language repository. Project discovery
  searches down from the root; it does not assume the `.sln` is at the top.
- **The solution can contain HMI projects** (`.hmiproj`) with thousands of web files, plus `Packages/`
  and engineering-server folders. Discovery and scans skip them; no tool touches them.
- **Build outputs and compile info can be committed** next to the solution (`*.app`, boot archives,
  `_CompileInfo/`). They are ignored and never written.
- **Folder names can contain spaces and nest deeply.** Every path-taking tool and test covers both.
- **Object-oriented code is the norm:** many methods, mostly get-only properties, interfaces,
  `EXTENDS`, `REFERENCE TO`. `create_member` supports a property with only a getter (or only a setter).
- **Projects may have no agent guide at all,** which `install_agent_guide` covers.

## Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| **A** | **Standalone stdio MCP process** reusing the VS Code-free engine modules; the VS Code-bound object/`.plcproj`/compile/build logic is first moved into a shared VS Code-free core that the extension also uses | Works with every client and without VS Code; one implementation of every write. Costs a refactor up front and a second project index while VS Code is also open | **Chosen by the user (2026-12-01)** |
| B | MCP over local HTTP inside the running extension host, calling the existing commands | No refactor; dead when no VS Code window has the project open, one server per window, terminal agents get nothing | Rejected |
| C | Knowledge only: guide as instructions/resources plus a validate tool; the agent edits XML itself | Cheapest; is exactly the failure the server exists to prevent | Rejected |

## Architecture

```
 MCP client (Claude Code / Cursor / Copilot / …)
        │  stdio, JSON-RPC (MCP)
        ▼
 src/mcp/server.js ── protocol + tool/resource/prompt registry
        │
        ├── src/core/         NEW: VS Code-free operations, shared with the extension
        │     project.js        locate .plcproj, solution, project root; path confinement
        │     objects.js        create/delete objects, folders, methods/properties/actions
        │     (src/plcProjText.js, EXTENDED: <Compile>/<Folder> register/unregister, text-level;
        │      the .plcproj stays well-formed, not byte-identical — see Anti-goals)
        │     compile.js        compile-check orchestration (check unit, defines, library decls)
        │     xaeBuild.js       XAE driver spawn + event reduction → problems
        │     fsio.js           the single read/write path (atomic write, conflict check)
        │
        └── existing VS Code-free modules: xmlParser, stConverter, lsp/features,
              lsp/workspaceScan, lsp/xmlIndexer, lsp/libsymbols, compileCheck,
              xaeBuild (pure parts), projectTemplate
```

The extension's commands (`src/commands/objectCommands.js`, `src/plcProjHelper.js`,
`src/commands/compileCommands.js`, `src/commands/xaeBuildCommands.js`) become thin VS Code adapters over
`src/core/`: they keep the UI (pickers, notifications, Problems, progress) and delegate the work. This is
the step that makes "one implementation of add/delete" true; existing tests guard it, and it ships
before any server code. **Scope note:** this is more than wrapping. The end-to-end compile and XAE-build
orchestration lives in the two command files and reads VS Code settings directly
(`compileCommands.js:356`), so settings become parameters of the core functions.

**Structure edits are transactional.** Today a delete is two separate steps: unregister, then delete the
file (`objectCommands.js:145-146`, the same in `treeDragAndDrop.js:163-167`). A failure between them
leaves the project half-changed. `core/objects` stages every file and `.plcproj` change, applies them
together, and rolls back to the staged originals if any write fails. It follows the pattern
`src/renameTransaction.js` already uses. The extension gets the same guarantee through the adapters.

**Writes and open editors.** Today the extension writes through `vscode.workspace.applyEdit` + `save()`
(`objectCommands.js:595`), so VS Code's documents stay in step. The server writes the file directly
(`src/core/fsio.js`: read → modify → compare against what was read → atomic write). The extension must
then (a) reload a TC Toolkit editor whose file changed on disk and that has no unsaved edits, and (b)
when it *does* have unsaved edits — including pending webview edits (`src/pendingEditsStore.js`) — keep
them and tell the user the file changed underneath, never overwrite either side silently. How the
custom editor behaves today on an external change is **unverified** and is the first thing the builder
checks, in a real VS Code (`.claude/memory/stubbed-vscode-is-not-vscode.md`).

**Unsaved edits block agent writes (user decision, 2026-12-01).** In Manual Sync the editor's pending
edits live in VS Code's `workspaceState` (`src/pendingEditsStore.js`). An external write changes the file's
fingerprint, and that silently discards them (`:113`, `:136`). So the extension publishes the files that
currently have unsaved or pending edits to a small state file next to `config.json`, updated whenever
that set changes. Every server write tool reads it first and **refuses** to write a listed file. The
refusal names the file and tells the agent to ask the user to save or discard. A dirty TextDocument
counts too.

*Stale* is defined, not guessed: each window writes its own entry with its process id and a heartbeat
(refreshed every 30 s and on every change). An entry counts only while its process is alive and its
heartbeat is under two minutes old; dead or expired entries are ignored. When no live entry remains (no
VS Code running), nothing is listed and writes proceed.

**Edits saved while VS Code was closed are kept, not dropped.** `src/pendingEditsStore.js` discards a
component's pending edits when the file's fingerprint changed (`:113`, `:136`). A server write made while
VS Code was closed would therefore lose them silently on the next open. The extension changes this: a
fingerprint mismatch keeps the pending edits and shows them as a conflict ("the file changed on disk
since these edits were made"), offering to apply them, compare, or discard. This ships with phase 3.
**Refined in phase 3 (user decision, 2026-12-01):** edits whose blocks the outside change left untouched
are re-applied onto the new text silently; only an edited block the change also touched (or removed) is a
conflict. Nothing is overwritten either way.

**Deletes are permanent (user decision, 2026-12-01).** Server deletes remove the files outside the
trash; recovery is through git. The `delete` tool's description and result say so. The extension's tree
view keeps deleting to the OS trash; the shared `core/objects` takes the actual remove as a parameter,
so each side chooses its own.

**Project scope.** The server serves one project root: `--root <dir>` if given, else the client's
working directory, else MCP *roots* where the client supports them. Every path a tool receives is
resolved and must stay inside that root; anything else is refused.

**Settings.** The server has no VS Code settings. The extension writes the settings the server needs to
the launcher's `config.json` on activation and whenever they change:
- compiler path and Node path;
- the XAE options;
- the diagnostics configuration it pushes to the language server (`custom/setDiagnosticsConfig`), so the
  `diagnostics` tool matches what the editor shows.

The file is per user. The last activating window wins, and it records the install path, extension
version, the writing window's workspace folder and a timestamp. The server's instructions and every
`compile` / `xae_build` result name which window's settings are in use, so two windows with different
settings cannot swap the server's behaviour silently. A project-local `.vscode/settings.json` is not consulted in v1. When there is
no `config.json`, the server falls back to its own discovery (`findNode`, the bundled compiler,
`xaeShellDetect`).

**Diagnostics engine.** `src/lsp/server.js` opens IPC as soon as it is loaded, and it holds the readiness
gate and the on-demand library registration. So the MCP server **spawns it as a child over Node IPC**,
exactly as the extension does, and sends it the same `custom/*` requests. It does not refactor it. The
gated scan code (`test_scan_readiness`, `test_server_ipc`) stays untouched.

## The MCP surface

### Instructions (sent on connect)

A short block: what the server is, and the rules that matter most — edit only through the tools; never
write a `.Tc*` or `.plcproj` file directly; an unresolved name is usually a library symbol; rename is not
available; run `diagnostics` after edits and `compile` before declaring done; build with XAE only when
the user asks. It points to the guide resources.

### Resources

| URI | Source |
|---|---|
| `tc-toolkit://guide/project` | `templates/twincat-project-CLAUDE.md`, with an MCP preface prepended at serve time (below) |
| `tc-toolkit://guide/project/<section>` | one `##` section of the same file each |
| `tc-toolkit://guide/build` | `templates/build_plc_project.md` |
| `tc-toolkit://project/objects` | the project's object tree (same model as `src/objectsTreeModel.js`) |

**One source for the guide.** The file stays as it is (written for an agent editing by hand). The
server prepends a short preface: "in this session, do what this guide describes through the tools; the
guide explains *why*". No second copy to drift.

### Tools (v1)

| Tool | Does | Engine |
|---|---|---|
| `list_projects` | `.plcproj` files under the root, with solution and TwinCAT version | `twincatWorkspace`, `solutionMap` |
| `list_objects` | objects, folders and components of one project | `objectsTreeModel` |
| `read_object` | one component's declaration and implementation ST (pane-local line numbers) | `xmlParser.parseTwinCatXml` |
| `write_object` | replace a component's declaration and/or implementation; `expected_version` (the version `read_object` prints) is required (user decision, 2026-12-01); returns the diagnostics for that file | `xmlParser.replaceComponentCdata` via `core/fsio` |
| `create_object` | new FB / PROGRAM / FUNCTION / INTERFACE / GVL / DUT (+ optional initial ST) in a folder, registered in `.plcproj` | `core/objects`, `core/plcproj` |
| `create_member` | method / property (+ accessors) / action inside a POU | `xmlParser.insertComponentIntoXml` etc. |
| `delete` | object, member, physical or virtual folder; unregistered in the same operation | `core/objects`, `core/plcproj` |
| `create_folder` | physical or virtual folder | `core/objects` |
| `diagnostics` | language-server diagnostics for a file or the whole project | `lsp/features` over `lsp/workspaceScan` |
| `find_symbol` / `references` / `hover` | navigation, library and `.tmc` symbols included | `lsp/features` |
| `compile` | bundled STruC++ check of one project; problems mapped to file, component, pane, line. **No C++ generation and no g++ step in v1**; the instructions say this is the language check, not the C++ build | `core/compile` |
| `xae_build` | XAE Shell build, headless; problems mapped the same way. Absent (not listed) where XAE cannot run. **Gated:** off unless the setting `tcToolkit.mcp.allowXaeBuild` is on; when the client supports MCP elicitation the server also asks the user to confirm each run, otherwise the setting alone decides. A tool description cannot make an agent wait for the user | `core/xaeBuild` |
| `create_project` | new solution + PLC project from `resources/templates/tc3.1.40xx/` | `projectTemplate.createProject` |
| `install_agent_guide` | write `templates/twincat-project-CLAUDE.md` into the project as `CLAUDE.md` or `AGENTS.md`; never overwrites — if the file exists, returns the text for the agent to merge | file copy |
| `install_build_script` | copy `templates/build_plc_project.{ps1,bat,md}` and `test-resolve-twincat-target.ps1` into the project | file copy |

Every write tool returns what it changed (files touched, components added/removed, `.plcproj`
entries) so the agent can report it. Write tools refuse, with a reason, when the file changed between
read and write.

### Prompts

`review-plc-change` (diagnostics → compile → summary) and `add-function-block` (guided create). Small;
prompts are optional in most clients.

## How clients connect

- **Stable launcher.** On activation the extension writes `~/.tc-toolkit/mcp/launch.js` (and
  `config.json`). The launcher loads `src/mcp/server.js` from the extension install recorded in
  `config.json`, so client configs never name a versioned folder. If the recorded install is gone, it
  says so on stderr and exits non-zero.
- **Runtime.** `node` from PATH when it is new enough to run the *server*; otherwise VS Code's own
  executable with `ELECTRON_RUN_AS_NODE=1`. (The compile tool still finds Node ≥ 22 for the compiler
  through `findNode`.)
- **VS Code Copilot:** registered through `vscode.lm.registerMcpServerDefinitionProvider` when the API
  exists (feature-detected; no `engines` bump). This also needs the `contributes.mcpServerDefinitionProviders`
  entry in `package.json` with the provider id; older VS Code ignores the unknown contribution.
- **Command "TC Toolkit: Connect AI Agent…"**: a quick-pick of Claude Code (user scope or a project
  `.mcp.json`), Cursor, Windsurf, Claude Desktop, Codex. It merges a `tc-toolkit` entry into that
  client's config, never touching other entries, and shows the file it changed. Config locations are
  re-checked against each client's documentation when built.

## Testing

- New harnesses under `test/`, run by `npm test`:
  - core refactor: the existing object/rename/compile/XAE tests stay green unchanged (they are the
    proof the adapters still do what they did);
  - protocol: spawn the server over stdio, initialize, list tools/resources, call each tool;
  - write safety: every write tool on a copy of `sample/` — bytes outside the edited region identical,
    `.plcproj` consistent with the files, sample diagnostics still zero afterwards;
  - confinement: paths outside the root refused;
  - shapes seen in real projects, on synthetic fixtures: a solution in a subfolder, an HMI project in
    the solution (skipped), folder names with spaces, BOM + CRLF files, get-only properties;
  - conflict: a file changed between read and write is refused.
  - unsaved-edit state: a live window's listed file is refused; a dead process or an expired heartbeat
    is ignored;
  - pending edits survive an external write (shown as a conflict, not dropped);
  - `xae_build` is refused while `tcToolkit.mcp.allowXaeBuild` is off.
- `xae_build`: contract-tested against recorded driver output (as `test_xae_driver_contract.js` does);
  a real XAE run is a Windows check by the user.
- The open-editor reload/conflict behaviour: checked by hand in a real VS Code.
- An end-to-end run from Claude Code against `sample/`.

## Delivery

One roadmap item (proposed **R16**, after R11), in phases, each its own PR into `dev`:

1. **Core extraction** — `src/core/`, adapters, no behaviour change.
1b. **Diagnostics false alarms** — the three engine gaps above, each with a synthetic test (separate PR;
   may run in parallel with step 1).
2. **Server + read-only surface** — protocol, instructions, resources, `list_*`, `read_object`,
   `diagnostics`, navigation.
3. **Write tools** — `write_object`, `create_*`, `delete`, conflict handling, editor reload.
4. **Compile and XAE build tools.** Until phase 5 the server reads its settings from environment variables
   named after the keys (`src/mcp/settings.js`), else the defaults.
5. **Connecting** — launcher, Connect command, Copilot registration, `create_project`, the `install_*`
   tools. From phase 4's review: `config.json` must take precedence over the environment for
   `tcToolkit.mcp.allowXaeBuild` (an agent that can edit a project `.mcp.json` can set the environment
   gate), and `xae_build` must not start while a VS Code XAE build of the same solution runs (today it is
   one build at a time per server only).
6. **Docs** — DEVELOPMENT.md (architecture, tests), user guide, CHANGELOG, ROADMAP + roadmap page.

## Calls made (Claude's, open to correction)

- Protocol layer **hand-written** (stdio, newline-delimited JSON-RPC, pinned MCP protocol version) rather
  than `@modelcontextprotocol/sdk`: the SDK brings a dependency tree into the VSIX; the toolkit already
  prefers small dependency-free readers (`libsymbols.js`). Revisit if the hand-written layer grows past
  a few hundred lines. Its minimum, each covered by the protocol harness: the `initialize` handshake with
  protocol-version negotiation and `notifications/initialized`; `ping`; `notifications/cancelled`;
  `tools/list`, `tools/call`, `resources/list`, `resources/read`, `prompts/list`, `prompts/get`; tool
  failures returned as results with `isError: true` (JSON-RPC errors only for protocol faults); nothing
  but protocol messages on stdout, logs on stderr.
- Rename deferred to the first follow-up.
- Server name `tc-toolkit`; tool names as above.
- Guide kept as one file with a served preface.
- `xae_build` hidden where it cannot run, not listed-and-failing; gated by a setting (and elicitation
  where supported).
- Settings passed through `config.json` (per user, last activation wins), not by reading VS Code's settings files.
- `compile` is the STruC++ check only; C++ generation and g++ stay out of v1.
- Diagnostics run by spawning the existing `src/lsp/server.js` over IPC, not by refactoring it.
- `.plcproj` register/unregister goes into `src/plcProjText.js`, not a new module.
- Structure edits are staged and rolled back on failure, for the server and the extension alike.

## Left to the builder

File and function names inside `src/core/`; the exact instruction text; how pane-local line numbers are
presented in `read_object`; the prompt texts; the launcher's runtime probe.
