# Handoff findings

The durable half of [HANDOFF.md](../HANDOFF.md): findings that cost real time to establish and would cost it
again to re-derive. HANDOFF.md says where the work *stands*; this file says what we *learned*. Keep it
accurate rather than short — prune a finding only when the code it describes is gone. Architecture lives in
[DEVELOPMENT.md](../DEVELOPMENT.md), process lessons in `.claude/memory/`; don't duplicate either here.

## Deferred work (moved from HANDOFF.md 2026-11-09; listed in the ROADMAP.md backlog)
- **Indexing cost — the three cuts are done (R6, 2026-11-10):** `05b350a` memoizes signature/`.tmc` discovery
  per scan (readdir calls 9,282 → 3,771 on 8 projects); `103df64` persists decoded archive names across sessions
  (decoder-id + content key + ZIP-central-directory fingerprint, bounded LRU in global storage); `d4f39c8` makes
  the scan per-project and non-blocking behind a readiness gate (`workspaceState.js`), and `scanController` now
  joins a scan in flight and records completion only for the latest one (the old latent microtask hazard is
  closed). Follow-up (R7): a `*.tmc` or `library-signatures.xml` event now sends `custom/reindex`
  (`src/indexInputs.js`). Cold startup (~20 s, 8 projects) is still PROJECTED, not measured on Windows.
- **L1 reverse index** deferred by decision — reference search is 29 ms cold / ~4 ms warm; reopen past ~1000 files
  or >200 ms.
- **Rename v1 limits — lifted by R7 (2026-11-11):** see "Objects-tree rename" below for what changed and the
  undo limits that remain.
- **Tooling:** `npm audit` reports a MODERATE dev-only advisory, minimatch 7.0.0-11.0.0 (GHSA-g3hv-75wg-m249), through
  ESLint 10's own `minimatch@^10.2.6`; the fix is minimatch 11, outside ESLint's range, so it waits for ESLint.
  `npm audit --omit=dev` is clean.
- **Small known gaps:** the lexer's Pragma token is unclassified (`features/hover.js` classifies it on demand).

## Process, tooling and environment traps
- **Install trap:** VS Code keeps the old version dir until a FULL restart (reload-window is not always enough) —
  the user once tested 0.3.1's feature against the still-running 0.3.0 code and reported it broken. Check
  `~/.vscode/extensions/` for side-by-side version dirs + `.obsolete` before debugging a "feature does nothing" report.
- **Container checkouts are LF and shallow.** The remote environment materializes the workspace WITHOUT git
  smudge filters, so `sample/` arrives LF despite `.gitattributes eol=crlf` and `test/browser/build.js` throws.
  Recipe: convert `sample/` to CRLF in the working tree for browser runs, then `git checkout -- sample/`. A
  NORMAL clone still smudges — do NOT renormalize blobs without revisiting the blob-stays-LF rationale (below,
  "platform-correct"). Container clones are also SHALLOW (one held 147 of 209 commits and a push to a fresh repo
  failed on a missing object) — `.claude/memory/shallow-clone-is-not-the-repo.md`.
- **The devhost harness runs headless in a container** (2026-11-11): download VS Code
  (`update.code.visualstudio.com/latest/linux-x64/stable` is reachable), then `TCDEV_CODE=<dir>/VSCode-linux-x64/code
  TCDEV_CODE_ARGS="--no-sandbox --disable-gpu" xvfb-run -a node test/devhost/run.js`. Use the `code` binary, not
  `bin/code` (the shim returns at once and xvfb tears the window down), and keep `--user-data-dir` short (the IPC
  socket path must stay under 107 chars — run.js's `os.tmpdir()` dir is fine, a scratchpad path is not). One P8 check
  (flushed file vs `foldEdits`) fails on Linux on a `\r\n`/`\n` difference, identically on the pre-R7 commit.
- **Release workflow** (`.github/workflows/release.yml`, manual-only, procedure in DEVELOPMENT.md "Publish a
  GitHub release"): tags `v<package.json version>`, refuses an existing tag/release, gates
  typecheck+test+package, attaches the VSIX. vsce's "577 files / bundle your extension" warning is expected and
  RULED ignored (bundling contradicts the no-build-step invariant; ~385 files are LSP runtime deps).
- **GitHub social preview:** `media/icon.png` is the 1280×640 preview (`scripts/make-social-preview.js`) and must
  be uploaded by hand under repo Settings → Social preview — GitHub does not read it from the tree. The square
  marketplace icon is `media/marketplace-icon.png` (`scripts/make-icon.js`); both draw through
  `scripts/glyphRaster.js` (`drawMark`).
- **Repo history:** every SHA changed at the 2026-08-17 rewrite and the repo was deleted-and-recreated
  2026-08-26 — any older clone is invalid; re-clone, never pull. Before publishing, run
  `git log --all --pretty='%an <%ae> | %cn <%ce>' | sort | uniq -c` and expect only personal/Claude/GitHub
  identities. The old PR discussions (47) were exported to the user as JSON and deliberately NOT committed.
- **Visual conventions:** CSS conventions live in `media/editor.css`'s header; the gradient-clipped wordmark is
  deliberately left at 3.3–4.9:1 contrast (a logotype, exempt).

## Shipped features: rulings and traps
- **Generate ST is project-aware:** per-project output `<project dir>/ST_Files/<path in the project>.st` (user
  request 2026-11-10; it was `<workspace>/ST_Files/<project dir rel to workspace>/…`), walking each
  `.plcproj`'s `<Compile>` list (the old flat mirror OVERWROTE across projects sharing an object path). Path math
  is the pure `src/stOutputPath.js`. An old top-level `ST_Files` is left alone.
  No-`.plcproj` workspaces fall back to the old mirror. Contract: the webview asks `requestProjects`→`projectList`,
  `generate-st` carries optional `projectKeys`, the provider gets `getProjectMap`. Pin: `test_st_output_path.js`
  plus the dev-host `generate-st` phase.
- **Transactional cross-file rename** (`src/renameTransaction.js`): stage-then-apply with captured originals;
  pre-write re-read (`changed-on-disk` never written), reverse-order rollback, never-clobber verify on restore
  (`changed-after-write`), `revert()` when the on-disk file rename fails after content edits landed; rollback
  failures reported per file with the real spelling via keyToUri (the lowercased key is identity only).
  `applyXmlEdit` is split into `readXmlText`/`writeXmlText`, and **`writeXmlText` THROWS when `applyEdit` resolves
  false** (it used to be silently ignored). Pin: `test_rename_transaction.js` (fault-injected io). Trap: the pinned
  TS preview does not narrow `!res.ok` on a JSDoc union — `.claude/memory/jsdoc-union-narrowing-needs-explicit-compare.md`. `.plcproj` sync stays
  OUTSIDE the transaction (own swallowing contract, many call sites — a later phase if wanted).
- **Completion split:** `features/completions.js` is an orchestrator+façade over
  `src/lsp/completion/{pragma,context,namedParams,memberAccess,sources}.js` (acyclic require graph), verified
  behaviour-IDENTICAL against the pre-split monolith (1186 caret probes + 18 scenarios, order-sensitive).
- **ESLint** (`eslint.config.js`): defect-focused; every relaxation argued in the config (`caughtErrors/args:
  'none'`, `no-useless-escape` off). One load-bearing inline disable: `xaeShell.js`'s `vscode` require feeds a
  JSDoc namespace — deleting it fails typecheck. Lint runs in the CI `build` job only (ESLint 10 needs Node ^20.19 || ^22.13 ||
  ≥24; runtime-compat runs Node 16 and 20).
- **Structured LSP logging** (`src/lsp/log.js`): quiet by default (`warn` threshold, `TWINCAT_LSP_LOG`), stderr
  one-liners, never throws. `requestPipeline`'s injected `onError` covers the routed `custom/*` handlers and never
  logs `params.code`. Exactly ONE `warn` site (`plcproj-unreadable` — it zeroes a project's index); ~20 routine
  catch sites deliberately left silent. The healthy sample emits ZERO stderr even at `debug`. Pin: `test_log.js`.
- **Review-fix rulings:** ZIP archive/input inflation is bounded (`libsymbols.js`); path↔file-URI handling is
  central (`src/fileUri.js`); reference-cache identity is mtime+size+ctime+inode; FULL coverage requires child
  harnesses to REPORT that their gates ran; duplicate `.plcproj` basenames get shortest-unique-parent labels in
  both Objects and the status bar.
- **Find References blanked the editor (0.8.1):** Chrome delivers its benign "ResizeObserver loop completed…"
  notice as a window `error` event; `media/editor.js`'s catch-all listener painted the failure overlay. The
  listener filters `/ResizeObserver loop/`. Found only by LOOKING at a real window — Playwright's `pageerror` never
  sees the notice, and whether Monaco's `automaticLayout` loop fires is layout-timing dependent. Pins:
  `test/browser/run.js` 3b and the dev-host `p8-peek.errorPosted`.
  `.claude/memory/benign-browser-notices-are-error-events.md`.

## Deepening roadmap rulings (P1–P6, P8 shipped; P9 no-go; P7 parked)
Plans: the deepening roadmap and one doc per phase (finished; deleted, in git history at `c021eaa`).
- **P1** `componentId.js` owns the id grammar. Trap: parse-then-remint of the ambiguous grammar is NOT identity —
  `treeDataProvider` keeps concatenative accessor lookup ON PURPOSE (pinned).
- **P2** `signatureRecordsFor` made the parse-cache clone rule structural (see "Indexing cost" below).
- **P3** `livePath.js` owns the live path; the live-path gate tests PRODUCTION code; peek budgets pinned.
- **P4** one pane dialect `'decl'/'impl'` (`renameEngine`'s internal tokens are a DELIBERATE survivor); `raw` is a
  parameter. The hard-coded project-specific rewrites are GONE (user: such names must not be in this public
  repo): struct EXTENDS flattening uses `collectStructDefinitions()` over the exported project's own DUTs
  (Generate ST parses the whole project first); unresolvable/library chains are left untouched; the FB-call
  rewrite was dropped. The old names remain in git history — the user DECLINED a history rewrite (2026-11-03).
- **P5** `twincatWorkspace.js` owns discovery (walker, skip-set MATRIX with variance preserved, ext vocabularies,
  decode, suffix core; regex/glob held by cross-pins). Deliberate, pinned behaviour deltas: case-insensitive skip
  matching; walkers collect regular files only; tree skip-chain case-insensitive.
  **`.TcTLEO` fix:** the change watcher dropped `.TcTLEO` edits (renamed enum's definition went null). Now
  `TWINCAT_WATCH_EXTS` equals `TWINCAT_XML_EXTS` membership, and the `parser.js` .st-shadow + `references.js`
  read-gate regexes include `tctleo` (the latter was already rescued by its `/<TcPlcObject/` content fallback —
  consistency, not behaviour). TYPE-shaped `.st` mirrors are inert (the ST parser indexes no
  TYPE…END_TYPE). Pins: `test_twincat_workspace`, `test_st_shadow`, two dev-host assertions.
- **P6** the sync invariant is STRUCTURAL — `requestPipeline.js`'s router wraps all seven language-path `custom/*`
  handlers (`withoutDocument` is the explicit no-sync variant); the library-index stage order is a frozen,
  load-validated data table; the five control handlers are deliberately unwrapped. **RULED: `features.js` kept**
  (require-path stability; `features/core.js` is the real interface).
- **P8** the webview's pure decisions are dual-mode modules with Node harnesses: `media/pendingEdits.js` (edit-sync
  state machine; `foldEdits` is ALSO required by `customEditorProvider`, stating the edit-record contract on both
  sides), `media/peekUri.js` (**RULED: `peekPath` stays in `livePath.js`** — the webview only embeds the
  host-minted path), `media/diagnosticMarkers.js`. Trap: the pinned TS 7 preview mis-parses Closure-style
  `function(...)` JSDoc types, and a file enters tsc only when first required from `src/` —
  `.claude/memory/typecheck-graph-grows-with-requires.md`.
  **G4 automated** in `test/devhost/run.js` via `media/devHostTestHook.js`, injected ONLY under `TCDEV_TEST=1`
  (`.vscodeignore`d). Trap: the peek list is VIRTUALIZED — only the focused group opens; the hook expands the
  target file's twistie first. Manual residue: eyeballing that squiggles render.
  **Manual-Sync pending edits survive reload:** `src/pendingEditsStore.js` persists them in
  `context.workspaceState` (key `twincat.pendingEdits`, URI-keyed), **fingerprinted `length:sha1` against the
  document text** — a mismatching fingerprint DISCARDS the entry rather than splicing stale edits into a changed
  file. (Root cause: the host held them only in an in-memory `Map`, the webview never calls `vscode.setState()`,
  and in Manual mode the `TextDocument` stays clean, so hot-exit never backs it up.) Pin:
  `test_pending_edits_persistence.js` (fake Memento) + 4 dev-host assertions. The actual
  Ctrl+R cannot be automated — nothing can reload the window it runs in.
- **P9 RULED NO-GO:** the split's two target pains are gone (P2 removed parseCache coupling, P5 the triple walk);
  what remains in `libsymbols.js` (ZIP/`.tmc` decoding + registry) changes together, and the one real win
  (registry-write ownership) costs converting ~16 harnesses off `defaultRegistry` while moving the repo's most
  incident-dense invariants for zero behaviour gain. Its G5 gate needs the Beckhoff archives. Revisit only if the
  file grows a NEW seam, with G5 available.
- **P7 (tree model) parked** — its dev-host gate is mandatory and runs on the user's machine.

## Feature findings
- **Solution→PLC-project Objects hierarchy (0.8.0):** `solutionMap.js` follows the actual TwinCAT
  `.sln`→`.tsproj`→`_Config/PLC/*.xti`→`PrjFilePath` chain in the extension host. Solutions are always
  top-level when present; one solution can contain several PLC projects; same-named solutions get
  shortest-parent suffixes while PLC-project labels are scoped within their solution. Orphan projects
  stay top-level and no-solution workspaces keep the previous fallback. `.sln`/`.tsproj`/`.xti` watcher
  events regroup the tree only; `.plcproj` remains the sole LSP reindex trigger. Exact navigation now
  reveals through component→file→project→solution. Pure solution/reveal tests, 64/64 FULL, and the
  installed dev-host pass two solutions + three PLC projects (two under LineA).
- **Project-scoped indexing SHIPPED** (user report 2026-08-06; plan in
  the project-scoped-index plan, in git history at `c021eaa`). A folder holding several PLC projects used to
  collide: the symbol index was one flat name-keyed map for the whole workspace, so **38 object files produced 19
  index entries**, correct code drew a false diagnostic, and Find References returned hits from the wrong project.
  Now **one index per `.plcproj`** — `src/lsp/projectMap.js` owns ownership, `src/lsp/workspaceScan.js` builds and
  routes. Load-bearing decisions: a file `<Compile>`d by two projects indexes into **both** but routes to the one
  whose directory holds it; references and rename are **strictly** project-scoped; `workspaceScan.js` is separate
  from `server.js` because the latter opens IPC at require time and so cannot be loaded by a harness; the
  per-project library registries hang off each index under a **`Symbol` key**, invisible to the `Object.keys()`
  walks in the reference scan and `types.js`, which is why `registerLibrarySymbolNodes(index, code)` needed no
  call-site change. `src/typesCache.js` is **deleted** — the webview never read its map, and the LSP half re-added
  exactly the names the partition excludes.
  **The rename hazard was the one that mattered:** the config-object scan walked every root, so renaming the object
  that *won* the flat name key rewrote the **neighbour's `PlcTask.TcTTO`**, while renaming the one that *lost*
  silently skipped the config update (the `configReferences.js` identity guard rejected it). Both directions are
  gated by `test_multi_project_scope.js`, and that guard was **verified to fail** under a widened `configFilesFor`
  before being accepted.
  **0.6.0 shipped a navigation regression, fixed in 0.6.1** (user report 2026-08-10 "references and definitions
  still broken in multi-project dirs"): the scan indexed each object from the partition's **normalized (lowercased)**
  path, so every scan-time symbol node carried a lowercased uri. The LSP still answered correctly (verified against
  the user's real `C:\Projects\TC_Start` and 8-project `C:\Projects\PLC projects`), but `vscode.openWith()` treats a
  differently-cased uri as a **different resource**, so every cross-file Go to Definition / reference click opened a
  DUPLICATE tab titled `gvl_system.tcgvl` with nothing highlighted — "definitions are broken" to a user, invisible
  to every headless gate (proven in a real dev host). Fix: `projectMap.js` keeps normalized keys for ownership but
  adds `objectFiles` (key → on-disk spelling, **XML-entity-decoded**); `workspaceScan.js` indexes from the values.
  The entity decode is its own real bug: `time&amp;date` stayed `&amp;`, silently dropping **57 of OSCAT's 819**
  compiled objects. Casing pinned in `test_project_map.js` + `test_multi_project_scope.js` (the old `/LineA/i`
  assertions were case-blind by construction); tab identity + live client pinned by **`test/devhost/run.js`** — a
  run-by-hand harness that drives installed VS Code (see DEVELOPMENT.md). It now opens two same-named project
  copies and asserts the actual Objects-provider labels, status labels, navigation identity and live LSP bridge.
  **Case-only Include regression fixed in 0.7.3:** a real project kept `Pneumatik` in
  its `.plcproj` while disk/editor used `pneumatik`; Windows opened both, but the LSP URI split from
  the custom editor and FB_Pneumatic navigation failed. `readCompileIncludes` now recovers actual
  Windows entry casing with a per-directory cached walk while preserving workspace 8.3 prefixes and
  junction identity; POSIX and missing includes remain unchanged. The real project indexes all 16
  FB_Pneumatic methods at the editor-cased URI. `test_project_map` covers case, 8.3, junction and
  missing-file behavior; the installed dev-host injects the mismatch and passes live reference URI
  identity plus exact component reveal. Typecheck and 64/64 FULL suite are green.
- **Indexing cost FIXED (0.6.2, merged)** — retires the old deferred perf note. On the real 8-project
  `C:\Projects\PLC projects`: startup **11.7 s warm → ~3.5 s** (one scan, not two), archive decodes **306 → 157**,
  `.plcproj` reads 3/project → 1. `TC_Start` 608/427 → 377/388 ms, no regression. **Cold (~20 s) is PROJECTED, not
  measured** — dropping the page cache needs admin; only the byte counts are hard evidence.
  The four invariants and their gates are in DEVELOPMENT.md **"Indexing cost"** — read that before touching this.
  Two that will bite hardest if forgotten: **never teach `custom/reindex` to skip** (on a `.plcproj` change the roots
  are unchanged, the CONTENT moved), and **never add `_libraries` to `SKIP_DIRS`** (`collectArchives` walks it —
  ~171 false positives). Subtlest: a cached signature parse must be a private copy per project — the merge rewrites
  `record.namespace` and `indexBrowserCache` pushes onto the stored object. **Structural since P2:**
  `signatureRecordsFor` copies on every call, the template is unreachable; `test_signature_cache.js` asserts
  isolation by IDENTITY and by mutation because a value check still passes while sharing.
  **R6 delivered the remaining cuts (2026-11-10):** `collectSignatureFiles`/`.tmc` discovery memoized per scan
  (`createDirectoryListingMemo`, `05b350a`; invalidation is the scan boundary only); decoded archive names
  persisted across sessions (`103df64`, `archiveStore.js`; an entry is used only when decoder id, content key and
  the ZIP central-directory fingerprint all match, so a bad entry cannot go sticky); the non-blocking per-project
  scan with a readiness gate (`d4f39c8`, `workspaceState.js` + `whenIndexed` in server.js; requests never see a
  partial index). The old latent hazard is closed: `scanController` joins an in-flight `ensureScanned` and records
  completion only for the latest scan. Because the memo makes the scan boundary the only invalidation, the host
  watcher now reindexes on `*.tmc` / `library-signatures.xml` events (`src/indexInputs.js`, debounced, own
  writes from Update Library Definitions suppressed).
  **Libraries view now SCOPES to the active file's project (2026-08-27, lifts the old union-only deferral):**
  `revealUri` (both text-editor and webview activation paths) feeds `libraryProvider.setActiveFile`; the view
  refetches only when the OWNING PROJECT changes and shows the scope in its TreeView description (project label /
  `All projects`, 2+ project workspaces only — same rule as the status bar). `custom/libraries` returns
  `{scope, projectKey, libraries}` via the pure `selectLibraryCatalog` (workspaceScan.js): a routed project answers
  with ITS catalog **even when empty** (explicit scope never widens — pinned); union only for no-fileUri/loose (the
  blank-view regression stays structurally impossible; a stale bare-array response degrades to union). Deliberate:
  a non-TwinCAT file inside a project keeps that project's scope (documented in `scopeProjectKey`). Pins:
  `test_library_scope.js` (39, real 2-plcproj routing; 3 broken variants verified red). Manual residue (dev-host,
  user's machine): description rendering + webview tab switches live, startup seeding, `.plcproj`-watcher path
  end-to-end.
- **Publication:** repo is **Private**. History was rewritten twice — once (earlier) to purge customer/vendor
  content, once **2026-08-17** to purge commit metadata. **The 2026-08-17 sweep is complete and does not need
  redoing:** working tree + every commit + all 823 unique non-Monaco blobs, plus commit metadata, tags,
  unreachable objects and the committed binaries. Method and findings are in the git log and in
  `.claude/memory/leaks-hide-in-metadata-not-content.md` — **read that note before any future sweep**, it carries
  the traps (metadata beats content grep; verify across every ref, local *and* remote; don't restate what you
  removed).
  Three things it leaves behind that constrain future work:
  - **Customer artifacts were renamed to synthetic ones** — `Acme*` (vendor library), `Palletizer.Turn*` (HMI text
    key), `FB_Gripper`, `FB_Feeder`, `Modules_bak\`, `ST_Robot_DI`/`E_RobotState`, `C:\Projects\…`. Each keeps a
    property its site exists to teach: the three-spellings library point, a text key that must NOT resolve, a
    backup dir that still sorts after `Modules\`, and the space inside the path (why `scanController` joins root
    keys on NUL). **Don't "tidy" them into realistic-looking names, and don't restate the originals when
    describing the change** — that mistake was made once already and had to be reverted. `git log -p` has them.
  - **Every SHA changed at the 2026-08-17 rewrite** — any clone older than that is invalid; re-clone, never pull.
  **The repo DELETE-AND-RECREATE is DONE 2026-08-26** (the step the sweep owed — GitHub kept pre-rewrite objects
  reachable by SHA and via `refs/pull/*`, so recreation was the only hard retraction): old repo renamed to
  `TC_PLC_Toolkit-old`, fresh private `TC_PLC_Toolkit` created and pushed with the full verified history
  (209 commits, `main` @ 6dc306f its sole branch; fsck clean; the identity one-liner
  `git log --all --pretty='%an <%ae> | %cn <%ce>' | sort | uniq -c` shows only personal/Claude/GitHub
  identities — the old "tooling re-adds its own identity" concern did NOT recur, but keep running that
  one-liner before publishing). All 47 PR discussions were exported to a JSON archive and delivered to the
  user 2026-08-26 — deliberately NOT committed (old PR bodies may reference pre-rewrite names). PR/issue
  history, settings, secrets and branch protection did not carry over; recreate on the new repo as needed.
  **`TC_PLC_Toolkit-old` is DELETED (user confirmed 2026-08-26)** — the retraction is complete; no
  pre-rewrite object is reachable anywhere. The old IP-sign-off open point is resolved and removed (user, 2026-08-26).
- **The suite is platform-correct now (fixed 2026-08-17) — don't reintroduce a Windows-shaped path assumption.**
  11 of 59 suites used to fail on any non-Windows checkout while CI (`windows-latest`) stayed green. Both copies of
  `uriToFsPath` ended in an unconditional `.replace(/\//g,'\\')`: right on Windows, but on POSIX it ate the root and
  produced `\home\u\a`, so every URI→file resolution silently found nothing. The flip is now guarded on `path.sep`,
  **Windows output byte-for-byte unchanged** (verified against the old implementation over drive-letter, encoded,
  uppercase-scheme, bare-path and empty inputs).
  The mirror image was wrong too: `'file:///' + p.replace(/\\/g,'/')` builds a **four-slash** URI on POSIX, so URIs
  built in one place compared unequal to URIs built in another — fatal for the identity guards. Fixed at all three
  construction sites (`xmlIndexer`, `parser`, `configReferences`) and every test-side helper that mirrored them.
  Two harnesses were also bypassing production: `test_plcproj_scope` indexed from `objectPaths` (the **lowercased
  identity keys**) instead of `objectFiles.values()` — reading a key only appears to work on a case-insensitive
  filesystem — and `test_config_references` hand-rolled its own converter. Both now use the real path.
  `test/test_uri_fs_path.js` guards all of it, written to hold on **both** platforms; its load-bearing assertion is
  a round trip through the real filesystem, which a merely plausible converter cannot satisfy.
  **`.gitattributes` is part of this fix, not housekeeping.** TwinCAT object files are UTF-8+BOM **CRLF** and the
  generator says harnesses and LSP offsets depend on both — but they are stored LF, and only Windows' default
  `core.autocrlf=true` was restoring the CRLF. A Linux/macOS clone got LF and `test/browser/build.js` died on
  "FB_Cylinder no longer starts the way the fixture expects". `eol=crlf` now pins the working tree on every
  platform (blob stays LF, so files still diff line-by-line); archives are marked `binary`. **Never delete it.**
  Browser harnesses take `HARNESS_CHROMIUM=/path/to/chrome` to use a preinstalled browser instead of downloading.
  Both build and pass every functional assertion; each still trips its catch-all "browser reported no errors" on a
  **worker-level 404 that reproduces with the old code too** — environmental, not ours, and not yet chased down.
- **`sample/` is GROUND TRUTH** — correct TwinCAT code (it **builds cleanly in XAE**, user-verified 2026-07-20), so
  every diagnostic on it is a bug. At **zero** against a baseline of **zero** (no slack);
  `test_sample_diagnostics`/`test_typecheck` ratchet it (never raise the baseline).
  It is **wholly synthetic and COMMITTED**, and **CI now runs at `Coverage: FULL`** — `REQUIRE_FULL_SUITE=1` passes
  there. Before this, CI executed ~951 assertions in 4 s and silently skipped the ratchet AND the live-path guard;
  `test_live_path` was running **2 of its 10** tests. Built in two steps:
  `scripts/Create sample PLC project/build-sample-solution.ps1` drives XAE once to produce the
  `.sln`/`.tsproj`/`.plcproj` skeleton (only
  TwinCAT can write those — the on-disk template is a 67-byte stub it expands at insertion time, and hand-writing
  them is what produced a project XAE refused to open), then `scripts/Create sample PLC project/build-sample-project.js` writes the 19 objects
  and **injects** their `<Compile>`/`<Folder>` entries into XAE's `.plcproj`, leaving its identity GUIDs,
  PlaceholderReferences and ProjectExtensions untouched. Both are deterministic/idempotent.
  **Committed:** the solution, the 19 objects, XAE's `PlcTask.TcTTO`, the **`.tmc`** (44 KB, from the XAE build —
  our own types only, no Beckhoff content), and **one MIT-licensed archive** (TwinCAT Dynamic Collections, 479
  symbols) so the ZIP reader / string-table parser are exercised on CI. Provenance in `sample/README.md`.
  **Git-ignored:** the Beckhoff archives (vendor binaries), `.vs/`, `*.bak`, `_CompileInfo*/`, `_Boot/`. Nothing
  asserts on Beckhoff without gating on its presence — **verify any change in BOTH configurations** by moving
  `_Libraries/Beckhoff Automation GmbH` aside and back (it is git-ignored, so move it, never delete).
  **Gitignore trap, hit twice:** a `dir/` exclusion makes every negation inside it unreachable — git never descends
  into an excluded directory. Use `dir/*`. The old blanket `!*.TcPOU` negations also leaked *any* project dropped
  under `sample/`; negations must stay scoped to `TcToolkitSample/`.
- **Internal ids deliberately NOT renamed** (`twincat.*` commands, `twincat.xmlViewer` viewType) after the
  "XML Viewer"→"PLC Toolkit" rename — churning them breaks saved keybindings/associations.
- **Objects-tree drag & drop + copy/paste** (0.2.0). DnD = move: component → own file's virtual folder /
  file node (a FolderPath attribute edit), file/dir → directory / empty area (fs move + `.plcproj` re-sync).
  Copy/paste = duplicate (`clipboardCommands.js`, Ctrl+C/V + context menu): components paste **cross-file
  deliberately** (POU↔ITF kind-gated, actions/transitions never into an ITF, fresh GUID Ids, LineIds not copied);
  file paste **always renames** (a same-name copy = duplicate symbols), rewrites root Name/header/LineIds
  (`renameRootObjectInXml`) and regenerates every Id GUID (`regenerateObjectIdsInXml` — kept a SEPARATE step:
  a future rename-in-place must keep Ids); directories deliberately
  not copyable v1 (recursive duplicate = mass duplicate symbols). Matrices pure in `dndRules.js`
  (`test_dnd_rules`); XML edits guarded by `test_xml_folderpath` + `test_xml_clipboard`. **TwinCAT's XML
  loader is ORDER-SENSITIVE**: root `<Folder>` tags must sit between the root Implementation (Declaration
  for Itf) and the first member — the old `insertFolderIntoXml` appended them before `</POU>`, and XAE
  then dropped the FB's members from compile (C0004 per method/property). Fixed (root folders now join the
  contiguous folder group / land after the root `</Implementation>`; guarded in `test_xml_folderpath`);
  one incident file existed in the wild (repaired separately). **Member insertion carried the
  same latent defect and is now fixed** (`insertMemberIntoXml`, shared by create + paste): members anchor before
  the first root `<LineIds>`, `.TcIO` (no LineIds at all) falls back to the close tag, and the splice takes the
  anchor's LINE start — the old `lastIndexOf('</POU>')` also gave 6-space indent, `</POU>` at column 0 and bare
  LF in CRLF files, compounding per insertion. Guarded by `test_xml_member_order` (verified to fail 27 ways
  against the old code); `test_xml_clipboard` had pinned the buggy placement and was corrected. Controllers
  (`treeDragAndDrop.js`, `clipboardCommands.js`) are vscode-bound; **user tested both live 2026-07-16: good**. Virtual folders
  NOT draggable/copyable in v1 (moving one = rewriting every member's FolderPath prefix — but they ARE renameable, 0.3.0).
  `engines.vscode` bumped **1.60 → 1.66** (TreeDragAndDropController).
- **Objects-tree rename** (0.3.0, `renameCommands.js` + `renameEngine.js` + `custom/referencesForSymbol`): files,
  members, disk dirs, virtual folders; F2 + context menu; reference-aware modal (rename-only vs update-all).
  Load-bearing findings: the by-symbol LSP entry point exists because a **GVL's name never appears in its own ST**
  (no seed position) and the name-keyed index needs an **identity guard** (uri mismatch → resolved:false, never scan
  the wrong object). `renameEngine` maps raw-ST-unit coords → CDATA splices with a never-write-on-mismatch guard;
  synthesized lines (ACTION headers, GET/SET keywords) are skipped; **raw mode rewrites PROGRAM→FUNCTION_BLOCK when
  methods exist** (stConverter:54-57), shifting the root header column → guard-skip, completed by
  `renameRootObjectInXml`, which the engine deliberately never applies (caller contract). `propagateDeclRenames`
  structurally renames related interface/override decl headers (splice alone would desync tag Name + LineIds =
  corruption). **R7 (2026-11-11):** a Method/Property target carries `memberRenameFamily` (features/references.js)
  — every POU sharing the member's slot: interfaces/bases that DECLARE it in the ancestry, closed over everything
  deriving from them (siblings, a second interface a sibling implements, an interface's second `EXTENDS` parent —
  `inheritanceFamily` read only `extends`, never `extendsAll`, until then). An ancestor that does not declare the
  member is a path, not an anchor, so name-alikes stay out. It only ADDS to `pousRelated` (Find References keeps the
  pairwise relation). A sibling that already has a member by the new name stops the rename at stage time.
  `.plcproj` is rewritten IN PLACE (`src/plcProjText.js`): the old unregister+register moved the entry to the end
  and dropped children such as `<LinkAlways>true</LinkAlways>` (present on the sample's GVLs). A file not in the
  `.plcproj` stays out of it (the old code added it). **Undo, measured in a real VS Code 1.145 (devhost here,
  2026-11-11):** one `applyEdit` holding text edits + `renameFile` is ONE undo group; `undo` from a TEXT editor of
  any participating file restores every buffer and moves the file back (buffers dirty until saved); three separate
  edits undid only the last one; `undo` with no text editor focused (tree view, explorer focus via command) does
  nothing. The webview's Monaco owns Ctrl+Z, so `twincat.undoLastRename` opens the `.plcproj` (or a participant)
  as text, runs `undo`, verifies every file is back, and saves. Limits: only the LAST rename of the session; refused
  once a participating file changed; a renamed file other projects also `<Compile>` is updated only in the nearest
  `.plcproj` (as before). `.st` rename = disk-only (never a `.plcproj` member anywhere in the codebase).
  References modal excludes the self-declaration via the response's separate `declaration` field.
  **Non-code objects** (user's smoke test caught the gap — XAE build broke): rename scans them via
  `custom/configReferencesForSymbol` (`features/configReferences.js`). Two matcher families, dispatched by ext:
  **chains** — `.TcVIS`/`.TcVMO` (`<v n="BasicTypeNodeValue">"GVL_X.fb.member"</v>`, plus real ST in `STSnippet`)
  and `.TcTLO`/`.TcGTLO` (dynamic-text entries are literal symbol paths, e.g. `"GVL_X.arr[INDEX]"` — the chain
  regex stops at `[`, verified); **task POU calls** — `.TcTTO` `<PouCall><Name>MAIN</Name></PouCall>`, matched only
  for ROOT renames, only when the value has **no dot** (that rule is what protects the library POU
  `VisuElems.Visu_Prg`), value whitespace-trimmed with the offset carried. **Polarity flip is deliberate**:
  code-side keeps unresolvable occurrences, config-side renames ONLY what provably resolves through the type model
  — decoys share the exact shape (text keys `Palletizer.Turn1` sit beside real paths in the same GTLO; visu-lib
  names `VisuDialogs.*`) and an unproven edit corrupts the HMI. All these formats carry a **UTF-8 BOM** the LSP must
  strip (VS Code documents exclude it → offsets shift by one). Surveyed and deliberately NOT scanned: `.TcIPO`
  (only `.svg` names), `.plcproj` (rewritten by the rename itself, `plcProjText.js`), `.tmc` (generated build artifact).
  Counts above were measured on the old customer sample; on the synthetic one `MAIN` = 1 (the PlcTask PouCall).
- **Insert at Cursor / Insert Definition at Cursor in the OBJECTS tree** (0.7.0, `objectInsertCommands.js`).
  Reported as "the functionality disappeared" — it had not: checked **52 revisions of package.json** across both
  the pre-rewrite lineage (recovered from dangling objects, back to 2026-06-02) and the current one, plus the
  0.5.1/0.6.0/0.6.1/0.6.2 VSIXs — 38 carry the commands, **0 ever gated one on `twincatExplorer`**. They were
  always Libraries-only. **Don't re-litigate that; build on it.** Now added for the project's own objects:
  Insert at Cursor = bare name; Insert Definition = a call template with the object's real parameters, the user's
  chosen shape. `callTemplate`/`PARAM_SCOPES` moved out of `libraryTreeProvider.js` into vscode-free
  `src/insertTemplates.js` so both views format identically (guarded byte-for-byte in `test_object_insert.js`).
  An FB inserts a derived INSTANCE name (`FB_Gripper` → `fbGripper`) because ST calls an instance, not a type;
  functions/programs use their own name; methods/actions insert bare (the instance is whatever the user has).
  Menu group is `1_insert@*`, not `twincat_*` — VS Code sorts context groups lexicographically, so a `twincat`
  prefix would drop them below the create/delete block. All four insert commands now explain themselves when run
  from the Command Palette instead of silently no-oping (that silence is what the report looked like).
  **`// TYPE` comments carry the declaration's initializer** (`// TIME := DEFAULT_ADS_TIMEOUT`) — that is
  `xmlIndexer`'s `variable.type` verbatim; library members never have one, so the Libraries view never showed it.
  Left as-is deliberately: it documents the default. Two lines in `insertTemplates.js` if it ever reads as noise.
- **README.md** = public page (ships); **DEVELOPMENT.md** = build/test/architecture; CLAUDE/HANDOFF/DEVELOPMENT are
  `.vscodeignore`d. Package `npx @vscode/vsce package`. `scripts/` ships (the generator).
- **Build harness lives in TWO places, synced BY HAND (2026-08-07 — the old TC_Start master rule is dropped;
  the user syncs manually now, so do not re-promote anything automatically).**
  - `scripts/Build PLC project/` — the newer, fuller generation (100 KB `.ps1` vs 45 KB), plus
    `probe-sysmanager.ps1` and `test-activation-target.ps1` which `templates/` has never had.
    **`.vscodeignore`d**, so it does not ship.
  - `templates/` — the older revision that **ships in the VSIX** and is copied into user projects, so it must
    stay **generic**: no local paths, no `TcSample`/sample-generator names.
  **Real identifiers were redacted on the way in** (2026-08-07): `test-activation-target.ps1` hardcoded AmsNetIds
  its own docstring called real (the author's machine and a physical station), `build_plc_project.ps1` had one in a
  comment and `probe-sysmanager.ps1` had one as a **live fallback probe target**. All replaced with RFC 5737
  placeholders (`192.0.2.x` / `198.51.100.x`), preserving the near-miss and same-network relationships the tests
  rely on; harnesses verified **64/64 and 13/13, identical before and after**. Keep it that way — this repo's
  history was purged once already.
  `-ProgId`/`-PinVersion` were removed 2026-07-29 — `-TcVersion` is the single knob and passing it is what
  pins; the traps are in the script's own header, read that. `test-resolve-twincat-target.ps1` is COM-free
  (**13/13**, no TwinCAT needed); `twincat-project-CLAUDE.md` + README are synced to the `templates/` revision.
- **Architecture roadmap COMPLETE** (H1 `features.js` facade · H2 `symbolNode` · M2 injectable index · M3 thin
  `extension.js` → `src/commands/` + `src/xaeShell.js` · L2 perf guard — all merged). **L1 (reverse index) DEFERRED
  by decision** — reference search is already 29 ms cold / ~4 ms warm; reopen only past ~1000 files or >200 ms.

## Diagnostics: how to measure (get this wrong and the number is fiction)
Mirror `server.js`: index libraries up front, then **per file** `convertXmlToSt(parsed,{raw:true})` →
`parseAndIndexDocument(stText,uri)` → `registerLibrarySymbolNodes(index,stText)` → `provideDiagnostics(...)`. Three
traps that have bitten: **non-raw** conversion strips decl-site init lists (`fb:FB_X(a:=b)`→`fb:FB_X;`) and hides
diagnostics; omitting `parseAndIndexDocument` gives methods **stub ranges** → every method-local var reads undeclared
(fabricated ~2,300 phantom diagnostics — the old "2550 baseline" was fiction); omitting `registerLibrarySymbolNodes`
→ 171 false positives **on the old customer sample**. `test/_baseline.js` is truth. Against the synthetic sample every
producible row measures **0** (`archives-only` and `none` measured, and they agree — proof its code names no library
symbol at all); the `.tmc` rows are labelled inference, not measurement, because a `.tmc` only appears after a TwinCAT
build. Re-measure rather than trust the table if one ever lands.

## External symbols: five sources, all load-bearing (`libsymbols.js`)
~32k symbols on a large real project (1551 on the synthetic sample), ~200 ms, registered into the index **on demand, per document** — registering all up front took the
diagnostics pass 1.5 s → **78 s** (`Object.keys()` runs per identifier). Don't "simplify".
- **ZIP archives** (`.compiled-library`, `-ge33`, `.library`) — names in a `__shared_data_storage_string_table__`
  entry. **`.compiled-library-v3` is opaque** (magic `10 a6 d5 a7`), skipped. Dropping `-ge33` once stranded
  Tc2_EtherCAT / Tc2_ControllerToolbox / Tc3_IotBase / Tc2_XmlDataSrv.
- **The project `.tmc`** — only source of **struct fields, enum values, FB/interface methods (with params)**; an
  unmarked `<Method>` param is an INPUT (unlike an unmarked SubItem). Only the ~354 types the project *uses*; **no
  functions, no constants, no ACTIONs**.
- **`.plcproj` namespaces** (`libraries.js`).
- **`library-signatures.xml`** (optional; generator below) — function sigs, FB I/O for unused FBs, global constants.
  No FB methods / struct fields → **`.tmc` wins on overlap**. Gitignored — never leave one in `sample/`.
- **browsercache** (`browserCache.js`) — FB/interface method + property **names** for every referenced library (below).

Library nodes are `external:true`; `typeFromNode()` maps them to the **anonymous** UNKNOWN. That anonymity is
load-bearing — a *named* unknown makes `declarationTypes` flag it; same for `dutKind==='alias'`. **Member-checking
library types must stay OFF** — four guards in `types.js` (`lookupMember` returns `undefined` not `null`; the taint
propagates to derived member types; `isAssignable` = ok if either side external; `getCallParams`/`getInitParams`
decline on external). Disabling guard #1 → 79 false positives (`AXIS_REF.ReadStatus` is an ACTION the `.tmc` lacks).

## Library tree: grouping + members
- **Grouping is data-driven, NOT name prefixes** (`E_DriveDynamicParameter` is not an enum): `type="Interface"`→
  interface; a `VarGlobal` whose constants are all **self-typed** (DataType≈Name, case-insensitive) = **enum** (the
  constants are its values); a mixed-type `VarGlobal` = **GVL**; `type="Type"` stays opaque, and the `.tmc` upgrades
  used ones to struct. Interfaces + GVLs groups added; enums/GVLs expandable, members insert namespace-qualified.
- **browsercache members** — FB/interface expand to method+property **names** (`%ProgramData%\…\Managed Libraries\
  <Co>\<Title>\<Ver>\browsercache`, plain XML). **Names only** — no params/return (those live in the opaque binary
  `.object` entries), so the `.tmc` wins on overlap and a browsercache method carries **no `params` key** (tree shows
  a bare name, not a fake `()`). A direct child of FB `{6f9dac99}`/interface `{6654496c}` is a **property**
  `{5a3b8626}` else a **method**; Get/Set accessors are a property's own children. **No distinct ACTION TypeGUID** —
  `{f89f7675}` is an interface method. `indexBrowserCache` runs LAST in `indexLibraries`.
- **GVLs:** members come only from the signatures' `<Constant>` entries — the generator exports only
  `VAR_GLOBAL **CONSTANT**`, never plain globals (browsercache GVL nodes are leaves; `.tmc` has no GVLs). So a GVL of
  non-constant globals genuinely shows no members and renders as a **leaf** with a `no exported globals` hint + a
  tooltip (not a bug — verified: those `VarGlobal` blocks are just `<Name>`). **Compiler-internal `__*` names** (auto-
  generated backing GVLs like `__TL_Foo__GVL`) are **hidden from the tree** (`getLibraryCatalog` filters `/^__/`;
  display-only, the names stay declared symbols).
- **Struct hard-limit — investigated + verified, do NOT re-chase:** structs the `.tmc` doesn't cover stay in "Data
  Types". struct/enum/alias share ONE "DUT" TypeGUID (`ST_Robot_DI`==`E_RobotState`==`{2db5746d}`), DUT nodes carry
  no fields, signatures are bare names, and `GetLibraryIecDeclaration` is E_NOINTERFACE on this build → struct-vs-alias
  is not recoverable offline (closed routes: encrypted `__languagemodel` entropy 7.999; opaque binary `.object`;
  Beckhoff decoder DLLs need the dead-headless CODESYS host).

## Signature generator (`scripts/generate-library-signatures.ps1`, run by `twincat.updateLibraryDefinitions`)
**Every DTE incantation is documented in the script's own header — read it before touching; each line was paid for
empirically.** Load-bearing traps (in the header): normalize non-numeric versions to `*` (else `AddLibrary` silently
drops the library); **never name a local `$shellExe`** (PowerShell names are case-insensitive → collides with the
`$ShellExe` param and ran the wrong bitness); **NEVER `GetActiveObject` — use `Get-DteByPid`** (it once `Quit()`-ed a
user's open shell); bitness is the user's choice, x64 the more complete source on the test rig.

## Find References: a bug in ONE FB is a PARSER bug until proven otherwise
**Exact Objects-tree navigation fixed 2026-08-18:** definition/reference navigation already carried
the target `componentId`, but `extension.js` discarded it and revealed a synthetic file node. The Objects provider
also derived component parents from the backing file's disk path, skipping the file, virtual folders and property
node, so VS Code could not expand to the actual descendant. The webview now reports every component it actually
loads; the host reveals that exact method/property/action/transition/Get/Set and keeps the confirmed id while a
retained tab is hidden. `treeDataProvider.js` attaches the logical parent chain and parses only the target XML—the
shared cached project map is still used at the file/disk boundary, never rebuilt during reveal. Root/file activation
still reveals the file. `test_tree_reveal` covers all component kinds plus nested virtual folders; the installed
dev-host intercepts the real `twincatExplorer` TreeView and proves exact reveals (including tab-away/back).
**FB_init qualifier/identity fix verified 2026-08-18:** the sample's
`THIS^.refExtendOut REF= refExtendOut` exposed two independent collisions. Definition treated
`THIS^`/`SUPER^` like an ordinary dotted path, then fell through to the same-named method variable;
they now resolve explicitly from the current/immediate-base FB and never fall through. References
also inferred a cross-file XML definition's scope from its component-local line as though it were a
whole-ST-unit line, so GVL_System's `refExtendOut`/`refRetractOut` FB_init argument could be mistaken
for a root variable at the same coordinates (the real sample returned zero references). `componentId`
is now authoritative for method definitions; focused THIS^/SUPER^ definition+reference tests and the
real sample live path cover both names. `THIS^`/`SUPER^` are also shared `resolvePathType` heads, so
nested chains retain the explicit instance (`THIS^.stChild.value`, `SUPER^.stChild.value`) even when
a method/current FB shadows `stChild`; separate nested definition+reference regressions cover both.
The classic: `fbQueue.Get(Item:=n)` read as a GET **accessor** → parser scanned for an `END_GET` that never comes and
swallowed 24 of an FB's 44 methods (their vars invisible → completion/diagnostics/definition silently broken there;
references kept the unresolved). Check `node.methods.length` vs the `METHOD` lines. Guarded by `test_parser_constructs`.
Scope rules (`test_references_scope`): a method's plain `VAR` is private, but **`VAR_INPUT/OUTPUT/IN_OUT` are
parameters, named at call sites — do NOT confine them** (user corrected me). A named arg belongs to the CALLEE;
a method var's identity is (POU family, method **name**, var name). A named-arg **VALUE** (`x:=x`) resolves in local
scope, not to the parameter — `definition.js` gates the param-name branch on the *next* token being `:=`/`=>` (fixes
definition AND references, which resolve via `definitionAt`). **FB_init decl-site** `inst:FB_T(p:=v)` matches by FB
type via `classifyCallSite` kind `declInitList`.
**Stray `.st` mirrors** (outside the skipped ST_Files/) shadowed same-named XML nodes — the node's uri was hijacked,
the scan read the stale mirror and the real .TcPOU was invisible until opened. Fixed: `parseAndIndexDocument` never
lets a plain .st steal an XML-backed symbol (`test_st_shadow`).
**Duplicate object names from orphan files** (0.3.0 rename smoke, real project): a leftover `POUs\Modules_bak\` backup —
a full copy of `Modules\`, NOT in the `.plcproj` — won the name-keyed index (last-write-wins, sorts last), so a
GVL rename's reference scan visited the orphan `FB_Feeder` (no refs) and never the real one; visu updated because it
walks files directly. Fixed: the index is **scoped to the `.plcproj`** — each project's `objectPaths`
(`createProjectMap`, `projectMap.js`) lists only what it `<Compile>`s, so an on-disk orphan is never indexed. The
original fix used `collectPlcProjObjectPaths`, which unioned every `.plcproj` into one set; that union is exactly
what made multi-project workspaces collide, and it was **deleted** when the partition landed. `indexTwinCatDirectory
(index, dir, includedPaths)` survives for the no-`.plcproj` fallback (null set = index all). Sample has 0 objects
outside its `.plcproj` → the gate is a no-op there, ratchet safe (`test_plcproj_scope`). NOT scoped: `.st`
(`indexStDirectory`, which now routes per file) and the visu walk — neither hit the duplicate-name bug.

## Other findings worth not re-deriving
- **Init syntaxes bind differently:** `inst:FB_T(p:=v)` → FB_init's VAR_INPUT (may be inherited → a jump carries the
  *declaring* node's uri); `inst:FB_T:=(p:=v)` → the FB's **own** VAR_INPUT. `classifyCallSite()` is the single shared
  place (definition + completion). Diagnostics take the **union** (`getInitParams`) — don't "fix" it.
- **Reference navigation:** `setPendingSelection` is cleared only by the webview's `selectionApplied` ack (a hidden
  webview's context is torn down, losing the post); `highlightTarget` retries a few frames then searches the intended
  *line* (a 50 ms timer raced to the FIRST same-word occurrence). Panel groups showed a dead expand-arrow (children
  never fetched) when `collapsibleState: Expanded` raced `reveal()` during refresh — fixed with stable TreeItem ids +
  Collapsed nodes + reveal-driven expansion of every root (`expand: 2`).
- **Find References cache:** `readStForFile` caches ST **text** keyed on mtime; word-test a file before tokenizing.
  **Don't cache tokens** (held 19.3 of 22.7 MB on 152 files). The **duplicate search** (peek + panel) now runs on
  **every** Find References (the panel populates unconditionally). Other files are read from **disk** → references into
  a file with unsaved edits in another tab see the *saved* version. `test_references_cache` guards stale-cache + a
  case-sensitive pre-filter dropping hits.
- **Webview:** the CSP needs `font-src ${cspSource}` (codicon font, else blank icons), and the worker AMD `baseUrl`
  must be the monaco-editor **root** (not `.../vs/`, which doubled to `.../vs/vs/…` and 404'd the NLS). The
  `min-maps/*.js.map` CSP error is **DevTools-only, left as-is** — no `connect-src` on purpose (the webview makes no
  network calls).
- **Objects tree icons** (`objectKinds.js`): assert distinct **codepoints**, not names — `symbol-function/-method/
  -constructor` are one glyph (60044) and an unknown id renders blank. `test_object_kinds`.
- **ST lexer** (`test_lexer_literals`): string escape is `$` not `\`; REAL exponents (`3.4E+38`); `_` digit
  separators. Nested block comments `(* (* *) *)` not handled (a CODESYS option, default off).
  **Three grammars must agree on this and two did not** (user report 2026-08-10, fixed 0.6.3): the Monarch
  tokenizer and `syntaxes/twincat-st.tmLanguage.json` both carried C-style `\\.` escape rules copied from Monaco's
  sample grammar, so a Windows path `'C:\Temp\x\'` ate its own closing quote and highlighted as a string until the
  next apostrophe anywhere below (the reported case: an `FB's` in a comment 16 lines down). The lexer was always
  right. `test_st_strings.js` now pins all three together; `run_pragmas.js` proves it through Monaco's own
  tokenizer. A `@wstring` state was added at the same time — the webview never tokenized `"`-quoted WSTRINGs.
- **Go to Definition must carry pane + localLine, like references already does** (same report, fixed 0.6.3).
  The LSP returned the correct range all along, but the webview threw it away: `openGotoTarget` passed `null` and
  the same-component branch of `provideDefinition` used `findWordInPanes` → `matches[0]`, so F12 on `bDone` landed
  on the first `bDone` in the FB's header comment instead of its declaration. `custom/definition` now maps the
  absolute unit range through `absoluteToLocal` (the shared `createStResolver` handles a cross-file target) and the
  webview selects that exact location, keeping the line- and word-search fallbacks for stale content.
- **Multi-interface inheritance:** `INTERFACE EXTENDS I_A, I_B` — nodes carry **`extendsAll`** (array; `extends` stays
  the first parent); EXTENDS walkers traverse the DAG breadth-first. `test_interface_multi_extends`. FBs/structs stay
  single-inheritance.
- **Libraries view:** row label is the **namespace** (three spellings differ); `indexLibraryTitles` runs twice per
  pass (keys `kind|include|namespace` or entries double); resolve `symbolCount`/`types` **lazily**; a `.plcproj`
  change must `custom/reindex` **then** refresh; TwinCAT files are webviews (no `activeTextEditor`) → Insert routes
  via `insertTextIntoActivePanel()`.
- **Autocomplete is caret-context aware** (`classifyCaretContext`): `x:▮`→types+namespaces (no `END_IF`); `x:=▮`→
  values; call parens→params first. **Unknown context ⇒ full list, never nothing.**

## Webview browser harness (`test/browser/`, needs `npm i --no-save playwright`)
The only test of `media/editor.js` — **run both runners whenever it changes**. `run.js` (references peek,
17 assertions), `run_pragmas.js` (folding + Monarch pragma scopes, 29). Every guard verified to FAIL,
not just to pass. DEVELOPMENT.md documents both. Outside `npm test` on purpose (needs a browser) and safe
there: `test/run.js` only discovers top-level `test/test_*.js`. Moved out of `scratch/` 2026-08-05, which
is now **git-ignored** — a local playground, so anything worth keeping must live in `test/` or `scripts/`.
**Navigating away must DISMISS the peek** (0.4.1; user found it, dev-host, reported as "the arrow on top of the
peek window disappears"). Monaco dismisses a peek itself when a reference opens in the same editor; it cannot
here, because a hit outside the active component round-trips through the extension host
(`openFile` → `twincat.openComponent` → `selectComponent`) and Monaco never learns it happened. The visible
half is the ARROW: it is a decoration, so `loadComponent`'s `setValue` drops it, while the zone widget is not
and survived — a peek with no arrow, hovering over content already replaced underneath it. Closed in BOTH
places, and both are needed: `loadComponent` (same file) and `openPeekTarget` (cross-file never returns
through `loadComponent` at all). Dev-host still worth a pass on the real bridge round-trip.

## Pragmas + folding (0.5.0, 0.5.1)
Shipped: `src/lsp/pragmas.js` + two catalogs, category-scoped highlighting in **both** grammars,
`{region}`/`{endregion}` folding, and attribute-name completion. Findings worth not re-deriving:
- **Infosys is authoritative but NOT exhaustive**, which is why there are two catalogs and why shape
  matching is the base tier. Measured here: `TcGenerated` in **150 of 337** installed library archives,
  `object_name` in 59 archives / **40** uses in real project code, plus `no-analysis` (155), `message_guid`
  (102), `vtable_order`, `old_input_assignments`, `contains_no_copy`, `variable_length_array`,
  `implicit_input` — **none on any Infosys attribute page**. `checks_in_libs` did NOT reproduce (0 hits);
  don't re-add it without measuring. Method: read each archive's `__shared_data_storage_string_table__`
  via `libsymbols.js` — note `readZipEntries` takes a **Buffer, not a path**, and a try/catch around it
  silently yields "no hits" (cost one wrong conclusion).
- **Shape decides colour; the catalog only enriches.** A user-defined attribute must be scoped exactly
  like a documented one — TwinCAT documents user-defined attributes as a feature, so tinting an
  uncatalogued name would be a diagnostic in disguise. Pinned in `test_pragmas.js` and the browser harness.
- **Folding is ours now (`media/stFolding.js`, 0.5.1), not Monaco's.** Markers alone shipped in 0.5.0 and
  the user found two bugs in a day, both artefacts of Monaco's **indentation** folding — the wrong model
  for a keyword-delimited language: (a) an unmatched `{endregion}` truncated the enclosing VAR fold —
  `computeRanges` scans bottom-up and pushes an `{indent:-2}` sentinel that ONLY a matching start marker
  pops, so a lone end marker is a permanent barrier; (b) `{attribute 'TcLinkTo' := ''}` at column 0 under
  an indented VAR body grew its own fold arrow — nothing to do with pragmas, any unindented line did it.
  A `FoldingRangeProvider` **replaces** the indentation provider outright, so stFolding.js must cover the
  keyword blocks (VAR family, IF, CASE, FOR, WHILE, REPEAT, STRUCT, UNION, TYPE) as well as regions or
  `IF … END_IF` silently stops folding — asserted in a browser for that reason. Keywords count only where
  they are CODE: `{IF defined(X)}` is a conditional **pragma**, and reading it as an IF leaves an unclosed
  block that eats every fold below. Regions and blocks use **separate stacks** so one malformed construct
  cannot destroy the other. Registered twice from one dual-mode file (webview `<script>` + `require`) —
  `.st` files in VS Code's own editor had both bugs too. The `folding.markers` in editor.js and
  language-configuration.json are now **inert**, kept as declarative fallback and pinned by test_pragmas.
- **The tmLanguage grammar had NO pragma rule at all** and therefore the same apostrophe bug the Monarch
  tokenizer was fixed for. `#pragmas` now precedes `#strings`.
- The generator (`scripts/fetch-pragma-catalog.js`) is **run by hand only** — offline constraint. Behind
  this machine's TLS-inspecting proxy plain `node` fails with "self-signed certificate in certificate
  chain"; use `node --use-system-ca`.
- Deliberately NOT done: the lexer's Pragma token is still unclassified (nothing consumes it; `tokenize`
  runs over every file on every diagnostics pass), and there is **no hover** — it would need a new
  provider round-trip the catalog does not justify yet.

## R13–R15: shipped detail (moved from HANDOFF.md 2026-12-05)

R13 (PR #37), R14 (PR #38) and R15 (PR #41) are merged and released (v0.11.0). Kept here for their findings, owed hand checks and traps.

- **R13 C++ generation + g++ build: MERGED** into `dev` as PR #37 (squash `02236c8`, 2026-11-13 08:40 UTC,
  user). Design and rules: DEVELOPMENT.md "C++ generation and the g++ build (roadmap R13)"; the full Windows
  checklist is in the PR body. **Verified on Windows by the user (2026-11-13):** TcToolkitSample2 builds with no
  errors; TcToolkitSample shows only the known `has no member named 'STATE'` g++ error (+ the same error from the
  C/C++ extension). **Not reported back yet:** PR checklist items 1–3 and 5–8 (dropdown sync, g++ row, too-old g++,
  IntelliSense provider, Tc2_* library summary, edited `.hpp` / deleted `.gitignore`, cancel leaves no `cc1plus.exe`).
  **Compiler pinned at fork `0ca7eec`** (2026-12-02, development head after S18 A/B; was release N `d9b7c01`, PR #40):
  both samples check at 0 errors / 0 warnings under the profile and build with g++ cleanly (`KNOWN_GPP_GAPS`
  empty). `twincat3.json` gains `fb_property`, `st_actions`, `bare_self_caret`, `enum_dot_qualify`,
  `struct_compare`, `dynamic_memory`, `var_inst` (from fork #188 an `extends: "iec-3"` profile refuses them unless
  listed), `call_result_access`, `library_namespaces`, `inline_array_result` (user calls). The compiler now names
  variables as declared (`'nSimOff'`, was `'NSIMOFF'`): only `test_compile_real.js` relied on upper case; toolkit code
  compares case-insensitively. Release N's FUNCTION `LTIME()` fix (`compilerProvidedTypeNames`) still holds.
  **Backlog (separate item):** `ELEMENTARY` in
  `src/libraryDecls.js` is stale since M — the compiler accepts (and g++ builds) LTIME, LDATE, LTOD, LDT, CHAR,
  WCHAR, PVOID, XINT, UXINT, XWORD, __XINT, __UXINT; only BIT (struct members only), ANY and HRESULT are still
  refused. Declaring them means re-pointing the synthetic "no usable declaration" fixtures off LTIME.
  **Rule for g++ tests** (Windows CI was red once for it): never let a test reach the host's g++, PATH, MSYS2 or
  registry: inject `machine`/`gppMachine`, `msys2Root`, `ready` and `registrySettled`.
- **R14 Build (and Activate) through XAE: MERGED** into `dev` as PR #38 (squash `64ff7d9`, 2026-11-13 12:50 UTC) after the user's Windows check passed in full (below). Was on `claude/r14-xae` (2026-11-12; based on the R13 branch,
  PR #37 not yet merged; nothing here ever ran PowerShell or COM — every ps1 change is checked as text only, the
  user's Windows run is its parse check). Driver `resources/xae/build-plc-project.ps1` = the builder
  `scripts/Build PLC project/build_plc_project.ps1` (b578199) + opt-in `-Json`/`-ShowWindow`/`-ListTargets`/
  `-CancelFile`; hand-synced with the builder and `templates/`. Headless by default (`tcToolkit.xaeBuild.showWindow`
  false); activation ALWAYS shows the window; a version switch keeps it visible. Commands `twincat.xaeBuild`,
  `twincat.xaeBuildAndActivate`, `twincat.xaeShowTargets`; channel *TC Toolkit XAE Build*; Problems in `twincat-xae`.
  Design, protocol, cancel/kill rules: DEVELOPMENT.md "XAE build (R14)" (the 28 review fixes of 2026-11-12 are in
  git history). Phase 2 (each needs a Windows probe first): boot project, remote targets, single-project build,
  routes, attaching to a hidden shell.
  **Windows runs (user, 2026-11-13, XAE Shell 64 on 4026.28):** the driver parses and runs under Windows PowerShell.
  Step 1 PASSED (sample 1 headless: BUILD SUCCEEDED, no window, no `TcXaeShell.exe` left); step 2 PASSED (window
  shown throughout). Settled: `$dte.MainWindow.Visible` is UNREADABLE on 4026 shown or hidden (`describeUiMode`
  reports the requested mode + SuppressUI). Sample 2's system project is a `.tspproj` (lookups fixed, 706dfde).
  Sample 2 (3.1.4024.62) on a 4026-only machine → `progid-not-registered` → one modal offering XAE Shell 64, then
  `-TcVersion <ProgId> -AllowVersionMismatch` (b6d831d; DEVELOPMENT "The project's XAE Shell is missing").
  **Pane parsing + placement (this commit, Linux-verified; from the user's runs on c24dc06, sample 1 with
  `h;` planted at MAIN implementation line 14, 4026.28, OS (x64)):** the typed reader WORKS. Headless:
  the error list gave 2 EMPTY items + a file-less "Project 'TcToolkitSample_PLC' build for platform
  'TwinCAT OS (x64)' failed." item (all warning level, so "3 warnings (0 placed)"), the Build pane had
  `MAIN.TcPOU(22) : error: C0189: …` and `(21) : warning: C0139: The code 'h;` + a wrapped line; Problems
  empty, no fallback. Window shown: the items were FILLED, `file` = `<path> (Impl)` and `line` = pane line
  (14/15), but the suffix broke the path match → "0 placed". **Settled: the Build pane's line base is
  'object'** (declaration lines then implementation lines: 21 = 7 + 14, 22 = 7 + 15) —
  `PANE_LINE_BASE`, src/xaeErrorPlacement.js. Now: the pane is parsed in JS (`parseOutputPaneLines`;
  English + German level words, wrapped messages, stop lines), list suffixes `(Impl)`/`(Decl)`/component
  are parsed, both sources de-duplicated, empty items dropped, the project-failed item is one `XAE:`
  channel line (not counted), counts come from the de-duplicated set, unplaced messages print their own
  severity, the compiler code is the Problems code, and **the fallback runs whenever a confirmed exit 1
  placed nothing** (`needsCompileFallback`). The pane's trailing `Fehler: Unbekannter Fehler (Ausnahme von
  HRESULT: 0x80004005 (E_FAIL))` comes from the solution-level build after the PLC project failed: not a
  message, kept in the channel only. No ps1 change. Fixtures `errors-pane-planted-headless`/`-visible`.
  **Unverified:** how the pane numbers a method/action/property/transition of a POU (an 'object' line in
  an object with child components is placed on the root, "(location approximate)"; a capture with an
  error planted in a method confirms it), what the list suffix looks like for a child component (parsed
  tolerantly: `(M_Foo Impl)`, `(FB.M_Foo Decl)`, `(State Get Impl)`), `(Decl)` itself, GVL/DUT pane
  lines (declaration only, assumed), other UI languages' level words (English + German only).
  **Typed error reader + compile-check fallback (c24dc06; the reader is now Windows-verified):**
  user run on 6abbb52 (sample 1 + planted error, 4026.28, OS (x64)), headless AND `-ShowWindow`: "Projects
  failed: 2", the late-bound error list null, the Output window null → Problems empty. **Cause (Beckhoff
  Infosys "Reading the VS output and the error list"): late binding does not resolve
  `ToolWindows.ErrorList.ErrorItems` in PowerShell; C# through EnvDTE does.** Now:
  - A. all three ps1 copies carry `Get-XaeShellInstallDir` (ProgId `LocalServer32`, then
    `Program Files[ (x86)]\Beckhoff\TcXaeShell`; vswhere NOT used — my call, the assemblies must be the
    shell's own), `Initialize-TypedDteReader` (LoadFrom EnvDTE/EnvDTE80 [+ Microsoft.VisualStudio.Interop,
    stdole] from `Common7\IDE\PublicAssemblies`, one `Add-Type` per run, class `TcTkTypedDteReader1` —
    bump the suffix when the C# changes), `Read-TypedErrorList`, `Read-TypedBuildPane` ("Build" pane).
    Typed first, late-bound only when it gave nothing; the error list after every build (warnings on
    success); `errorDetails.route` typed/late-bound/none (+ `errorListRoute`, `outputRoute`).
  - B. `Get-OutputPaneTexts -WindowNote` names the real window mode (it was hard-coded "hidden").
  - C. route none on a confirmed exit 1 → `twincat.compileProject` once per solution project with
    `{fromXae, append}` (no popup/notification/C++ of its own; append keeps the earlier project's
    problems), one combined notification saying the errors are TC Toolkit's check, not XAE's, and can
    differ; no compiler → "skipped: no compiler is configured for it (…)". Not on exit 4 / exit 2.
    *Build again with the window shown* now starts only after the reporting run ends (`whenIdle`).
  **Settled on 4026.28:** the C# compiles under PS 5.1 Add-Type, the DTE2 cast works, ErrorItems is filled
  (window shown) after `Build($true)`. **Unverified:** the 4024 (32-bit) shell's assemblies in 64-bit
  PowerShell, a localized pane name (only "Build" is looked for).
  **Also on this branch:** the toolbar's Build entry and the start page's tile are labelled **Build** / *Build
  project* (user request), and (user, 2026-11-13) every user-read "Compile Project" is now "Build Project";
  command ids, context/setting keys, the `TC Toolkit compile` source and the output channel are unchanged.
  **Windows results later on 2026-11-13 (user):** errors placed and jump by the code link (MAIN body; a method via
  `<file>@<Component> (Impl):N`, fixed b3b7a17); *Switch and remember* writes the setting; the platform dropdown;
  cancel during a build; *Show Activation Targets*; sample 2 onto UmRT_Default refused before XAE (wording now
  names Configuration Manager, 7f4e560) — all PASSED. Open: sample 2 *Build through XAE* on XAE Shell 64 + git status.
  **For the Windows check** (point the `test-*.ps1` at the driver with `-ScriptPath
  ..\..\resources\xae\build-plc-project.ps1`):
  1. sample 1 + `h;` planted (as before), headless AND shown: C0189 on MAIN impl line 15, C0139 on 14,
     each ONCE, not approximate, "1 error, 1 warning (2 placed)", no fallback; then an error planted in a
     METHOD of FB_Station (pane line numbering of a child; the list suffix's form) — capture `-Json`
     **from the sample only**; a clean build with a warning lists it;
  2. (PASSED on 9ed8b7a) *Build and Activate* onto UmRT_Default with the switch question; still to see after the
     review fixes: *Switch and remember* lands in the user (or workspace) settings, and a stalled/failed headless
     activation re-run asks no second target pick or modal; with `tcToolkit.xaeBuild.configuration` set to a name
     the solution lacks, the activation is refused before the modal;
  3. sample 2 (no OS (x64) declared) onto UmRT_Default: refused before XAE starts, naming the platform to add;
  4. Settings UI: the platform shows as a dropdown with descriptions; a custom string in settings.json still runs;
  5. re-run sample 2 on 4026: one shell modal, then a build (does XAE upgrade the `.tspproj`?); the reverse (a
     4026 project where only the 4024 shell is installed, if such a machine exists) must offer nothing;
  6. `-TcVersion` forcing a switch: `ui` reason `version-switch`; 7. `probe-sysmanager.ps1` with/without `-Pump`;
  8. cancel during build (exit 4, shell closed), during the error reads of a failed headless build (exit 4, no
     "Build again" offer) and during activation (refused); 9. *Show Activation Targets*;
  off Windows the commands refuse; 10. with a developer XAE Shell open: a new shell or `shell-not-ours`; a
  solution under `Line [2]` and one on a UNC share build.
  **Open questions (defaults in place):** settings key section `tcToolkit.xaeBuild` (one section); hide the window
  during activation (no); hide after a version switch (keep visible); boot project / remote targets (phase 2);
  child-component numbering in the Build pane (approximate until a capture); PS 5.1
  ConvertTo-Json shapes (one-element arrays), nested `BuildProject`, whether a hidden shell ever hangs on a dialog.
- **Change the solution's target after a gate-3 refusal (user decision 2026-11-16): BUILT on
  `claude/focused-ptolemy-m6acaz`, Linux-verified only.** Case: the `.tsproj` named an old user-mode runtime
  (10.0.0.4.1.1) after a restart gave the new one 10.0.0.5.1.1. Now gate 3's text says "not a runtime on this
  PC" and names the local runtimes (`Get-RuntimeLabels` → `-RuntimeLabels`, builder + driver identical), the fatal
  carries `projectNetId`/`tsproj`/`local[]`, and the extension offers *Change the solution's target…* → pick (local
  runtimes only) → modal (file + both NetIds) → `src/tsprojTarget.js` rewrites the one value byte-for-byte → the
  same activation again. My call (not the user's): the re-run carries the activation confirmation only when the new
  target IS the runtime already confirmed; otherwise it asks for the target again. Design: DEVELOPMENT.md "XAE
  build (R14)", "The solution's target is not a runtime on this PC". **Needs the user's Windows check:**
  `test-activation-target.ps1` (new cases; never run — no PowerShell here) against both the builder and
  `-ScriptPath ..\..\resources\xae\build-plc-project.ps1`; a real refusal (point a copy's `.tsproj` at a foreign
  NetId): the runtimes named, the change written (diff = that one value; XAE opens it and *Choose Target System*
  shows the new target), the re-run activates; **unverified:** that a real `.tsproj` holds exactly ONE
  `TargetNetId` (if XAE writes it twice, e.g. in another element, the button is never offered — then decide which
  one counts) and that XAE keeps no other copy of the target (e.g. a `.user` file) that would win over it.
- **Build and Activate installs the boot project with autostart (user decision 2026-11-16): BUILT, Linux-verified only
  (ps1 text-checked; no PowerShell here).** Calls: SetTargetNetId+readback → `ActivateConfiguration()` → per PLC under
  `TIPC`: `BootProjectAutostart` (root item `TIPC^<name>`, nested `<name> Project` as fallback) set only when False →
  `GenerateBootProject($true)` → `StartRestartTwinCAT()` → after RUN each PLC's ADS state on its `AmsPort`. Never saves
  (`Close($false)`): no project file changes. A boot failure keeps exit 0 but the summary is a warning ("…has no
  program: log in from XAE…"). Design: DEVELOPMENT.md "XAE build (R14)", "Boot project with autostart". **Needs the
  user's Windows check:** `test-boot-project.ps1` against builder and driver; Build and Activate onto UmRT_Default →
  channel `Boot project: <name> installed…`, `PLC <name> (port 851): RUN.`; restart the runtime → PLC back in RUN;
  `git status` clean. **Unverified:** which item answers on 4024/4026, GenerateBootProject accepted between activation
  and restart (no dialog, no implicit save), `Get-TcAdsState -Port 851` returning the PLC state.
- **Stale user-mode NetId (user's 4026 machine, 2026-11-16): FIXED on `claude/focused-ptolemy-m6acaz`, Linux-verified
  only (ps1 text-checked; no PowerShell here).** Each instance start rewrites the shared `TcRegistry.xml`, so a
  closed second instance left a NetId nothing answers to, offered as "(project)". Rule (decided): trusted when a
  `TcSystemServiceUm.exe` with `-n "<name>"` runs AND the file's LastWriteTime <= newest such start + 5 s
  (`NetIdSource` 'file-time'). **A running runtime also rewrites its own file** (user's data: start 16:49:08, write
  16:50:40, same instance, during activation → first Build and Activate refused as "rewritten", second worked — why
  the second passed is still unexplained), so `rewritten`/`unverifiable` are now confirmed over ADS before failing:
  `Confirm-UserModeNetIdTrust` (pure, probe injected) → `Test-UserModeNetIdOverAds` → `Read-TcAdsState` (port 10000,
  2 s, cached per NetId per run; `Get-TcAdsState` now wraps it). Valid AdsState → trusted, `NetIdSource` 'ads';
  else unknown, fail closed, reason "the configuration file changed after this runtime started; its AmsNetId could
  not be confirmed over ADS: no runtime answered at <NetId> (ADS error 0x7)". `not-running` is never probed.
  Design: DEVELOPMENT.md "A user-mode runtime's AmsNetId is trusted only for a running instance". **Needs the user's
  Windows check:** `test-activation-target.ps1` (never run) against builder and driver; Build and Activate onto
  UmRT_Default right after an activation → no refusal, *Show Activation Targets* shows "AmsNetId confirmed over ADS";
  close the runtime → "not running", never offered. **Unverified:** `AdsSyncSetTimeout` honoured by the 4026
  TcAdsDll; an answer at a stale NetId cannot come from elsewhere (a route to a remote system with that NetId would
  be trusted); `Win32_Process.CommandLine` readable unelevated; the TcAdsDll search (Common64 under Program Files
  only — a 4024 `C:\TwinCAT\Common64` is not searched; `tcToolkit.adsDll.nativeDllFolder` now covers it).
- **ADS DLL paths configurable (user request 2026-11-16): BUILT on `claude/focused-ptolemy-m6acaz`, Linux-verified
  only (no `.ps1` ran).** `tcToolkit.adsDll.dotNetLibrary` (TwinCAT.Ads.dll → helper `-AdsDll`) and `nativeDllFolder`
  (TcAdsDll.dll folder → helper `-AdsNativeDir`, driver/builder `-AdsDllDir`); machine scope, empty = search as before;
  a set path is used as given (not found → said with the path, no fallback). Hints + "Open Setting" on Go Online's DLL
  failures, the activation summary (`activation.dllProblem`), the no-targets error and Show Activation Targets.
  Design: DEVELOPMENT.md (online "Helper", XAE `-AdsDllDir`); `probe-sysmanager.ps1` left hardcoded. **Needs the user's Windows check:**
  helper/smoke with a wrong `-AdsDll`/`-AdsNativeDir` → ready `dll-not-found` naming the path; a right one → loads; the
  driver with `-AdsDllDir <wrong>` on Build and Activate → ACTIVATION INCOMPLETE with the folder, Open Setting works.
- **R15 phase 3a, "Local runtime" targets the user-mode runtime's own NetId (user decision 2026-11-16): BUILT on
  `worktree-agent-afcabb7ac39b6a6e3` (off `5a60a8e`), Linux-verified only.** `src/online/localRuntime.js` runs the XAE driver's `-ListTargets`
  WITHOUT `-SlnPath` (no COM/XAE; no `.ps1` change) when the Go Online pick opens (Windows, router mode, router on
  this PC), plus `tasklist` for `TcSysSrv.exe`; after a *Local runtime* pick (progress while it still runs): 1
  trusted user-mode runtime and no possible kernel runtime → its NetId, logged "Local runtime: user-mode runtime
  UmRT_Default at <NetId> (read from its configuration, instance running). (discovery N ms)"; several, or a
  "Real-time runtime" record while TcSysSrv.exe is not known absent → a pick (router runtime row = localhost); none
  or a failed discovery → localhost as before, and the "Enter AMS Net ID…" hint adds why. Never cached; recent list
  keeps the concrete NetId. Design: DEVELOPMENT.md "The local runtime in user mode". Harness
  `test/test_local_runtime.js`. **Unverified:** the discovery's real cost (expected 1-3 s); `TcSysSrv.exe` being
  the kernel-mode service's image name; whether a kernel-mode PC with a running user-mode runtime reports the
  real-time record (the user's UM PC reported none). **User's Windows steps:** (a) user-mode PC, runtime running:
  *Go Online… → Local runtime* → progress "finding the local runtime", then `Online: Local runtime (UmRT_Default) ·
  Run`; copy the channel's "Local runtime: …" line (with the discovery ms) and the "Going online:" line (NetId must
  be the console window's `AmsNetId`); (b) restart the runtime (or reboot, NetIds swap) → Go Online again uses the
  new NetId without asking; the old one shows as *Used before*; (c) close the runtime's console → Local runtime →
  fails with the Enter AMS Net ID hint plus "UmRT_Default: this runtime is not running …"; (d) in a terminal,
  `tasklist /FI "IMAGENAME eq TcSysSrv.exe" /FO CSV /NH` on this PC (and on a kernel-mode PC if one exists) —
  copy the output; (e) on a kernel-mode PC: Local runtime still reaches the PLC (no pick unless a user-mode
  runtime runs too).
- **R15 phase 2, user-mode fallback through TwinCAT's ADS DLL: DONE on `claude/focused-ptolemy-m6acaz`, Linux-verified
  only (2026-11-16).** Measured on the user's 4026 user-mode PC: `TcSystemServiceUm` resets ads-client's TCP connection
  to 127.0.0.1:48898 (`socket error -4077`), `EnableAmsTcpLoopback=1` + reboot did not help, Beckhoff's .NET stack
  works. Now: on Windows, router mode, router on this PC, and a reset/refused/closed connect or a failed port
  registration (`adsClient.isRouterRefusal`) → the same ads-client code over `resources/online/ads-helper.ps1`
  (powershell.exe, JSON lines, raw ADS only; `src/online/helperClient.js` subclasses `Client`, overriding only the
  transport; notifications polled, one sum read per 100 ms tick). Design, protocol, limits: DEVELOPMENT.md "User-mode
  fallback". Harness `test/test_ads_helper.js` (real ads-client over `test/_fakeAdsHelper.js`). The misleading "No ADS
  router answered" for a RESET is now "…answered but reset this client's TCP connection" (backlog item folded in).
  **Nothing of it has run on Windows.** Unverified: the `.ps1` itself (no PowerShell here: overloads `Read`/`Write`/
  `ReadWrite` with `AdsStream, offset, length`, `Connect(port)` for 127.0.0.1.1.1, `ClientAddress`, the `ErrorCode` walk,
  the registry value names); a 4 MiB read buffer for SymbolInfoByNameEx/DataTypeInfoByNameEx (ads-client asks
  0xFFFFFFFF); the latency. **User's Windows steps:** (1) `powershell -NoProfile -ExecutionPolicy Bypass -File
  "scripts\Online helper smoke\smoke-ads-helper.ps1" -NetId <runtime NetId>` — copy the whole output (ready line, port
  10000 and 851 answers, ProjectName, ms per request); (2) in VS Code: *Go Online… → Enter AMS Net ID…* with the
  runtime NetId → expect the *TC Toolkit Online* lines "…refused this client's TCP connection…", "Connected through
  TwinCAT's ADS DLL (…)", "Online: … over TwinCAT's ADS DLL (user-mode fallback)"; then the R15 check list below
  (items 4-10) through it; (3) *Local runtime*: now phase 3a below; (4) close VS Code while online: no
  `powershell.exe` left (Task Manager).
- **R15 ADS online monitoring: phase 1 merged into `claude/focused-ptolemy-m6acaz`** (built 2026-11-13 on `r15-ads`,
  based on `c9ace3f`; no PR yet). Decisions D1-D9: DEVELOPMENT.md "Online monitoring (roadmap R15)".
  Design and file map: DEVELOPMENT.md "Online monitoring (roadmap R15)". `ads-client` **2.2.0 pinned** (pure JS; loads on
  Node 16.13 and 22; licences of it and its 5 deps in THIRD-PARTY-NOTICES, all six licence files listed by `vsce ls`).
  Harnesses `test_ads_*.js` run against an in-memory PLC (`test/_fakeAds.js`); **nothing has touched a real PLC or router.**
  **Review rounds 1-4 (2026-11-13): every confirmed finding fixed and committed**, each pinned by a block
  of `test/test_ads_regressions.js` (`R2#n`, `R3#n`), `run_online.js` or `test_definition_frames.js`; the per-finding
  detail is in those tests and the `r15-ads` commit messages. Still worth knowing: the round-3 frame fix (xmlIndexer
  ranges now in raw-unit coordinates via `unitLineMap`) costs ~+27 us per indexed file; `compileCommands.currentText`
  deliberately ignores a stale stash and never drops one.
  Behaviour changes to note for the Windows check: the modal/log target now reads `Local runtime (localhost:851)`;
  an unqualified name inside an FB that extends a library FB shows no inline value (cannot tell member from global).
  **Mismatch guard (coordinator review, 2026-11-13):** a name match alone does not prove the same code, so
  `src/online/codeIdentity.js` checks name + variable layout (last build's `.tmc` symbols vs the PLC's symbol upload,
  name and size) + sources edited after the `.tmc`. It cannot see a body-only change built but not downloaded (XAE's
  compile id has no documented ADS read); UI and README say so.
  **Decisions taken by the implementer (confirm or overturn):** writes need the setting AND a per-session enable
  modal (D5's "per session"); the status-bar item is hidden while offline; no toolbar/start-page Go Online button
  (palette, Watch view title, status-bar menu); target picker = local runtime + recent + typed NetId (no route listing:
  the router's route table has no documented ADS read, R14's listing needs XAE and only lists local runtimes); with
  several FB instances the first is shown and the user is told once; property accessor bodies and arrays of FB
  instances are not monitored; a name-matching project with layout/edit differences still shows values (read by
  name) but blocks writes; per-symbol type mismatch shows "type differs".
  **Windows check list for the user (needs a real PLC; record results here):**
  1. Note the TwinCAT build, kernel vs user mode, Hyper-V/VBS on or off.
  2. Local runtime in RUN with the sample (or any project) downloaded: *Go Online…* → *Local runtime*. Expect the status
     bar `Online: Local runtime · Run`; if it fails, copy the notification and the *TC Toolkit Online* channel text
     (the 4026 user-mode case now falls back to TwinCAT's ADS DLL — see "R15 phase 2" above).
  3. A remote PLC with a route made in XAE: *Enter AMS Net ID…*. While XAE is logged in to the same PLC, confirm XAE
     stays connected.
  4. Open MAIN and a GVL: values at line ends (declarations) and after variables (implementation), refreshing; open an
     FB: the "Instance: …" note and values; an FB with several instances: the note and *Select FB Instance…*.
  5. **Code check probes:** (a) is `_AppInfo.ProjectName` exactly the `.plcproj` name (case)? (b) after a fresh XAE
     build + download, does the channel say "Code check: passed" with N symbols matching? If it reports layout
     differences, copy the first lines (the `.tmc` vs upload name/size mapping is the unverified part, e.g. I/O-mapped
     or `{attribute 'hide'}` symbols). (c) edit a POU, save → "edited since its last build", writes blocked;
     (d) copy the logged `_AppInfo.AppTimestamp` and the `.tmc`'s modified time after a build+download — do they relate?
     (e) is there a `_CompileInfo` folder, and does its newest `.compileinfo` name change on every build?
  6. Forces: force a variable in XAE → status bar "Forces active" (4026.21+); on 4024 the tooltip says "not reported".
  7. Writes: with `tcToolkit.online.allowWrites` off → refused with *Open Setting*; on → enable modal, write modal
     (target, path, old/new, PLC state), value changes in XAE, line in the channel; unsaved edit → refused.
  8. PLC Watch: add from the editor and by typing a path; a struct/FB expands; a LINT/ULINT entry updates (library
     issue #189 path) without an error; set `maxNotifications` to 2 and add 3 → message once.
  9. Is a symbol path found when typed in another case (`main.ncyclecount`)?
  10. Go Offline, and close VS Code while online: no lingering ADS port registration (XAE's ADS monitor or `netstat -ano | findstr 48898`).
  11. **Start/Stop PLC** (Linux-verified only): the Actions menu's entry / PLC Watch title shows *Stop* in Run → modal → XAE
     shows Stop, entry turns *Start* at once, "PLC stop on …: done" logged; then Start. Repeat over the user-mode helper
     (`writecontrol` = `WriteControl(StateInfo(AdsState, short))`, unverified against TwinCAT.Ads 4.3.32).
