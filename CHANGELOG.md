# Changelog

## 0.13.0

### New
- **A newer bundled compiler: the fork's S18 batch H and S19** (`development` `ff326fdd`). It adds TwinCAT's
  derived-function-block references (`REFERENCE TO` a base FB from a derived instance in `REF=`, call inputs,
  FB_init arguments and `REF_TO`), the query operators `__QUERYINTERFACE` and `__QUERYPOINTER` behind the new
  `query_interface` and `query_pointer` features, and library TYPE aliases of `REFERENCE TO`.
- **The `twincat3` profile turns on `query_interface` and `query_pointer`.**
- **The editor highlights and completes the query operators**: `__QUERYINTERFACE` and `__QUERYPOINTER` are painted
  as predefined system functions and offered as Function completions, like the other standard calls.

### Changed
- **Stricter REF_TO rules in the compiler.** A `REF_TO` target takes `REF(...)`, another reference or 0 — not a
  value: a STRUCT, FB, ARRAY, STRING, enum, interface, BOOL or REAL is refused in a store, an output capture and an
  initial value, including alias and multi-level spellings. A REF_TO output captured into anything but a REF_TO or
  a 64-bit integer is refused, with the same rule for FB and FUNCTION outputs.
- **Operand checks**: address operands of `ABS`/`NEG`, pointer operands of shift/rotate/bitwise forms and of binary
  `AND`/`OR`/`XOR` are refused; a CASE lowered to comparisons by a library constant accepts a SHL/ROL constant
  label; a POU-local constant in an inline enum is scoped to its POU and folded.
- **A variable named like a vendor operator** (`__QUERYINTERFACE`, `XSIZEOF`, `__ISVALIDREF`) is a clear
  "not a function" error instead of a call that fails later.
- **Platform-type aliases** such as `TYPE XA : __XWORD` emit their real C++ wrapper and compare with `ADR`.

### Fixed
- Library `REFERENCE TO` aliases bind in `REF=`, `REFERENCE TO` inputs and `REF(x)`/`NULL` initial values.
- `REF_TO` output captures compare the target type, STRING length and derived FB base, and no longer accept a
  value on either side; alias types and two-level references are covered.
- An address compared with an `__XWORD` (or its alias) is compared at address width and compiles.

### Known issues
- Unchanged: an FB instance held only in a FUNCTION/METHOD local is not checked; alias-vs-alias of the same C++
  target is refused; G7's library-slot wording and G9's typed-`p^` cost.
- From S19: a global REF_TO initial value that is a FUNCTION/METHOD call is accepted without checking its result
  type; address operands of MAX/MIN/LIMIT/SEL beyond ABS/NEG keep their existing store checks only.

## 0.12.0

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
- **TC Toolkit: Connect AI Agent…** (also on the Start Page and in the PLC Objects title bar) adds the server to Claude Code (for the user or as a project
  `.mcp.json`), Cursor, Windsurf, Claude Desktop and Codex, leaving their other servers alone, and lists what
  it wrote in the *TC Toolkit AI Agents* output channel. The entries run a launcher in `~/.tc-toolkit/mcp/`
  that always starts the TC Toolkit version you have installed, so an update needs no new entry.
- **VS Code's own agent mode (Copilot)** is offered the server automatically (VS Code 1.101 or newer).
- **Setting `tcToolkit.mcp.allowXaeBuild`** (*Settings → AI Agents*): lets agents build through XAE. **Off by
  default and read from your user settings only** — a workspace's settings cannot turn it on, nor can an
  environment variable once VS Code has written TC Toolkit's config (an agent that can edit its own client
  configuration can still get around it; see the user guide). Each build is confirmed by you (below).
- **An agent's XAE build asks you first, in your VS Code window.** A trusted VS Code window with the solution's
  folder open shows a modal dialog (**Build** / Cancel); if several qualify, the one you used last asks. Cancel,
  closing the dialog or no answer within 10 minutes refuses the build. With no such window, the agent's client
  asks where it can (a one-field form, **Build now**: tick it and accept); where neither can ask, the build runs
  unasked. A refusal says what was answered.
- **TC Toolkit starts by itself in any folder that contains a `.plcproj`**, so every such window can answer a
  build confirmation.
- **Setting `tcToolkit.mcp.confirmXaeBuild`** (*Settings → AI Agents*): on by default; turn it off in your user
  settings to skip the confirmation. A workspace's settings cannot turn it off, and once VS Code has written TC
  Toolkit's config an environment variable can only turn it on.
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

### Compiler
*Build Project*'s bundled compiler (STruC++ 0.7.0) moves from fork release N (`d9b7c01`) to the fork's
development head `0ca7eec`. Both sample projects still check with no errors or warnings and build with g++.
Most changes fix code that the check accepted but that then failed g++ or computed a wrong value. These are the
ones you may notice:

- **TwinCAT profile:** now lists `fb_property`, `st_actions`, `bare_self_caret`, `enum_dot_qualify`,
  `struct_compare`, `dynamic_memory` and `var_inst`. The new compiler refuses these vendor forms under a strict
  IEC profile unless they are listed: PROPERTY in a FUNCTION_BLOCK, ACTIONs, bare `THIS^` and `SUPER^`, `E.M`,
  `=`/`<>` of STRUCTs, `__NEW`/`__DELETE` and `VAR_INST`. It also lists three new features:
  `call_result_access`, `library_namespaces` and `inline_array_result`.
- **Now accepted:**
  - member access on a call result: `F(1).nCode`, `fb.M()[2].v`, `FP()^.x`;
  - library names qualified by the library's namespace: `NS.F(1)`, `t : NS.TON`, `EXTENDS NS.FB_A`,
    `IMPLEMENTS NS.I_A`. Also library INTERFACEs, and library constants usable in array bounds;
  - `FUNCTION F : ARRAY[0..2] OF INT` (an inline ARRAY result), with no warning;
  - a METHOD named like its own function block, and a variable or parameter named like a method or a type
    (renamed in the generated C++);
  - a global initial value naming a global declared later or in another list (globals are created in
    dependency order);
  - `SQRT`, `LN`, `SIN` and the other ANY_REAL functions (IEC Table 29) given an integer now build, the
    integer taken as an LREAL (the check accepted them, but the C++ failed);
  - `VAR_EXTERNAL CONSTANT` without an initial value, `STRING#'abc'` and `WSTRING#"abc"`, and an inline
    `REFERENCE TO ARRAY[..] OF T`.
- **Now refused** (each built wrongly or failed g++ before):
  - the `MOD()` function form on REAL or LREAL (the operator was already refused);
  - date and time arithmetic outside IEC Table 35 (`DT + DT`, `t + 100`, `-d` of a date);
  - a FOR start, end or step of type TIME, DATE, TOD, DT or STRING (LTIME, LTOD and LDT count their raw value,
    with a warning);
  - ABS or NEG of a BOOL; a VAR_INPUT `ARRAY[*]` given another element type or rank; `ARRAY[*]` anywhere but a
    FUNCTION or METHOD parameter or an in-out (IEC 6.5.3);
  - an unknown named input on a standard or library function block or function (`CTU(RESET := …)`).
- **New warnings:**
  - an untyped literal that does not fit its target (`s := 200` into a SINT);
  - a narrowing argument (a DINT into an INT input), as for an assignment;
  - a POINTER TO value stored into a UDINT or other integer narrower than 64 bits (it was an error);
  - an LTIME into a TIME in a structure initialiser or a call input;
  - a loop body that changes the FOR variable, or what its end or step reads (IEC 7.3.3.4.2);
  - an FB_init that reads a global which a later-declared instance's FB_init stores (instances still start
    in declaration order);
  - ROL/ROR of a negative untyped constant (rotated as two's complement in the target's width);
  - a DT or TOD literal with digits finer than it can hold, and a string literal with an embedded `$00`.
- **Values that change:**
  - ROL/ROR of an untyped constant rotate in the width of their target (`ROL(16#1, 40)` into an LWORD is
    2^40; it failed to build before). Untyped constant shifts into a LINT or LREAL are computed in 64 bits;
  - call arguments are evaluated left to right as written (IEC 7.3.2), where a later call changes what an
    earlier argument reads. In `a[i] := F(io := i)` the index is read before the call; in `a[g] := FG()`
    the call runs first;
  - `NOT` of a typed integer is its bitwise complement, as on the PLC: `NOT i` with an INT `i` of 5 is -6
    (it was the logical NOT, 0);
  - an enumeration with explicit values starts at its first value (it was 0);
  - a call's outputs are no longer copied when its EN is FALSE;
  - `ADR()` of a global REFERENCE TO gives its target's address (it gave the reference's own);
  - REAL arithmetic through a dereferenced pointer stays REAL beside a LINT;
  - dates before 1970 are the same on every route (`CONCAT_DATE`, `STRING_TO_DATE`, arithmetic);
  - library STRING(n) parameters and fields keep their length under the 80-character default.
- **Runtime (the g++ build):**
  - integer overflow wraps at the declared width, without undefined behaviour;
  - an LTIME divided by zero faults;
  - `ADR()` of a global REFERENCE TO that is never bound faults;
  - the runtime headers are updated and gain `iec_test.hpp`.
- **Messages** name variables as you declared them (`'nSpeed'`, no longer `'NSPEED'`), and a file's errors
  are all reported in one pass.
- **Libraries** compiled with this version record `cppName` and `returnArray` in their manifest, which older
  compilers ignore.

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
