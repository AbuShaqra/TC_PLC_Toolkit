# R25 — Add library references and install libraries

**Status:** approved 2026-12-08 (user, roadmap card); **reconstructed 2026-12-11** because the original
spec file was never committed (the roadmap card cited it). The card's content and the code were the sources.

Two phases. Phase 1 (adding references) ships first; phase 2 (`tcpkg` on 4026) waits for the real-machine
checks below.

## Goal

Add a library to a PLC project from VS Code, or let an AI agent do it, and keep XAE able to build the
project. Offer only the libraries installed on this machine. On 4026, a missing library can be installed
through Beckhoff's package manager (`tcpkg`), but an agent only suggests that command.

## Phase 1 — add a reference

### Where libraries are found

- **Managed Libraries:** the installed-library stores, **both confirmed on the user's laptop (2026-12-11)**:
  - **TwinCAT 3.1.4026 (XAE 64):** `C:\ProgramData\Beckhoff\TwinCAT\PlcEngineering\Managed Libraries`
    (the ProgramData default the browsercache reader already uses);
  - **TwinCAT 3.1.4024:** `C:\TwinCAT\3.1\Components\Plc\Managed Libraries`.
  Setting `tcToolkit.libraries.managedLibrariesPath` overrides auto-detection (one folder).
  **When that setting is empty, the folders are auto-detected** on Windows: the two confirmed stores above,
  the 3.1 variant under ProgramData, `%TwinCAT3Dir%\Components\Plc\Managed Libraries` and the `Lib`
  repository folder, plus a bounded search under `%ProgramData%\Beckhoff\TwinCAT` for a `Managed Libraries`
  directory. **Every existing known store is used** — 4024 and 4026 may coexist and a project can reference
  libraries from either — with duplicates removed. When none exists, the command, the MCP tool and
  `suggest_libraries` say the folder could not be found and list the paths tried; the setting is the fix.
- **Repository folders:** new setting `tcToolkit.libraries.repositoryFolders` (an array of absolute paths),
  default empty. XAE's repository folders are the user's own; nothing is guessed.

Both roots are walked recursively (bounded) for archive files: `.library`, `.compiled-library`,
`.compiled-library-ge33`. `.compiled-library-v3` is opaque (magic `10 a6 d5 a7`) and is listed only from its
folder names, with no namespace.

### Metadata

The `projectinfo` file XAE keeps beside each installed library names every value (`src/core/libraryProjectInfo.js`).
Only a library without one falls back to its archive's `__shared_data_storage_string_table__.auxiliary` entry: a flat
sequence that stores each text once, so the text after a field's name is its value only when that text is new.
(Corrected 2026-12-12; the first version read the table as adjacent pairs.) Read:

- `DefaultNamespace` → the namespace the project must use;
- `Company` → the distributor;
- `Version` → the library version;
- `Title` → the resolution title, and a pinned reference's include;
- `Placeholder` → an unpinned reference's include, which can differ from the title;
- `Description` → a one-line description for the picker.

Fallbacks: title = containing folder name; company = its parent when that is not the root; version = the
containing version folder. **The namespace is never guessed from the title** (a title such as `TwinCat
Dynamic Collections` is not a valid namespace): when `DefaultNamespace` is absent it stays unknown, the UI
pre-fills an empty field, and the MCP tool requires a `namespace` argument. Every namespace is validated as
a dotted IEC identifier before it is written.

The reader is the existing dependency-free ZIP/string-table code in `src/lsp/libsymbols.js`
(`readZipEntries`, `readZipEntryData`, `parseStringTable`). No new dependency. Archive reads are bounded
(a size cap), cached by `(path, size, mtime)` across calls, and the walk is asynchronous in the extension
host so the window does not freeze; the walk budget is per root and a truncated walk is reported as a
partial/unknown store, never as complete.

### The `.plcproj` edit

References live in an `ItemGroup` as either kind:

```xml
<PlaceholderReference Include="Tc2_MC2">
  <DefaultResolution>Tc2_MC2, * (Beckhoff Automation GmbH)</DefaultResolution>
  <Namespace>Tc2_MC2</Namespace>
</PlaceholderReference>

<LibraryReference Include="Tc2_EtherCAT,3.5.1.0,Beckhoff Automation GmbH">
  <Namespace>Tc2_EtherCAT</Namespace>
</LibraryReference>
```

- **Unpinned (default):** a `PlaceholderReference` whose `DefaultResolution` is
  `<Title>, * (<Company>)`.
- **Pinned:** a `LibraryReference` whose `Include` is `<Title>,<Version>,<Company>`. Pinning writes this
  form, as XAE's own pinned references and the sample's `Tc2_EtherCAT` reference do (the earlier design
  note saying the form is "never written" was wrong; the card allows a version to be pinned).
- **Checked against XAE 3.1.4026 (2026-12-12),** by adding references through its automation interface and by opening
  files this toolkit wrote. Both forms above are read, and so is a placeholder with an exact version. In a
  `LibraryReference` the latest version is spelled `newest` (`Include="Tc2_Hydraulics,newest,Beckhoff Automation GmbH"`);
  with `*` there XAE silently drops the library. XAE keeps a project's own choice for a placeholder apart from its default,
  and that choice decides: `<PlaceholderResolution Include="UML_SC"><Resolution>UML Statechart Types, 4.1.1.0 (3S - Smart
  Software Solutions GmbH)</Resolution></PlaceholderResolution>`, in an `ItemGroup` of its own.
- The block goes into the `ItemGroup` that already holds a `PlaceholderReference`/`LibraryReference`; when
  none exists, a new `ItemGroup` is inserted before `<ProjectExtensions>` (or at the end of the project
  body). Indentation and line endings match the file; **bytes outside the insertion are untouched**.
- A library already referenced (by any of the `.plcproj`'s three spellings, case-insensitive) is refused,
  never duplicated. **XML comments are ignored** for both the duplicate check and the insertion target: a
  commented-out `<ItemGroup>` is never written into.

### UI

- Command `tcToolkit.libraries.addReference` ("Add Library Reference…") in the PLC Libraries view title menu
  and the command palette.
- Target project: the active file's `.plcproj`; else the only project; else a QuickPick.
- QuickPick the installed libraries not already referenced, showing title, company, version and namespace;
  then the version (`*` or an installed version); then the namespace (pre-filled, editable).
- Write through the text-document layer (`writeDocumentText`) so an open `.plcproj` stays in step, then
  refresh the Libraries view.
- When TwinCAT XAE is running (`TcXaeShell.exe` or `devenv.exe` on Windows), tell the user to reload the
  project in XAE before saving there. Do not block the edit.

### MCP

`add_library_reference({ project?, library, version?, namespace? })`:

- installed libraries only; `library` matches the title or namespace, case-insensitively;
- refuses an already-referenced library, an unknown/unreadable namespace without an explicit one, and a
  project that is not served;
- respects the write tools' rules: never writes a `.plcproj` with unsaved or pending edits;
- returns the inserted block and the `.plcproj` path; never runs `tcpkg`.

`list_libraries`/`suggest_libraries` gain the installed state: **already referenced by a `.plcproj`**,
**installed, add it in XAE's Library Manager**, or **not installed**. Where the store cannot be read (not
Windows, no roots), say the installed state is unknown. This is an enrichment; a failure never hides the
pack catalogue.

### Settings

- `tcToolkit.libraries.managedLibrariesPath` (string, default `''` = the ProgramData path).
- `tcToolkit.libraries.repositoryFolders` (string array, default `[]`).
- The MCP server reads both from `config.json`/the environment; a string-list value is `;`-separated in the
  environment.

## Phase 2 — install with `tcpkg` (4026)

On 4026 only, when a suggested library is not installed, the tool/UI may show the exact
`tcpkg install` command from the stub pack's docs or `tcpkg list`. The user confirms it, then it runs as
admin in a visible terminal with XAE closed; the store is re-read and the reference is offered. Agents only
suggest the command; they never run it. Credentials stay in the user's `tcpkg` setup.

- **Package mapping:** a library's package is not always named after it (`Tc2_TcpIp` is
  `TwinCAT.XAE.PLC.Lib.Tc2_TcpIp`, but `Tc3_Filter` is `TF3680.FilterLibrary.XAE`). Each `<Lib>.docs.json` (R24) may carry an optional `package` field naming the
  package. Without one, *Install Library…* searches the user's feeds with the read-only, non-elevated
  `tcpkg list <term> --as-json` and offers the matches in a picker; it falls back to showing
  `tcpkg list <term>` and asking for the name only when the search finds nothing (user decision,
  2026-12-11). The MCP never runs even this read-only search.
- **Running it:** the exact command is shown first with a modal confirmation; it runs elevated in a visible
  VS Code terminal (the Windows admin prompt and the output are visible), with XAE checked and the user
  asked to close it. The toolkit never stores or asks for credentials; feeds and sign-in stay in the user's
  `tcpkg` setup, and a missing feed is reported with `tcpkg`'s own message.
- **After it exits:** re-read the store; if the library is now there, offer the reference. Engineering
  installs work without a licence; running the product on a target may need one, and the package picker
  row and the confirmation modal say so for a TF product package (`/^TF\d/i`).
  `tcpkg list -i` as a cross-check is not built (implementation call made in the PR #143 review, not a user
  decision): the folders remain the source of truth.

Settings: `tcToolkit.libraries.tcpkgPath` (string, default `''` = discovery) and
`tcToolkit.libraries.tcpkgInstallArgs` (string array; default `["-y"]` — `-y` suppresses `tcpkg`'s own
confirmation, because the command already confirmed the exact command in a modal). The original design
proposed reading the TwinCAT install dir from the registry for the 4024 path; the current detection uses
the confirmed default/`%TwinCAT3Dir%`, and registry discovery is a follow-up if a non-default install
turns up.
**Confirmed on the user's laptop (2026-12-11):** `tcpkg` is `C:\Program Files\Beckhoff\TcPkg\TcPkg.exe`
(TcPkg 2.6.37); discovery tries that path first. Its CLI, read from `--help` on the machine:
- `tcpkg install <packages>...` takes package names or `packageName=version` pairs;
  `-y, --bypass, --bypass-confirmation, --no-prompt` suppresses the confirmation; `--as-json` exists
  (it implies `-y`).
- `tcpkg list [<package>]` searches; `-i, --installed` lists installed packages (`Name Version` lines,
  ending `N package(s) found.`), useful as a cross-check where the folders disagree.

Captured 2026-12-11 (TcPkg 2.6.37): `"C:\Program Files\Beckhoff\TcPkg\TcPkg.exe" list Tc2_TcpIp --as-json`
returned
`[{"Id":"TwinCAT.XAE.PLC.Lib.Tc2_TcpIp","Version":"3.4.6","Source":"Beckhoff Stable Feed","IsPreview":false,"Workload":false,"Variant":null,"Category":null,"Title":"Beckhoff TwinCAT XAE PLC Library Tc2_TcpIp","Description":"Content: PLC library Tc2_TcpIp v3.4.6.0",...}]`
— the JSON option after the positional term works, and that shape is what `parseTcpkgList` reads.

## Still to confirm on a real machine

- Where XAE keeps the user's repository folders (and their layout).
- That Beckhoff's `.compiled-library` archives carry `DefaultNamespace` like the CODESYS `.library` one
  verified in the sample (otherwise the UI asks for the namespace and the MCP requires it).

## Tests

- Pure metadata extraction from a string list; discovery over temporary roots with a synthetic archive
  (a test-built ZIP with a string table); namespace/company/version/placeholder fallbacks.
- `.plcproj` insertion: placeholder group, no group, pinned form, CRLF/BOM, indentation, duplicate refusal,
  bytes outside the insertion unchanged.
- MCP: installed discovery, add, refusals, unsaved-edit guard, tools/list.
- UI: pure catalog/pick helpers; a dev-host hand check on Windows.
