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

`*.TcPOU`, `*.TcDUT`, `*.TcGVL`, `*.TcIO`, `*.TcPRG`, `*.TcTTO`, `*.TcUT` — an explicit list, so unrelated XML is
never rewritten. `.plcproj` and `.sln` are out.

## Extractor (vscode-free)

`src/git/stObjectText.js`:

- `gitShow(root, ref, relPath)` → `git -C root show <ref>:<relPath>` (HEAD, index `:0`, or any revision).
- `extractSt(xml)` using the existing TwinCAT XML model (`xmlParser`/object model):
  - header: object type and name, source path;
  - sections in file order: `Declaration`, `Implementation`, then each METHOD, PROPERTY, ACTION with its name
    as a heading;
  - only those nodes are emitted, so metadata cannot appear; CDATA/entities decoded; LF-normalised for
    comparison; the ST text inside a section is kept verbatim.
  - Parser failure: return the raw file text with a visible `[raw XML — not parsed]` marker so the diff still
    opens.
- Returns `{ text, parsed }`; pure, unit-testable.

## Commands and UI

- `tcToolkit.compareStWithGit` — HEAD ↔ working tree.
- `tcToolkit.compareStWithIndex` — index ↔ working tree.
- `tcToolkit.compareStWithRevision` — QuickPick of a ref (`git for-each-ref` + HEAD), then diff.
- Contributed to the editor title and the Source Control context menu for the object types; two virtual documents
  on a `tctoolkit-st:` scheme opened with `vscode.diff`, titled `Name (HEAD ↔ Working)`. Read-only.
- "TwinCAT ST changes" Source Control view: the repo's changed objects, each opening the same diff. This is the
  review surface; the built-in Git view stays raw XML.
- Untracked file: empty original side with a header line; deleted file: empty working side.

## Optional git textconv

- Ship `scripts/st-textconv.js` (Node, same extractor) and a reversible command
  **"Enable ST diffs in Git for this repository"**:
  - append its own lines to `.gitattributes` (`*.TcPOU diff=tcst`, …);
  - `git config diff.tcst.textconv "<node> <absolute script>"` (local config);
  - **"Disable…"** removes exactly those lines and keys.
- After that `git diff`/`git log -p` show ST only. Documentation states GitHub web still shows XML, line numbers
  refer to the extracted text, and the command is the only writer of `.gitattributes` (never automatic).

## Testing

- Fixtures: metadata-only change → identical extracted text; declaration change; implementation change; added/
  reordered method; Guid/Id/LineIds-only change; CRLF vs LF; malformed XML fallback; empty/new/deleted sides.
- Integration: temp git repo → command path produces the expected two virtual documents; textconv script returns
  the same text; enable/disable round-trip leaves `.gitattributes` and config clean.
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
