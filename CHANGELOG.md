# Changelog

## Unreleased

### New
- **An MCP server for AI coding agents.** A coding agent can now read, check and change a TwinCAT PLC
  project through TC Toolkit's own engine instead of hand-editing the XML: only the edited code block
  changes, GUIDs and `LineIds` are kept, and objects are registered in or removed from the `.plcproj` in
  the same step. It runs on your machine, offline, whether or not VS Code is open. Its tools:
  - **Read and navigate:** `list_projects`, `list_objects`, `read_object`, `find_symbol`, `references`,
    `hover`.
  - **Check:** `diagnostics` (the editor's language checks) and `compile` (the bundled compiler's check, as
    *Build Project* runs it, without C++ or g++).
  - **Write:** `write_object` (refused when the file changed since the agent read it), `create_object`,
    `create_member`, `create_folder`, `delete`.
  - **Build:** `xae_build`, a headless build through XAE (Windows with TwinCAT XAE; never activation) —
    off unless you allow it (below).
  - **Set up:** `create_project` (a new solution from the *Create New Project* templates),
    `install_agent_guide` (the project guide as `CLAUDE.md` / `AGENTS.md`) and `install_build_script` —
    neither ever overwrites a file.

  The server also gives the agent its rules on connect, the project and build guides as resources, and two
  prompts (`review-plc-change`, `add-function-block`). Renaming is not available to agents yet.
- **TC Toolkit: Connect AI Agent…** adds the server to Claude Code (for the user or as a project
  `.mcp.json`), Cursor, Windsurf, Claude Desktop and Codex, leaving their other servers alone, and lists what
  it wrote in the *TC Toolkit AI Agents* output channel. The entries run a launcher in `~/.tc-toolkit/mcp/`
  that always starts the TC Toolkit version you have installed, so an update needs no new entry.
- **VS Code's own agent mode (Copilot)** is offered the server automatically (VS Code 1.101 or newer).
- **Setting `tcToolkit.mcp.allowXaeBuild`** (*Settings → AI Agents*): lets agents build through XAE. **Off by
  default and read from your user settings only** — a workspace's settings cannot turn it on, nor can an
  environment variable once VS Code has written TC Toolkit's config (an agent that can edit its own client
  configuration can still get around it; see the user guide). Where the agent's client can ask, each build is confirmed by you
  in a one-field form (**Build now**: tick it and accept); a refusal says what the client answered.
- **Setting `tcToolkit.mcp.confirmXaeBuild`** (*Settings → AI Agents*): on by default; turn it off in your user
  settings if your agent's client cannot show the confirmation form. A workspace's settings cannot turn it off,
  and once VS Code has written TC Toolkit's config an environment variable can only turn it on.
- **One XAE build per solution, whoever starts it**: a *Build* or *Build and Activate through XAE* from VS
  Code and an agent's build of the same solution never run at once; the second is refused and told who is
  building.

### Changed
- **Your unsaved edits are protected from agents.** An agent's write to a file you have unsaved or unsynced
  edits in (or a delete of a folder holding one) is refused, and the agent is told to ask you to save or
  discard first.
- **When a file changes on disk under your unsynced edits**, the editor now keeps them instead of dropping
  them, and offers **Keep My Edits**, **Compare** (a diff of the file on disk against it with your edits) or
  **Discard My Edits**; saving while that conflict is open asks first. An edit whose method, property or
  action has gone from the file is kept until you discard it.
- **Stricter names in PLC Objects.** Creating or pasting an object or member refuses a keyword or an
  elementary type name (`IF`, `INT`, `STRING`, …), a name Windows reserves for a device (`CON`, `NUL`, …),
  and a method, property or action named like one the object already has (in any case). Folder names, when
  created or renamed, follow Windows' rules (no trailing dot or space, no reserved characters or device
  names).
- **Creating, deleting and moving objects is all-or-nothing**: when the `.plcproj` cannot be updated, the
  file change is undone and the error is shown, instead of leaving the two out of step. A new item with no
  `.plcproj` above it gets a warning.

### Fixed
- No false diagnostics for an enum value written without its type prefix, for the Event Logger's
  `TC_EVENTS` / `TC_EVENT_CLASSES`, or for the implicit members of an `ANY` input (`pValue`, `diSize`,
  `TypeClass`).

## 0.11.1

### New
- **On the VS Code Marketplace and Open VSX**: from this version TC Toolkit installs from the Extensions view
  (publisher `a-abushaqra`); the VSIX on GitHub Releases stays available.

### Changed
- **A shorter README and a full user guide** (`docs/user-guide.md`), with new screenshots of the editor and the
  Start Page.
- **Getting started** in the TC Toolkit sidebar and on the Start Page opens the user guide, offline.

## 0.11.0 (2026-11-16)

The first release as **TC Toolkit** (formerly "TwinCAT XML Viewer" / "TwinCAT PLC Toolkit"). Changes since 0.10.1:

### New
- **TC Toolkit sidebar and Start Page**: create a new TwinCAT 3 project (3.1.4024 or 3.1.4026), open a recent one, and run project actions from one place.
- **Build Project**: checks a PLC project with the bundled IEC 61131-3 compiler, fully offline. Problems appear in the Problems panel and as squiggles in the panes; conditional pragmas and the `.plcproj` compiler defines are honoured. Optionally writes the project as C++ and compiles it with g++.
- **Build and Activate through XAE** (Windows with TwinCAT XAE): builds with XAE's own compiler and activates the configuration on a runtime of this PC you pick and confirm. It offers to change a solution's stale target, recognises the 3.1.4026 user-mode runtime's current AMS Net ID, and installs the PLC program as a boot project with autostart, so the PLC runs right after activation.
- **Online monitoring over ADS**: live values next to the code, a **PLC Watch** view (its own tab in the bottom panel, or in the sidebar), confirmed one-off writes, and **Start / Stop PLC**, confirmed each time. A code check blocks writes when the PLC runs a different build.
- **TwinCAT 3.1.4026 user-mode runtime**: when its router refuses the connection, Go Online switches to TwinCAT's own ADS DLL by itself, and *Local runtime* finds the user-mode runtime's AMS Net ID.
- **Language server**: diagnostics respect `{IF}` pragmas; pragma hover, rename, nested comments; faster indexing; library declarations for the compiler.
- **Buttons where you work**: Build, Build and Activate, Go Online / Offline and Show Activation Targets on the editor tab, the PLC Objects header and the Start Page.
- **Settings for the ADS DLL locations** (`tcToolkit.adsDll.*`), for machines where TwinCAT is installed elsewhere; a missing DLL's message offers *Open Setting*.

### Changed
- **New look**: a slim editor header that follows your VS Code theme (path, type tag, status, a one-click Build button and an **Actions** menu for everything else), a matching Start Page, and a new TC logo.
- **Settings keys are now `tcToolkit.*`**; existing values are moved over once, automatically.
- **The bundled compiler is at fork release N**: TIME, DATE, TOD and DT are 4 bytes as on the PLC; division by zero, a bad index or a NULL dereference are run-time faults naming the POU and line; a plain STRING is 80 characters under the TwinCAT profile.
- **Licence**: AGPL-3.0-or-later.

### Fixed
- PLC Watch values update steadily, without the flashing progress bar.
- Writes are no longer blocked as "edited since the last build" after a body-only change was built.
- *Show Problems* on a build summary opens the Problems panel directly.
- Generate ST writes each project's files into its own `ST_Files` folder and works in multi-project workspaces.

### Known issues
- The compiler accepts a few forms that the generated C++ does not build (g++ reports them); see the README's "Known limitations".
- Online monitoring's user-mode fallback, Build through XAE and Build and Activate are Windows-only.

## 0.10.1
- Structures that EXTEND a structure from the project's own DUTs are resolved.
