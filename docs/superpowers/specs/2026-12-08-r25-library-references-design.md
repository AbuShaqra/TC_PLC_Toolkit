# R25 — Add library references and install libraries from the toolkit

**Status:** design approved for the roadmap (user, 2026-12-08); planned after R24. Not started.

## Goal

From VS Code, a user (or an AI agent through the MCP server) can add a library reference to a PLC project so that
**TwinCAT XAE still opens and builds the project unchanged**, choosing from the libraries **installed on this
machine**. On TwinCAT 3.1.4026, a library that is not installed can be installed first through Beckhoff's package
manager CLI (`tcpkg`), with the user's confirmation.

## Why it is viable

- A reference is a small, plain XML block in the `.plcproj`. XAE's own *Add library* command writes a placeholder
  resolved to the newest installed version (`*`), which Beckhoff recommends over a fixed reference:
  ```xml
  <PlaceholderReference Include="Tc2_Standard">
    <DefaultResolution>Tc2_Standard, * (Beckhoff Automation GmbH)</DefaultResolution>
    <Namespace>Tc2_Standard</Namespace>
  </PlaceholderReference>
  ```
  (from `sample/TcToolkitSample/TcToolkitSample_PLC/TcToolkitSample_PLC.plcproj`).
- The toolkit already reads these blocks (`src/lsp/plcprojRefs.js`), edits the `.plcproj` without touching the rest
  of the file (`src/plcProjText.js`, written through `src/plcProjHelper.js` `writeDocumentText`), and walks the
  installed-library store (`src/lsp/browserCache.js`). The language server re-reads references on the `.plcproj`
  watcher, so a new reference shows up in PLC Libraries and the diagnostics without new plumbing.
- What decides whether XAE builds is whether the library is **installed**: an uninstalled placeholder opens fine
  but is unresolved, and the build fails. Nothing is corrupted. So the toolkit offers installed libraries only.

## User flows

1. **PLC Libraries → "Add Library Reference…"** (view title button, and the command palette as
   `TC Toolkit: Add Library Reference…`, id `tcToolkit.libraries.addReference`). A quick pick lists the installed
   libraries the active project does not reference yet, grouped by distributor, each with its installed versions.
   Picking one writes a `*` placeholder. A second step, "Pin a version…", offers the installed versions instead.
2. **The library is not installed (4026 only).** The same quick pick ends with "Install a library with tcpkg…".
   See [Installing with tcpkg](#installing-with-tcpkg). When the install finishes, the toolkit re-reads the store
   and offers to add the reference.
3. **AI agents (MCP).** `suggest_libraries` (R24) marks each library in one of three states: *referenced*,
   *installed, can be added*, or *not installed* (with the `tcpkg install` command for the user to run). A new write
   tool, `add_library_reference`, adds an **installed** library only, through the same core function as the view.
   Agents never run `tcpkg`: installing changes the whole machine, so it stays a user action.

## Finding the installed libraries

A new VS Code-free module, `src/core/installedLibraries.js`, returns `{ company, title, versions[], root }[]`.

Roots, in this order (each optional; a missing root is skipped):

1. `%ProgramData%\Beckhoff\TwinCAT\PlcEngineering\Managed Libraries` (already used by `browserCache.js`).
2. `<TwinCAT dir>\3.1\Components\Plc\Managed Libraries`, the classic 4024 location. The TwinCAT dir comes from the
   registry, read with `reg query` like `src/xaeShell.js`'s shell lookups. **To confirm on a real 4024 and 4026 machine**
   which of 1 and 2 each build uses.
3. The extra repository folders the user set in XAE's *Library Repository* dialog. **Where XAE stores that list is
   not known yet** (to confirm on the user's machine). Until then, a setting `tcToolkit.libraries.repositoryFolders`
   (array of paths) adds them by hand.

Layout under each root: `<Company>\<Title>\<Version>\`, with the library file (`<Title>.compiled-library*` or
`.library`) inside. A version folder without one is ignored. On 4026, `tcpkg list -i` (installed packages) is read
as a cross-check where `tcpkg` is present, but the folders stay the source of truth: they are what XAE resolves
against.

The walk is cached by each directory's `(path, size, mtime)`, like the other store reads, and runs only when the
quick pick opens or a tool asks.

**Namespace.** The default namespace is the library title (true for every Beckhoff library checked so far). If the
library archive records a different default namespace, that wins; reading it from the archive through
`libsymbols.js`'s ZIP reader is a stretch goal, not a blocker.

## Writing the reference

`plcProjText.addLibraryReference(text, { name, title, version, company, namespace })`, pure and unit-tested:

- `version` is `*` unless the user pinned one. The block is `PlaceholderReference`; the older
  `LibraryReference Include="Name,ver,Company"` form is never written.
- Goes into the `ItemGroup` that already holds `PlaceholderReference`/`LibraryReference` entries, after the last
  one; with none, a new `ItemGroup` after the last `Folder`/`Compile` group. Indentation and line endings follow the
  file (the same rules as `registerPlcProjEntry`). Everything outside the inserted lines stays byte-identical.
- Refuses a duplicate: the same `Include` (case-insensitive) or the same `Namespace` already present.
- Never touches the `<LibraryReferences>{guid}` header entry, and never adds the library's own dependencies: XAE
  resolves those itself.

Written through `writeDocumentText` (a WorkspaceEdit and save), so an open editor stays in step.

**XAE has the project open.** XAE notices the outside change and asks to reload; if the user saves from XAE without
reloading, XAE overwrites the edit. Before writing, the toolkit checks for a running XAE shell (`TcXaeShell.exe`,
`devenv.exe`) and, if one runs, says: "If XAE has this project open, choose Reload when it asks, before saving
anything there." XAE may also rewrite the block on its next save (for example adding `SystemLibrary`); that is
harmless and only shows in the diff.

## Installing with tcpkg

TwinCAT 3.1.4026 only; 4024 has no package manager, and there the toolkit just says the library is not installed.

- **Finding `tcpkg`:** on `PATH`, else the install folder (**to confirm** on a real machine). Not found: the install
  entry is hidden.
- **Which package:** `tcpkg` installs products, not single libraries (for example Tc2_TcpIp comes in
  `TF6310.TcpIp.XAE`). Each stub pack's `<Lib>.docs.json` (R24) gains an optional `package` field naming the package
  that installs the library. Without one, the toolkit runs `tcpkg list <term>` and lets the user pick.
- **Running it:** the exact command is shown first, with a modal confirm. It runs elevated (most `tcpkg` actions need
  admin rights) in a visible VS Code terminal, so the user sees the Windows admin prompt and the output. Beckhoff
  says XAE may need to be closed for an install; the toolkit checks for a running shell first and asks the user to
  close it.
- **Feeds and sign-in** are the user's `tcpkg` setup. The toolkit never stores or asks for credentials; a missing feed
  is reported with `tcpkg`'s own message.
- **After it exits:** re-read the store; if the library is now there, offer "Add reference".
- Engineering installs work without a licence; running the product on a target may need one. The quick pick says so
  for TF packages.

## Tests

- `test/test_plcproj_library_refs.js`: insert into an existing group, a new group, CRLF and BOM files, duplicates by
  name and by namespace, byte-identity outside the inserted lines, round-trip through `parseLibraryReferences`.
- `test/test_installed_libraries.js`: a fixture store tree (companies, titles, versions, a version folder without a
  library file, the setting's extra folders), and the cache.
- MCP: `add_library_reference` refuses an uninstalled library and a duplicate; `suggest_libraries` returns the three
  states.
- `test/test_start_contributions.js`: the new command and setting names.
- **Hand checks (Windows, XAE):** on 4024 and 4026, add a reference from VS Code, open the solution in XAE, build;
  pin a version; add with XAE open and reload; one `tcpkg` install end to end.

## Phases and sizing (my sizing)

1. Discovery, `addLibraryReference`, the PLC Libraries command, `add_library_reference` and the three states in
   `suggest_libraries`: ~2–3 d.
2. `tcpkg` install: detection, the package map field, the elevated run, rescan: ~1–1.5 d.

## Later (backlog, not in R25)

- A quick fix on an unresolved name that a stub pack knows: "Add library reference X".
- "Remove Library Reference" on a library node.
- An "Add through XAE" route through the Automation Interface (`ITcPlcLibraryManager.AddPlaceholder`), driven like
  the existing XAE build, where the shell is installed: correct by construction but slow.

## Open questions (to confirm on a real machine)

- Which Managed Libraries root each of 4024 and 4026 uses, and the registry value for the TwinCAT dir.
- Where XAE stores the user's repository folders.
- `tcpkg`'s install path and its non-interactive flag.

## References

- Beckhoff, *Command Add library*: <https://infosys.beckhoff.com/content/1033/tc3_plc_intro/4189425291.html>
- Beckhoff, *Library Manager*: <https://infosys.beckhoff.com/content/1033/tc3_plc_intro/4189713803.html>
- Automation Interface, *Managing PLC libraries and placeholders*:
  <https://infosys.beckhoff.com/content/1033/tc3_automationinterface/21842544651.html>
- `tcpkg` command line: <https://infosys.beckhoff.com/content/1033/tc3_installation/15698626059.html>,
  <https://infosys.beckhoff.com/content/1033/tc3_installation/21007205899.html>
