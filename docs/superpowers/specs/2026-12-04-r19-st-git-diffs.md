# R19 — Git diffs of TwinCAT XML with the wrappers stripped (design plan, 2026-12-04)

Status: planned after S19; toolkit-only (no fork work). Fork plan: `STruCpp/docs/R18-R19-PLAN.md`.

## Goal

Review only the ST that changed in a TwinCAT object — `Declaration`, `Implementation` and each method/property/
action — in the editor and optionally in `git diff`, ignoring XML declarations, `Id`, GUIDs, `LineIds`,
`Namespace`, timestamps and other metadata that changes without a code change.

## Non-goals (v1)

Changing what the built-in Git view shows for raw XML, a custom ST editor with ST-based gutter decorations, GitHub
web diffs, history rewriting.

## Object types

`*.TcPOU`, `*.TcDUT`, `*.TcGVL`, `*.TcIO`, `*.TcPRG`, `*.TcTLEO` — an explicit list (matched
case-insensitively), so unrelated XML is never rewritten. `.plcproj` and `.sln` are out.

## Extractor (vscode-free)

`src/git/stObjectText.js`:

- the body is `buildCheckUnit(parsed).stText` — the **same ST unit engine R18 uses for tests and Compile
  Project sends to the compiler**. It preserves TwinCAT pane spellings (`REFERENCE TO`, `REF=`, pragmas), emits
  members before the body and adds structural keywords; there is no XML→ST clean conversion.
- one header line, `// <object type> <name>`: a rename is visible. No source path — Git hands the filter a
  temporary file, so a path would differ on every textconv run.
- the bodies the check unit cannot carry stay visible: a non-ST implementation (SFC/LD/FBD/CFC) is marked
  `// [Implementation: SFC — not shown as ST]`, and an SFC transition's ST condition is appended as
  `// Transition <name> (ST)` followed by its code (the unit deliberately skips transitions). The opaque body
  of a non-ST language is not compared.
- `objectXmlAt(root, ref, file)` reads the working file, `git show <ref>:<relPath>` (HEAD, index `:`, or any
  revision), and distinguishes a genuinely absent side (`undefined`) from an unreadable one (bad revision,
  unmerged index entry) — the latter is reported, never shown as an empty side.
- metadata (`Id`, GUIDs, `LineIds`, `Namespace`, `ProductVersion`, timestamps) never appears; CRLF and LF
  produce identical text.
- parser failure: the raw file text with a visible `[raw XML — not a parsed TwinCAT object]` marker so the diff
  still opens.
- Returns `{ text, parsed }`; pure, unit-testable.

## Commands and UI

- `tcToolkit.compareStWithGit` — HEAD ↔ working tree.
- `tcToolkit.compareStWithIndex` — index ↔ working tree.
- `tcToolkit.compareStWithRevision` — QuickPick of a ref (`git for-each-ref` + HEAD), then diff.
- Contributed to the editor title (with the TwinCAT XML custom editor active), the editor context menu and the
  Explorer context menu for the object types; two virtual documents on a `tctoolkit-st:` scheme opened with
  `vscode.diff`, titled `Name (HEAD ↔ Working)`. Read-only, and each open gets a fresh URI so a re-opened diff
  never shows a cached older side.
- The active object is resolved from the command argument, the active tab (custom editor included — there is no
  `activeTextEditor` for the XML viewer), or the active text editor; palette invocation works with an object
  open.
- "TwinCAT ST changes" Source Control view: a resource group whose items are the repository's changed objects;
  each item opens the same diff. It refreshes on object create/change/delete/save (debounced) and from
  "Refresh TwinCAT ST changes". This is the review surface; the built-in Git view stays raw XML.
- Changed paths are read with `git status --porcelain -z --untracked-files=all`, so names with spaces, untracked
  directories and renames are handled.
- Untracked file: empty original side with a header line; deleted file: empty working side.

## Optional git textconv

- Ship `scripts/st-textconv.js` (Node, same extractor) and a reversible command
  **"Enable ST diffs in Git for this repository"**, implemented vscode-free in
  `src/git/stTextconvConfig.js`:
  - append its own lines to `.gitattributes` (`*.TcPOU diff=tcst`, …);
  - `git config diff.tcst.textconv "<node> <absolute script> --tc-version=<extension version>"` (local
    config). In the extension host `process.execPath` is Code/Electron, which is not Node: a small wrapper
    script (`.sh` or `.cmd`, in global storage) sets `ELECTRON_RUN_AS_NODE=1` and execs the extension's
    executable with the extractor. Git cannot set the variable itself. The version argument also invalidates
    Git's textconv cache when the extractor changes;
  - **"Disable…"** removes exactly those lines and keys, restoring `.gitattributes` byte for byte (including a
    file with no trailing newline).
- After that `git diff`/`git log -p` show ST only. Documentation states GitHub web still shows XML, line numbers
  refer to the extracted text. Writers are the enable/disable commands and, when the user sets
  `tcToolkit.git.stDiff` to `on`/`off`, activation and configuration changes (the default `manual` never
  writes); a workspace's settings file can select `on`.

## Testing

- Fixtures: metadata-only change (`Id`, `LineIds` with attributes, `ProductVersion`) → identical extracted
  text; rename → header changes; declaration and implementation changes; a Property/Get and an Action; a
  non-ST body marked and an SFC transition's ST shown and compared; CRLF vs LF; malformed XML fallback.
- Integration: temp git repo configured by the real enable command → metadata-only diff empty, declaration and
  implementation diffs show ST only, disable restores `.gitattributes` and the config; the extractor command
  quotes the wrapper and sets `ELECTRON_RUN_AS_NODE` on the extension-host path, and the POSIX wrapper runs the
  extractor; a location token round-trips paths/revisions containing `+ & = %`; changed-object scanning covers
  a path with a space, an untracked directory and a rename; a staged deletion and an unborn HEAD are absent
  sides, not errors.
- No g++, no XAE; runs in CI.

## Phases

1. Extractor + unit tests.
2. Compare commands + virtual documents + virtual file system.
3. Source Control view.
4. Textconv script + enable/disable command + docs.

## Risks

- XML shapes differ across object kinds (methods in TcPOU, GVL declarations only); the extractor falls back to raw
  text rather than guessing.
- Large objects parse slowly; cache by `(path, ref, blob hash)` for a session.
- Textconv config is per clone; documentation must say so.
