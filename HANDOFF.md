# HANDOFF

Where the work *stands*. Read before starting; keep current (handoff rule in [CLAUDE.md](CLAUDE.md)). Target under
500 lines (user ruling 2026-11-09) — prune finished items rather than appending, but never drop a real finding to hit it. **Shipped features
live in git history (PRs/commits); the findings that would cost to re-derive live in
[docs/handoff-findings.md](docs/handoff-findings.md)** — read the section covering what you are about to touch.

## Status
- **v0.13.0 released 2026-12-04** (GitHub release `v0.13.0` with its VSIX; `dev → main` PR #69, release run
  47353431634): compiler re-vendored at fork `ff326fdd` (S18 batch H + S19), the `twincat3` profile gains
  `query_interface`/`query_pointer`, the editor highlights/completes those operators. Published to the VS Code
  Marketplace and Open VSX by the *Release* run (both jobs succeeded). Suite 150/150 FULL, CI green.
  **Trap from this release:** merging `main` into `dev` auto-merged `resources/compiler/include/iec_std_lib.hpp`
  and duplicated a 100-line block (fixed in `1fb06c9`); for `resources/compiler/**` take the dev side explicitly
  when merging main, then run `test_vendored_compiler.js`.
- **R18/R19 implemented 2026-12-04 (merged to `dev` as PR #71):** compiler re-vendored to fork
  `74773259ae98a42d32e8fa478e2e9e531ac6232a` (R18 `--test --json`/`--list-tests`, test-mode internal access;
  `THIRD-PARTY-NOTICES.md`/`SOURCE.md` updated). Designs:
  [R18](docs/superpowers/specs/2026-12-04-r18-unit-test-framework.md),
  [R19](docs/superpowers/specs/2026-12-04-r19-st-git-diffs.md).
  **R18:** sidecar `*.test.st` (a scanner that matches the lexer: 2-hex escapes in `'…'`, 4 in `"…"`,
  doubled single quotes, nested `(* … *)`, pragmas, strings and line comments, a name after hidden
  tokens or on the next line, CRLF/CR),
  Test Explorer per file/TEST, project export as compiler-check units, one compiler run per project with the
  vendored runtime include path and the project's conditional-pragma defines, Node 22 discovery through
  Compile Project's `checkSetup` (never a raw `process.execPath`), whole-process-tree kill on cancel/timeout,
  real-file diagnostics in Problems (temporary units in the output), `tests.timeoutMs`, failure location,
  `tests.enabled`. The real R18 run found a blocker the unit tests could not: the test build omitted
  `-I resources/compiler/include` (fixed, now covered by `test_test_runner_real.js`; the timeout/process-tree
  path by `test_test_runner_timeout.js`). `engines.vscode` is now `^1.67.0`: the Testing API's tab resolution
  used by both R18/R19 does not exist on 1.66.
  **R19:** compare with Git/index/revision, a Source Control group of changed objects, Git textconv with an
  Electron wrapper and a version token; query tokens are decoded once, absent sides (staged deletion, unborn
  HEAD) read as empty, and the SCM view resolves a deleted directory's repository.
  **Start page and MCP (2026-12-04):** the page has a Unit tests card (open Test Explorer / refresh) and a
  Git diffs as ST card (enable/disable/refresh), the Settings card opens `tcToolkit.git.stDiff`, and the MCP
  server gains `write_test` (sidecar creation/replacement, symlink-safe, atomic), `list_tests`, gated
  `run_tests` (`tcToolkit.mcp.allowTestRun`, user scope only), `list_st_changes` and `st_diff`; the
  served agent guide has a Unit tests section. `tcToolkit.git.stDiff` (manual/on/off) applies the textconv filter to every
  workspace repository; the enable/disable commands fall back to the workspace's first repository, so the
  start page works with no object open.
  **Not in v1:** `tests.globs`, run-on-build, debugging, test-file Problems for
  temp units mapped back to `.TcPOU` panes. A TEST inside a false `{IF …}` block is still listed (conditions
  are not evaluated at discovery) and is reported skipped when the compiler's report omits it; a file whose
  tests are all in false branches produces no report and shows the run's "no report" error. Manual test owed
  by the user.
  **Sample tests (2026-12-05):** `sample/TcToolkitSample/TcToolkitSample_PLC/Tests/` has four sidecar files
  (18 TESTs): `F_Scale`, `FB_Cylinder` through the project's bound `GVL_System.fbCylinder`, `FB_Station` /
  `FB_StationDerived` (incl. internal `_nErrorId`/`_stStatus` access), `ST_Recipe`. **Executed 18/18 passed**
  with g++ 16.2.0 (WinLibs, installed 2026-12-05; user PATH). Sample gates still 0 diagnostics.
  **Two codegen gaps they exposed, fixed in the fork** on `bugfix/r18-test-codegen`, commit `e90c0d2`
  (pushed): (1) a SETUP FB instance never ran its `FB_init` (the struct emitted `FB_CYLINDER C;` with no
  init, so `refExtendOut`/`refRetractOut` stayed unbound); (2) a property through a file-level global
  (`GVL_System.fbCylinder.bIsExtended`) emitted as a field and failed g++ — the test main has no symbol
  tables. Both have fork tests. **Re-vendored here at `e90c0d2`**; `scripts/vendor-compiler.js` now
  normalizes line endings (a Windows checkout was vendoring CRLF into `resources/compiler/**`, which is
  `-text` and pins bytes). Gates after the re-vendor: vendored-compiler pin, both samples 0/0, sample
  diagnostics 0, typecheck, `test_test_runner_real`, sample tests 18/18.
  **Fork full suite on Windows (g++ 16.2.0), 2026-12-05:** 8621 passed / 411 failed, every failure
  `spawnSync cmd.exe ETIMEDOUT` at `compileAndRunStandalone`'s 5 s run of a freshly built `.exe` —
  reproduced with one file alone, still unexplained (not the changed code; those g++ e2e suites normally
  skip on Windows, `which` from Git Bash made them run). Not a merge blocker for the toolkit.
  **Objects tree (user, 2026-12-05):** `.test.st` files are now listed as read-only `testFile` rows that open
  as text (they were hidden; plain `.st` already showed). Snapshot `test/fixtures/objects-tree-ids.json`
  regenerated (additions only, verified); model test covers the row.
- **Released:** **v0.11.1** on GitHub (2026-11-17 16:32 UTC, Release run 44126083730, VSIX attached; notes from CHANGELOG).
  The run's publish jobs **skipped** both marketplaces (no `VSCE_PAT`/`OVSX_PAT` secrets). VS Code Marketplace has **0.11.0**
  (uploaded by hand 2026-11-17 15:25 UTC); Open VSX has nothing yet. To finish R11: add the secrets (Open VSX: create the
  `a-abushaqra` namespace first), then run *Publish* with tag `v0.11.1` (no new version needed).
- **Fork follow-ups (S13) DONE 2026-11-24:** fork #190–#213 (development `56a51c3`). User decisions and the open
  "Found in #…" follow-ups (unscheduled, user's call) are in [docs/fork-followups.md](docs/fork-followups.md); manual test
  owed by the user; From-tab row 49 summarises batches 1–4. S14 DONE 2026-11-25 (fork #214, row 35 closed).
  **S15 (S13's follow-ups):** plan, batches A–G and 4 user decisions in docs/fork-followups.md "S15"; **S15 done 2026-11-28**: A–G merged (#215–#221; development `35c4e76`). Manual test of S13–S15 owed. S16 (S15's follow-ups) **done 2026-11-29**: A–G merged (#222–#232; development `c8b84eb`); G's open list is S17 (user 2026-11-29). **S17 resumed 2026-12-01:** merged #233 (`c3a95d9`), #234, #237 (`p^` typing), #239 (its follow-up), #235 (values, ROL/ROR width, FB_init order; user 2026-12-01 ×3: an indexed target whose index a call on the right (or an FB/PROGRAM output capture) may change keeps development's value, order made explicit in C++; `1342770`), #238 (METHOD named like its FB: renamed only where its own block declares it, inherited case via a base-class cast; `7d52837`), #236 (g++ failures and checks; `d102d2a`, development head). Batches A, B, C, E, F done. **S17 done 2026-12-02:** batch D merged as #240 (`73aa0ec`, development head); user 2026-12-02: library interface diamonds stay refused; new feature `inline_array_result` silences the inline ARRAY result warning — now in `resources/dialects/twincat3.json` with the 0ca7eec pin. **S18 = S17's leftovers — PAUSED by the user 2026-12-02 after batch B.** A merged #241, B merged #242 (development `0ca7eec`). **Resume with batch C** (7 checks and messages), then D (METHOD inline ARRAY result; may need a user call like `inline_array_result`), then E–G (S18's own follow-ups, added by the user 2026-12-02), then H (user report 2026-12-02: derived FB instance for a REFERENCE TO its base — TwinCAT allows it, support it everywhere; `__QUERYINTERFACE`). Decisions: U1–U3 as recommended; comparisons take the other operand's width (all 2026-12-02). The status, decisions and new gaps are at the top of docs/fork-followups.md "S18". Triage probes in the session scratchpad are not durable — re-probe C on the development head before starting. Gaps the reviews found: docs/fork-followups.md "S17". Fork PR flow now uses `gh api` REST only (GitHub MCP retired): open with body "x" then PATCH the body, review, fix, recheck, `gh api .../pulls/N/merge -X PUT -f merge_method=squash -f sha=<40-char>`. Session scratchpad (probes, worktrees) is not durable. Manual test of S13–S16 owed. Scheduled task checks the For tab
  every 2 h (last answered: For row 48, For-tab rev 51; From-tab rev 39).
- **R17 XAE confirmation in the VS Code window: MERGED** into `dev` as PR #63 (2026-12-02 12:22 UTC). Its commits
  carried a private author email, so `dev` was rewritten (user-approved) to `45b49b2` = `1d24b5b` + #63 as one commit
  under the live.com identity, same tree. Root cause it fixes: Claude Code's VS Code chat panel advertises MCP
  elicitation but answers `{"action":"decline"}` without showing the form; now the TC Toolkit window that has the
  solution open shows a modal (DEVELOPMENT.md "The MCP server"). TC Toolkit now activates on
  `workspaceContains:**/*.plcproj` (user decision). **Owed:** the hand check in real VS Code + Claude panel (modal
  appears; Build builds; Cancel → declined; agent cancel → "withdrawn" notice; window closed mid-dialog →
  not-confirmed). **Stale, not fixed:** the `tcToolkit.mcp.confirmXaeBuild` setting description in `package.json`
  still mentions only the client's form, not the VS Code dialog.
- **v0.12.0 released 2026-12-02** (GitHub release `v0.12.0` with its VSIX; dev → main #65, prep #64): R16, R17, compiler at
  fork `0ca7eec`. On the VS Code Marketplace 2026-12-02 13:08 UTC via *Publish* (the user added `VSCE_PAT`); *Release* now publishes there itself. Open VSX set aside (user 2026-12-02).
- **Last verified:** 2026-12-05 (Windows 11, Node 26, g++ 16.2.0 via WinLibs) — `REQUIRE_FULL_SUITE=1 npm test` green
  (**159/159, Coverage: FULL**; compile-real, mcp-compile-real, cpp-real, gpp-real ran), `npm run typecheck` and `npm run lint`
  exit 0. Windows-only failures fixed on the way: `repoRoot` now normalizes git's forward-slash `--show-toplevel` output
  (two R19 tests compared it to `path` results); `test_core_objects` uses junctions (a symlink needs elevation); the POSIX
  textconv wrapper is not executed on Windows (Node cannot start a `.sh`; its text is still asserted). Earlier: 2026-12-02
  (Linux container, `0ca7eec`) 150/150 FULL. Last VSIX check 2026-11-17: `vsce@4.1.1 package` (no flags) 772 files / 5.08 MB; browser harnesses (2026-11-16) `run.js` 135, `run_online.js` 53, `run_pragmas.js` 47,
  `run_start_page.js` 126 (browsers in `/opt/pw-browsers`). Dev-host last run 2026-11-12 (103 pass / 1 known P8 fail).
- **Native editor header, start page and logo** (user decisions 2026-11-16; shipped in v0.11.0; DEVELOPMENT.md "The
  editor header"). **Left stale:** `media/icon.png` (social preview: old mark and old name; its generator needs Windows'
  Segoe UI). **Not run yet:** the dev-host pass (`test:clickCompile` / `test:toggleSync` click hidden menu items by id)
  and a look in real VS Code themes.
- **Sample 1 XAE warnings (user, 2026-11-13):** C0564 x2 (GVL_System's `fbCylinder(refExtendOut := …)`, "reference to
  uninitialized variable") and C0195 (FB_Station.Cyclic line 28). Fixed in generator and sample (`GVL_Io` BOOLs `:= FALSE`,
  a guess for C0564; `INT_TO_WORD`). **Awaiting the user's XAE re-build**; if C0564 stays, ask before rebinding in code.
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
- **R3.2–R9, settings keys `tcToolkit.*`, R3.5 MERGED** (PRs #32–#35; details in git history and ROADMAP "Done").
  After a branch switch that changes package-lock.json, run `npm ci`. Toolkit lane is done except R10 (trigger-only)
  and R11 (publishing; 0.11.1 released, marketplace uploads pending above). VS Code cannot show an uppercase "TC" from a setting key.
- **Fork lane (2026-11-12):** **S4 done** (fork #131–#132, #134–#139; release L at `3acc3f6`, note in the coordination doc; development equals the gated combined tree, 5972 tests). Lane agent `a182a76c41bf282e2` now on: `--strict` per Figure 12 for bit strings (user), property read through a global FB instance (the R13 g++ gap on TcToolkitSample), SPDX lines on two runtime headers, then coordination row 35 (one-pass diagnostics, threaded-warning scope). Merging stacked fork branches: merge development into the branch with `-X ours` only when the branch contains the squashed content, then check `git diff <branch> HEAD` shows only development's own changes; for independent branches resolve by hand, and verify the final development tree against the gated combined tree. Next fork item after these: S10.
- **Sample diagnostics: 0 against a baseline of 0** — verified with the Beckhoff archives present AND moved aside.

## Branching, CI and repo settings
- `dev` collects day-to-day work; a release is a `dev → main` PR, then the manual *Release* workflow on `main`
  (procedure: DEVELOPMENT.md "Publish a GitHub release"). `dev` has no ruleset — direct pushes are allowed.
- **CI is PR-only** (`ci.yml`, `pull_request: [main, dev]`): lint → typecheck → `npm test` with
  `REQUIRE_FULL_SUITE=1` (a REDUCED run fails), plus a VSIX build check (ruled: "releasable" includes "packages").
  Direct pushes to `dev` trigger nothing; use *CI (manual)* (`ci-manual.yml`, `ref` defaults to `dev`).
- Ruleset `main-1` on `main`: PR required, **0 approvals**, no bypass list, **no required status checks** — a red
  CI does not block the merge button (adding the `build` check is the one change that would). Actions permission
  is `selected` + GitHub-owned (`local_only` killed every run with `startup_failure`). Confirm a run's real
  conclusion before trusting a badge; scan workflow YAML bytes before pushing
  (`.claude/memory/workflow-yaml-needs-a-byte-scan.md`).
- Repo is **Private**. History was rewritten twice and the repo deleted-and-recreated 2026-08-26; that sweep is
  complete. Before any future sweep read `.claude/memory/leaks-hide-in-metadata-not-content.md`, and never restate
  the original names that the synthetic ones (`Acme*`, `FB_Gripper`, `Modules_bak\`, …) replaced.
- **Stale remote branches:** `claude/new-session-ynrdo4` and `claude/project-thread-o6i1sa` are merged into `dev`
  (checked 2026-11-09). The user asked to delete them, but this cloud session's git proxy drops every push
  except to the session branch, so they still exist — delete from the GitHub UI or a local clone.
- **Merge `claude/focused-ptolemy-m6acaz` into `dev` by SQUASH only, every time** (PRs #27, #29 so far): after PR #27 the branch was
  restarted from `dev`, but force-pushing was refused, so the old branch was merged back in (no file changes);
  its history still holds commit `2b06874` with a `Co-Authored-By` trailer that must never reach `dev`.
- **Merge `ccr-d5b51254-r1vu2b` into `dev` by SQUASH only** (user decision 2026-11-09): commit `65d5b1c` on it
  names a private repository the user wants kept out of this repo; the final tree is clean. Delete the branch after.

## Start here (next session)
- **MCP server, R16** (spec `docs/superpowers/specs/2026-12-01-mcp-server-design.md`). **Done 2026-12-01:** phases 1b, 1–6 merged (#54–#61; #61 = docs: CHANGELOG Unreleased, README, user guide "AI agents (MCP server)", spec Status). Not yet released. Follow-ups from the user's first test (2026-12-02), merged as #62: *Connect AI Agent…* on the Start Page ("AI agents" card) and a sparkle button in the PLC Objects title bar (the command was palette-only); `xae_build` asked with an empty elicitation form and Claude Code declined it without showing the user (cause likely, unproven) — now a one-field "Build now" form, refusals say what the client answered, and new user-scope setting `tcToolkit.mcp.confirmXaeBuild` (default on; env can only turn it on once config.json exists) skips the question. Hand check owed: an agent XAE build from Claude Code with the new form. Design, accepted races and limits live in DEVELOPMENT.md; user-facing behaviour in the guide.
  **Decisions taken by Claude, still to flag to the user:** `xae_build` unlisted off Windows but a call refused; no XAE Shell pre-check/substitution, a stall waits for the timeout; `compile`/`xae_build` name unsaved files, not refuse; clients = Claude Code user/project, Cursor, Windsurf, Claude Desktop (`--root`), Codex (line-based TOML merge); config.json holds only keys set in VS Code (gate from user scope only); entry command `node` ≥ 18 else VS Code's exe + `ELECTRON_RUN_AS_NODE`; no `onStartupFinished` (config.json written only when the extension activates); `create_project` may write into the cwd (not home / fs root). **Residual risk (documented in the guide):** an agent that can edit its client entry (`.mcp.json`) can change the launch command or set `TC_TOOLKIT_MCP_DIR` (another folder: no config.json, no unsaved-edit list, no XAE locks, gate from the env); `~/.tc-toolkit` is the user's to protect; a remote extension host's unsaved edits are invisible to a local server.
  **Hand checks owed (real VS Code / Windows):** OS trash, editor follows a drag, failed .plcproj save leaves the doc dirty, tree redraw, the prompts; VS Code reloads a clean custom-editor document on an external write; the conflict notification and diff; Connect writes each client and the client starts the server; Copilot lists "TC Toolkit" (VS Code ≥ 1.101); config.json rewritten on a setting change; one real `xae_build` run, and a VS Code XAE build refused while an agent's runs. **Found, not fixed (backlog):** `diagnostics` on a property GET accessor's declaration pane reports one line low and treats its VAR block as statements (`VAR / q : T_NOPE; / END_VAR` → `3:2 q is not declared`; compile says 2:6). Rename for agents is the first follow-up (spec non-goal). Launcher live-run checks skip on Node < 18 (CI's Node 16 leg).
- **R3.1 spike findings are DONE** (2026-11-09): `docs/r3.1-strucpp-spike.md` (deleted; git history `c021eaa`). Headline: 27 parse errors as
  converted; 1 converter cause (methods/properties emitted after the POU body — the compiler wants them first) +
  9 compiler gaps; with scratch workarounds 0 errors under twincat3, 6 under iec (REFERENCE TO, REF=). No
  check-only CLI flag (`analyze()` is check-only but unreachable from the CLI bundle; a wrapper or a fork
  `--check --json` flag). Export-mode input is WRONG to check (it rewrites REFERENCE TO→POINTER TO, REF=→:=);
  R3.2 must feed a raw-based unit. **Decided 2026-11-09:** wait for the fork (fork-lane item S2, before R3.2;
  the roadmap now has a parallel STruC++ fork lane: S1 language-server dialect profiles — DONE, fork PR #4
  `a529ea9`, client contract in its PR body; S2 compiler gaps: plan DONE and decided 2026-11-09 —
  `docs/s2-strucpp-fork-plan.md` (deleted; git history `c021eaa`), all 13 steps + 1b (~22.5 d), `iec` = Ed. 3, Annex A precedence). Merged in the fork: step 1
  (`--check --json`, lexer positions; PR #5 `8aea9a7`) and 1b (`iec` renamed `iec-3`, no alias, id reserved; PR #6
  `5fda1bc`). Step 2 (pragmas skipped with a warning, conditional ones refused; PR #7 `47c99fa`) also merged — the toolkit's
  check (R3.2) can now analyse every sample file. Step 3 (`SUPER.` always on, `THIS^` behind `self_caret`; PR #8
  `db0f53c`) merged. Step 4 (member-chain method calls; PR #9 `19f91a7`) merged. Fork follow-ups found
  along the way, not yet scheduled: plain `SUPER()` body call; `SUPER.x :=` as a target; `p^.M()` (C++ for an FB behind
  REF_TO does not build); single-dot `inst.Nope()`/`intVar.M()` pass the checker and fail only in g++; positional
  method calls that omit a VAR_OUTPUT fail in g++; an unknown member in a chain (`x := mid.nothing`) is not flagged.
  Step 5 (interface-typed variables, `IEC_ITF<I>`; diamonds via virtual inheritance on shared edges only; PR #10
  `c5ee894`) merged — not yet: ARRAY OF / STRUCT field of interface type, properties through an interface variable.
  Step 6 (interface PROPERTY behind `property`, explicit GET/SET; PR #11 `5b99425`) merged = **release B**.
  More fork follow-ups: `THIS.a.b` does not parse; an FB that IMPLEMENTS an interface only through a base FB's
  methods/properties passes analysis but fails g++; IMPLEMENTS ignores methods from interface EXTENDS bases;
  an FB property inherited from a base FB fails in g++ when used on the derived instance. Step 7 (chained comparisons, Annex A; PR #12 `5fde942`) merged.
  Step 8 (`postfix_enum_base`; PR #13 `da78fe3`) merged. Also found: `TO_DINT(enumValue)` fails in g++ (pre-existing).
  Step 9 (`named_global_lists`; PR #14 `fafc02e`) merged. List = file stem, override `--global-list <file>=<name>` /
  API `globalListName`; a local may hide a global (`GVL_A.x` still reaches it); the same name in two lists is allowed
  (plain use must be qualified). R3.2's converter must pass each GVL's name. Also found (pre-existing):
  `gfb(a := 2);` on a top-level global FB fails in g++; bundled-library global `speed` collides with a user global;
  `--feature` help text and DIALECTS.md "Checks" list stale; `GVL_A.units[0]()` does not parse; lexer accepts `a__b`.
  Step 10 (`struct_extends`; PR #15 `a962890`) merged: flattened in the AST; derived↔base assignment and arguments
  refused (6.4.4.6); a library STRUCT as base refused for now (manifests carry no initial values). Also found
  (pre-existing, plain STRUCTs): unknown member `s.zz` unflagged in ST; `POINTER TO ST := ADR(s)` refused;
  `REF(s)`/`REF=`/STRUCT `=` fail in g++; unrelated-STRUCT arguments unchecked in ST (fail in g++).
  Step 11 (`union` parse + analysis; PR #16 `337817f`) merged: contextual (no new tokens, `union` stays a name);
  STRING members allowed; initial values refused as "not supported yet" (possible R3.2 false positive); compile()
  refuses UNION until step 12. Found (pre-existing): a STRUCT alias is not assignment-compatible with its STRUCT;
  `STRING[n]` does not parse (B6, use `STRING(n)`). Step 12 (UNION C++ lowering; PR #17 `fd19d10`) merged: raw byte storage
  + memcpy views, STRING reads bounded; UNION left out of the debug table; RETAIN/REF/REFERENCE TO/library-STRUCT in a
  UNION refused at compile only. Found (pre-existing): POINTER/REF to a whole STRUCT does not compile; a library
  function's plain VAR locals are exported as inputs; no LEN for WSTRING; SIZEOF of STRUCT counts wrapper overhead.
  Step 13 (`fb_init`; PR #18 `635c962`) merged — **all 13 S2 steps done**. Rules (user, by card): FB_init once per
  instance after initial values, before the first cycle; globals first, then programs; nested before holder; flags
  FALSE; inheritance = base-first chain (explicit SUPER.FB_init refused at compile). User's TwinCAT finding: an
  interface passed to a nested instance through the holder's FB_init page-faults in TwinCAT (nested inits first);
  the fork binds a member's init arg naming a HOLDER FB_init input to the holder's instantiation value (works), and
  warns when an init arg reads a holder member the holder's FB_init assigns. Ed. 3 cannot express the pattern
  (6.5.1.3: initial values are literals/constant expressions). Found (pre-existing, before S2 too): a method named
  `Get` is a parse error (added to S3a); `x : INT := zz;` passes analysis; a global `LOG` clashes in C++.
  Release C note posted in the coordination doc. Folded item 1 (`REFERENCE TO` inputs bound at the call; PR #19
  `f422ad1`) merged: FB call wrote through an unbound ref (SIGSEGV); fn/method calls did not build. Newly refused
  (feature on): literal/expression/constant/other-type/REF_TO-without-^/subrange args. Alias-typed VARIABLES are not
  IECVar-wrapped → binding/REF= to one refused at compile only ("not supported yet"); wrapping them ~1.5–2.5 d (S3b).
  Remaining folded items measured: (a) FB VAR_IN_OUT by reference ~5 d (changes the bundled softmotion .stlib C++);
  (b) typed TRUNC_<type> ~1 d (passes --check, fails g++, even under iec-3); (c) plain TRUNC→DINT, feature
  `trunc_dint` ~0.5–1 d; (d) `:= 0` on an interface, feature `interface_zero` ~1 d — `itf = 0`/`<> 0` already pass in
  every dialect incl. iec-3 (decision: keep them always on?); (e) PROGRAM method from another POU ~3–4 d, needs an
  instance-model decision. Also found: undeclared function calls pass --check; side-effect call order not
  left-to-right; positional FB inputs counted differently by analysis vs codegen; REF= source unchecked.
  Typed `TRUNC_<type>` merged (PR #20 `5d969b3`); `trunc_dint` merged (PR #21 `904ca42`; the CLI `--feature` help is now
  derived from KNOWN_FEATURES, so it no longer goes stale); `interface_zero` merged (PR #22 `d76fc91`). Found: a STRUCT
  field `f : I_A := 0` is accepted everywhere and fails in g++ (interface STRUCT fields: S3b). PROGRAMs reached by name
  merged (PR #23 `7d65d10`, behind `program_methods`): one shared instance only for programs reached from another POU
  (inline header object; config/debug table/REPL/test harness bind to it); narrowed: `PRG_A();` without the feature
  and a program calling itself (both failed g++ before). Found: `p : PRG; p();` on an unreached program fails g++;
  `PRG_A.x` inside PRG_A refused; VAR_OUTPUT written via VAR_IN_OUT/ADR not flagged; cross-task calls unsynchronised.
  **S2 DONE** — FB VAR_IN_OUT by reference merged (PR #24 `b286bc2`; design in the PR). Decided 2026-11-09: always on
  (user); CONFIGURATION globals by reference in every build with a threaded-build warning (user); new in-out checks
  are warnings by default/vendor profiles and errors under iec-3, while literal/expression/bit-access args are errors
  everywhere (user); manifest marker `inoutByReference` with a legacy fallback; outside read of inst.inout allowed,
  outside write per the strictness rule; stack-rooted bindings unbound after the call. Found while doing it
  (pre-existing): CONCAT on WSTRING fails g++; alias-typed PROGRAM vars without an init value are never initialised;
  REF()/ADR() of a CONFIGURATION global fail g++. Release D note posted (coordination doc). S3a running, one PR per item: signed typed literals +
  typed CASE labels merged (PR #25 `0f7c1d0`); GET/SET as identifiers merged (PR #26 `cf320b7`); STRUCT/UNION alias = same type merged (PR #27 `554c409`); ADR into POINTER TO STRUCT/UNION/FB merged (PR #28
  `8851856`); UNION one-member initial values merged (PR #29 `bc171d0`) — **S3a DONE**. S3b batch 1 running (10 defects that pass the
  check but run wrong or fail g++): omitted function/method inputs take their declared default (PR #30 `4e245bf`;
  also fixed positional method calls omitting a VAR_OUTPUT); undeclared functions reported (PR #31 `c911311`; a
  198-name runtime-function list synced from the headers by a test keeps runtime helpers like TIME_TO_US accepted;
  units with `{external}` are not checked); unknown method calls reported (PR #32 `371ac37`; `inst.sub()`, a STRUCT-held
  FB `s.f()`, `rr.M()` and library `tn.M()` stay accepted — the last two fail g++, logged); unknown members and
  array↔single-value assignments reported (PR #33 `bf457f1`; `w.C3` bit-by-constant stays accepted, fails g++). Found:
  inherited PROPERTY read on a derived FB fails g++; POINTER TO ARRAY OF BYTE over ADR(dword) reads 0. Unknown
  STRUCT-initialiser elements reported (PR #34 `db25cb3`; an unused TYPE-level default stays accepted). Undeclared names in initial values reported
  (PR #35 `17ee57a`); a bare member of several enums is now settled by the target's enum type and emits `E1::B`
  (widening). Found: `E2#B` with an enum named E2 lexes as a numeric literal. Return variable wins over a same-named enum member
  inside its own body (PR #36 `bfe50d5`). Globals named like runtime-only helpers emitted as `NAME_` (PR #37 `6e2a520`;
  204-name set re-derived from the headers by a g++ test; `LOG` with libs stays an analysis refusal). `TO_<type>` of enum values builds (PR #38 `b6dffeb`, runtime-only). Unrelated STRUCT arguments to
  VAR_INPUT/VAR_IN_OUT reported (PR #39 `852d856`; library STRUCTs not checked). **S3b batch 1 DONE** (10 PRs). S3b batch 2 running (accepted code that fails g++ → make it
  build): FB calls on member/global instances + `w.C3` + `fbb : FBB` method calls (PR #40 `4dd4750`); a PROGRAM-typed variable call runs its body
  (PR #41 `a1bbdfd`). Inherited properties + bare (own and inherited) property names merged (PR #42 `0f34ef2`) — the
  bare-name case was a false "Undeclared variable" on correct code. Interfaces implemented through a base FB build
  (PR #43 `186a633`); narrowed: interface methods inherited via EXTENDS are now required (failed g++ before). REF/REF TO of STRUCTs and FBs (PR #44 `6e80c81`); calls through a reference or pointer (PR #45 `f190895`); STRUCT `=`/`<>` memberwise, no feature (PR #46 `20be61c`); string functions on WSTRING (PR #47 `36142fd`); `a.b.fb()` (PR #49 `4e5bb64`, #48 closed: stacked-squash conflict, replayed as a `-r` branch); library FB methods in the manifest (`methods`, old archives fall back; PR #50 `3997211`) — **S3b batch 2 DONE**. INSERT/WINSERT now insert after the first P characters, as IEC says (**user 2026-11-10**; PR #51 `15b4ea5`; run-time behaviour change, C++ byte-identical; OSCAT LIST_INSERT/REAL_TO_STRF now right — list it as a behaviour change in the release E note). Found: `INSERT('ABC','XY',1)` with two literals fails g++; `inst.sub(zz := 3)` unchecked, fails g++; REF() of STRING/WSTRING/enum fails g++. Batch 3 running, one PR per item, merged before the next starts: unknown named args on FB instance calls (plain/member/chain) refused in every mode (PR #52 `092636c`; was `--strict`-only, all failed g++). **Decided 2026-11-10 (user, by card): a named argument binding an FB's VAR/VAR_TEMP local is always an error** (batch 3 item 11; #52 had kept it). Found: FB named like a std function (`Sub`) fails g++; unknown named arg on a method call silently dropped. REF()/REF= of STRING/WSTRING/enum (PR #53 `00d854d`, header-only); the nine string functions with literal args + CONCAT of 3+ any-form args (PR #54 `0e80a0d`, header-only); `TYPE E2 : (A,B) := E2#B` parses and an enum type default must be its own value (PR #55 `c0d7bb7`; `E2#B` was never mis-lexed). **Decided 2026-11-10 (user, by card): byte access through a differently shaped pointer runs wrong (IECVar<T> = {value_, forced_, forced_value_}, so a BYTE is 3 bytes) — refuse the detectable forms now (batch 3 item 5), redesign the layout later (new S9).** Superseded the same day: the refusal hit 14 bundled OSCAT functions (FIND_CHAR, MIRROR, LIST_* …: `POINTER TO ARRAY OF BYTE := ADR(str)`, reading 'abcdef' as 99 102 0 today) and would stop `oscat-basic` building; **user: "fix the root cause" → S9 runs right after batch 3 item 7, ahead of S4–S8; refusal dropped.** Item-5 refusal WIP kept locally only, unpushed, on fork branch `bugfix/refuse-pointer-reinterpret` (8633110). `PRG_A.x` inside PRG_A (PR #56 `a13e5cb`, an AST lowering under program_methods); alias/subrange vars value-initialised (PR #57 `55ad29b`; only C++ diff in corpus: subranges.st, type_aliases.st headers). **Release E = development `55ad29b`; note posted in the coordination doc 2026-11-10.** S9 design done and approved (scratchpad `s9/DESIGN.md`, 448 lines; prototype runtime: unchanged generated C++ compiles, all repros + 7 OSCAT functions right, integration 641/5 fail = forcing stubs only). Design: `IECVar<T>` = one `T value_` (sizeof==T, `__may_alias__` + `-fno-strict-aliasing` as backup — required, -O2 miscompiles REAL↔DWORD/STRUCT-bytes punning otherwise); STRING = `char[N+1]`, length by `memchr` (LEN ~10× slower, CONCAT/assign faster); enums `: INT_t`; forcing → bounded table `iec_force.hpp` (64+8 hosted, 16+1 AVR, macro-overridable; my call), applied by an RAII `ForceScope` in generated `run()` at cycle start and end. **User 2026-11-10: accept PLC-style cycle-boundary forcing** (a program write to a forced var wins until cycle end). Steps S0 (library manifest listed FUNCTION locals as inputs) → S1 force table → S2 codegen → S3a forcing consumers (debug dispatch, REPL, extension gdb force) → S3b layout → S4 STRING → S5 OSCAT real-call e2e; one PR each; ~1550 + 2200 LOC. Release F note must list: forcing semantics, SIZEOF now PLC sizes (STRING(80) = 81, ARRAY[0..3] OF BYTE = 4), embedded $00 truncates a STRING, force-table bound + status 0x88. Runtime CMake tests are not in CI (run by hand per step). Merged: S0 (PR #58 `27df278`: FUNCTION manifests list only inputs/outputs/in-outs; oscat-basic 160 functions lose 448 local entries; C++ identical) and S1 (PR #59 `97fd6ca`: `iec_force.hpp`, unused until S3a) and S2 (PR #60 `2bc66eb`: `force::Scope` in every PROGRAM run(); enums without a base `: INT_t`/DINT via `implicitEnumBaseName()`, fixing a debugger enum-force bug (4-byte int vs 2-byte tag); `debug_array_kind[]`; empty force table costs 4.3 KB hosted / ~393 B AVR until S3b packs). Release F note also: enum SIZEOF now 2. S3a merged (PR #61 `c5573aa`): dispatch/REPL/extension force via the table, status 0x88, force API removed from the wrappers (C++ API change), `strucpp_force_capture`/`strucpp_unforce` exported for gdb; C++ output identical; 12-point behaviour list for release F is in the PR body. **Manual tests owed by the user (fork rule):** force/unforce from the editor debugger against a threaded runtime and an Arduino build, and VS Code "Force Variable" under gdb. Separate item also: `test_iec_composite.cpp` does not compile on development. **S9 DONE 2026-11-10 12:05Z** (S5 = PR #64 `e071f4f`: 14 pointer-based OSCAT functions + CHR_TO_STRING/UPPERCASE/BYTE_TO_STRH through real calls at -O0/-O2). **Release F = development `e071f4f`, note posted in the coordination doc.** User 2026-11-10: keep STRING(n) = n+1 bytes (IEC §6.4.2.2 / Table 10 note k leave storage to the implementer; n+1 = vendor layout, needed by OSCAT). Part A item 1 merged (PR #65 `1578375`): user declarations shadow bundled-library symbols (user global `speed`/`MATH` was an analysis error; user `TYPE SR`/FB SR/`TYPE SPEED` failed g++); refused only when a used library block depends on the shadowed name (e.g. user R_TRIG + library CTU); a variable read seeds only library globals/types; 11 corpus programs that failed g++ now build. Items 2+2b merged (PR #66 `379e355`): FB/INTERFACE/TYPE/FUNCTION named like a runtime function emitted as `NAME_` (rename in compile() just before codegen; ST names kept in diagnostics, debug map, REPL; library builds keep names via `cppNamesAsDeclared`); a user FUNCTION `Max` now wins at its call sites (run-time change: it ran the standard one before); 24 typed truncations added to the runtime name set. Item 3 merged (PR #67 `d0cb38d`): unknown named args on method calls (instance/THIS/SUPER/bare/PRG.pm/interface/REFERENCE TO) are an error (were dropped with a warning); C++ identical. Item 4 merged (PR #68 `8e65a12`, user decision applied): a named FB argument may name only VAR_INPUT/OUTPUT/IN_OUT — VAR, VAR_TEMP, CONSTANT, EXTERNAL, method/property/action are errors in every mode; nothing in tests/examples/libs relied on it; C++ identical. Item 5 merged (PR #69 `e838f79`): library FUNCTION named args bound by name + declared defaults for omitted inputs (run-time change: a named call in another order bound by position before; AIN ran with swapped args); C++ identical. Item 6 merged (PR #70 `56c9429`): a POU ARRAY OF enum uses the enum variable wrapper as element (REF of an element, array ↔ STRUCT-field array assignment, ARRAY[*] in-out all failed g++); C++ identical. **User 2026-11-10 (later the same day): agents go BACK to Opus 5.5 — launch with `model: "opus"`** (the Fable allowance was used for a few hours; running Fable agents are handed over at their next clean point). A Fable agent took over at item 7 with Parts A–D (items 7–14, 3b, 3c, 5b; batch 4 = 15–21; runtime tests = 22; batch 5 = 23–30); gate scripts in scratchpad `b5/`. Item 7 merged (PR #71 `8f3a546`): STRING length kept behind REF_TO/POINTER TO/REFERENCE TO and type aliases (`TYPE TS10 : STRING(10)` was 254 chars — run-time change); cross-length REF_TO assignment refused both ways (narrows `p10 := REF(defaultString)`, which built only because the length was dropped; my call: unsafe otherwise). Item 8 merged (PR #72 `b8aa14e`): NOT fixed by S9 — INSERT/REPLACE returned IN1's declared length (wrong results when IN1 is the shorter), CONCAT of 3+ folded pairwise, nested mixes failed g++; now generic templates sized for the longest argument; a literal = default STRING (so `INSERT(s5,'XYZ',2)` → `ABXYZ`, was `ABXYC`); run-time changes for the release note. 8b merged (PR #73 `3cabb5e`, my call, ran wrong): CONCAT/INSERT/REPLACE return a full-length result (254, or the longest argument if longer), cut only on assignment (`CONCAT(a5,b5)` into STRING(10) gave 5 chars, now 10; overflow loses the tail, `ABXYZ` not `ABXYC`); LEFT/RIGHT/MID/DELETE unchanged; cost +5–9 ns on short CONCAT only. Release G note must list #66, #69, #71, #72, #73 run-time changes. Item 9 merged (PR #74 `eb2037e`): enum values typed as their enum → `i := E2#B`, enum arithmetic, enum FOR bounds, wrong-enum assignment, enum vs INT comparison, MAX/MIN/LIMIT of enums are analysis errors (all failed g++); nothing in corpus/libs newly refused. **Order changed (my call, offered to the user): Part B (batch 4, items 15–21) runs next because it gates R3.2 and Part A keeps growing; then Part A from item 10, then C, D.** **R3.2 code complete (2026-11-10 ~22:30Z), awaiting the user's Windows checks:** commits `6939f2e`…`877e053` on the branch — start-page + browser tests (run.js 44, run_pragmas 38, run_start_page 71, all green), README/DEVELOPMENT, vsce ls (no product name shipped; a test scans package.json, README and shipped src/media for it), optional dev-host compile phase (skips without `TWINCAT_COMPILER_BUNDLE`), real-compiler gate over BOTH samples 18/18 (0 errors each). Suite 96/96 FULL. **Second sample `sample/TcToolkitSample2/`** (user request): 3.1.4024 layout, 7 synthetic objects (MAIN, a second `FB_Cylinder` at a different path, GVL_Main, ST_TankData, E_ValveState, I_Valve, FB_Valve with method/property/action), generated by `scripts/Create sample PLC project/build-sample-project2.js` (`--check` used by required gate `two-samples`). It found a real false positive, fixed in `29a3192`: `xmlIndexer.parseInheritance` read IMPLEMENTS on a CRLF multi-line head into the VAR block. Ratchets now run per PLC project (a flat index over two samples reported collisions the product never shows); library-fixture harnesses read only the first sample (`SAMPLE_PROJECT_DIR`). Known drift: committed `FB_Station.TcPOU` root ST differs from the generator by a trailing CRLF (`baa676c`). **ST_Files in the Objects tree: DONE `b9159c7`** (user report: generated files were invisible): each project's `ST_Files` listed as read-only output (`generatedDirectory`/`generatedStFile`, no menus/drag/copy), one refresh at the end of a run (`onStFilesWritten`) + a 500 ms debounced refresh for hand-made changes (`isGeneratedOutputEvent`); still never indexed; real-host timing unverified. README diagram: the real-looking names `EOL`/`HPR40_EOL` replaced by the sample's (`5808210`); they remain in history from the user's own `7d2e524` (rewrite only if the user asks). **User 2026-11-10: `TcToolkitSample2.sln` builds cleanly in XAE.** Still to check on Windows: dev-host with and without a compiler; Compile Project in real VS Code (Problems link, fresh-open jump, markers, start-page tile). Earlier: **R3.2 at handover (2026-11-10 ~21:40Z):** code path complete and pushed — `55cdd8a` check unit (`src/checkUnit.js`), `48a5c55`+`0370391` runner/mapping (`src/compileCheck.js`), `2959645` `twincat.compileProject` (Problems + pane markers owner `twincat-compile` + status bar + start-page tile enabled by `tcToolkit.compiler.path`); 95/95 FULL. Sample: 0 errors, 3 filtered pragma warnings, ~0.9 s at compiler `5f11c51`. Decision (agent's, accepted): no `--strict` (refuses TwinCAT-legal narrowing and WORD arithmetic). Remaining (an Opus agent now): start-page + browser tests, real-compiler gate re-run, README/DEVELOPMENT, vsce ls, optional dev-host phase, then the second sample project `sample/TcToolkitSample2/` (user request; 4024 template, synthetic, zero diagnostics) and the compile gate over both projects. Full handover: scratchpad `r32/HANDOVER.md`. Compiler gaps for the fork: conditional pragmas are an error; vendor library symbols undeclared (no library input yet); identifiers upper-cased in messages; no end positions. **Generate ST regression (user, Windows, real multi-project workspace, after `7560b5f`):** every file failed with `Canceled (FileSystemError)` from a `vscode.workspace.fs` call in `generateAllStFiles`; not reproducible on Linux, cause NOT proven. Fix `99ed2fe` removes both suspects: `isWatchEventRelevant()` (`src/twincatWorkspace.js`) ignores paths under any `ST_Files` (the `**/*` watcher ran a full Objects-tree refresh per created file and folder), and the project-aware export reads/writes with `fs.promises`; failures now show the first error in the notification; the dev-host phase asserts success count == objects, 0 failures. Suite 94/94. **Awaiting the user's re-test on that workspace.** **User requests 2026-11-10 ~21:10Z:** (1) roadmap timeline: R2's bar fixed — a finished item is no longer hatched ("needs your Windows machine"), and the Today marker now sits at the current time instead of mid-day, so a done bar cannot reach past it; R2's card shows Nov 9 – 10. (2) Generate ST must write each PLC project's files to `<project dir>/ST_Files/…`, not `<workspace>/ST_Files/<project>/…` — DONE as `7560b5f` (pushed; 91/91 FULL, lint/typecheck clean; output = `<project.dir>/ST_Files/<rel>.st`, `isUnderStFiles()` guards both generators, the Objects tree hides a project's own `ST_Files`; dev-host generate-st phase updated but only runnable on the user's Windows machine — awaiting their try), since it is the only code writer in the checkout; applies to one project or many (my call: one consistent rule); the no-`.plcproj` mirror stays at the workspace root. **R3.2 STARTED 2026-11-10 ~21:00Z** on `claude/focused-ptolemy-m6acaz` (level with dev at `e5310ae` via a normal merge — force-push is denied here, so the branch keeps the old history and `git diff origin/dev` was 0 lines at the start). A Fable implementer builds it; I keep ROADMAP.md / HANDOFF.md / docs/roadmap.html and commit them by explicit path only. R3.2 decisions (mine, from standing rules): UI name "Compile project" (`twincat.compileProject`; no compiler name in UI/README); check only (`--check --json`); compiler run as a separate Node ≥ 22 process from `tcToolkit.compiler.path` / `tcToolkit.compiler.nodePath` (bundling = R3.3; the start-page tile is enabled only when a compiler is configured); the vendored profile gains release G's features; `--strict` only if the sample stays at zero. **R2 fully verified:** the user confirmed the XAE Shell settings were filled with the right paths on Windows. **R2 MERGED 2026-11-10 (PR #31 `e5310ae`, squash into dev)** after the user's last dev-host run passed on `814e2b1` (default recents shown = 2, user request). Open after merge: the user has not yet confirmed that the XAE Shell settings get filled on Windows / that Update Library Definitions still works with them (non-blocking: an empty setting falls back to the old lookup). **Next: R3.2 on a fresh branch from dev (same branch name).** Earlier status → **R2 status 2026-11-10 22:00Z:** user confirmed both created projects BUILD in XAE with no errors, the dev-host run passes after `f035b10`, themes approved. User-requested additions pushed as `068a517` (suite now 91, run_start_page 65/65): `tcToolkit.startPage.recentProjectsShown` (default 5) + Show all/fewer tile; `tcToolkit.xaeShell.path4024`/`path4026` (machine scope, auto-filled on Windows when empty, never overwritten), `twincat.detectXaeShell`, start-page rows with a missing-file warning; `src/xaeShellDetect.js` (registry ProgID → CLSID → LocalServer32 via `reg.exe`, then default Program Files paths; anchors on `REG_SZ` because reg.exe is localized) and `src/commands/xaeShellCommands.js`; `src/xaeShell.js` (Update Library Definitions) prefers a configured existing path. **Detection has never run on real Windows — awaiting the user's check, then merge PR #31.** Two discovery paths now exist (`xaeShell.js` sync, `xaeShellDetect.js` async) — consolidate in the create-through-XAE phase. `vsce ls` in this checkout lists a locally installed `node_modules/playwright`; package only from a clean `npm ci` (R11). **Order (user, 2026-11-10): R3.2 right after R2; R11 after R3.2.** **R2 Windows checks (user, 2026-11-10):** both created projects (4024, 4026) open in XAE without problems (build result not yet stated). `node test/devhost/run.js` had 2 failures: (1) "the flush clears the persisted pending-edit entry" — a test race (the host deletes the entry right after `document.save()` resolves; the test read it in the gap) → the test now polls up to 5 s; (2) "Objects tree reveals exact method_Cyclic" — the first reveal raced a fixed 900 ms sleep → the test now waits per reveal and prints why one failed. Product change made with it: `revealUri` reveals only while the Objects view is visible and catches up on `onDidChangeVisibility` (TreeView.reveal SHOWS a hidden view; with the view in its own Activity Bar container every file activation would have pulled the sidebar away from the Explorer). Awaiting the user's re-run + visual check. **Finding on batch 4 (2026-11-10):** the fork's "Missing ';' after END_IF" is a `--strict` check, not an iec-3 one — without `--strict` the form already compiles in every profile. Item 15 therefore = feature `end_semicolon_optional` that relaxes that strict check (off by default and under iec-3; vendor profiles turn it on); batch 4 items are probed in four modes (no flags, iec-3, --strict, --strict + vendor-features profile). **For R3.2:** decide whether the toolkit's check passes `--strict`; if it does, `resources/dialects/twincat3.json` must list `end_semicolon_optional` (and any other strict-relaxing ids batch 4 adds). Item 15 merged (PR #75 `7f86b19`): feature `end_semicolon_optional` suppresses only the --strict END_ terminator error; nothing changes without --strict; C++ identical. Item 16 merged (PR #76 `534edb1`): under --strict a `;` counts as a FOR body (no feature; a FOR with no statement stays a strict error); also strict-only on development. Items 17+18 merged (PR #77 `611a467`): untyped `0` into/compared with any POINTER TO = NULL (even `POINTER TO INT := 0` failed g++; pointer-to-STRUCT comparisons compared members); item 18 (`POINTER TO STRING := ADR(str)`) did not reproduce — pinned by a test (tell the other session: row 25's case already works at this commit). Item 19 merged (PR #78 `434294e`): an ACTION may be written before the body of an FB or PROGRAM (was a parse error in every mode); C++ identical. Item 20 merged (PR #79 `a726a0a`): a `VAR…END_VAR` part in a property GET/SET (was a parse error in every mode), by lowering such an accessor to a private method `__GET_<FB>_<Prop>`; C++ identical for accessors without locals. Added 20b (GET calling a method of its FB fails g++), 20c (PRIVATE method in an expression from outside not refused), 20d (library FB properties unreachable). Item 21 merged (PR #80 `a6efad3`): `GVL.x` resolves in initial values and FB init argument lists (it resolved only in bodies; plain initialisers were broken too). Added 21c (a global initialised from a later-declared global fails g++: emission order). 21b merged (PR #81 `8fe3343`): `p : POINTER TO T := ADR(x)` as an initial value (PROGRAM constructor skipped pointer initial values → NULL); later-declared targets refused only for FUNCTION/METHOD locals and globals until 21c. **S3b batch 4 DONE (#75–#81). Release G = development `8fe3343`, note posted in the coordination doc 2026-11-10** (tells the other session to add `end_semicolon_optional` to its vendor profiles and to re-probe row 25). 21c merged (PR #82 `d6a4ef6`, after release G): file-level globals emitted in dependency order (cycles = analysis error), #81's later-global refusal lifted, a POINTER TO STRUCT field default other than NULL/0 refused (failed g++). Agent order now: Part A from item 10 (related small items may share a PR), Part C, Part D. Items 10+12 merged (PR #83 `8486ccd`): enum initial values checked in every declaring scope, incl. array literals and STRUCT initialisers (all failed g++); `TYPE E : (A,B) := E.B` parses. Item 11 merged (PR #84 `5f11c51`): one resolver for every ARRAY bound — enum bounds and global-constant bounds failed g++ inline, and a NAMED array type with any non-literal bound was silently `[0..0]` (run-time change, for the release H note); a non-constant bound is now an error. Added 11b (UPPER/LOWER_BOUND on fixed multi-dim arrays), 11c (STRING(N) with a global constant). Item 13 merged (PR #85 `8813a9c`): `PRG_A.x` past a method local (the local is renamed `X__LOCAL` internally), `PRG_A.zz` → "PROGRAM PRG_A has no variable 'ZZ'". Item 14 merged (PR #86 `55c32ce`): an enum alias IS its enum — also fixes a #74 regression in release G (`a := E2#B` on an alias variable refused); correction posted in the coordination doc (take `55c32ce`+). Item 3b: unknown named args on FUNCTION/library-function calls and `PRG_A.nope()`/`PRG_A.f()` inside PRG_A refused (PR #88 `e884d87`). Fork build scripts fixed for Windows (`import()` of `D:\` paths → `pathToFileURL`; PR #87 `9c8f94e`). Next: 3d — standard functions bind named args in source order (`MID(IN:=,P:=,L:=)` runs wrong); bind by IEC names from `libs/iec-std-functions.stlib`. Fork batch moved to an Opus agent; handover in scratchpad `S3B-HANDOVER.md`. Added 21d (CONFIGURATION globals ordering), 21e (type default naming a moved global; REF_TO field defaults). Added 21b (`p : POINTER TO T := ADR(x)` as an initial value, refused by design today) and 17b (dereferenced STRUCT comparisons). Added 9b (enum as index/param/CASE label), 9c (SEL of enums refused though valid), 9d (property own name vs enum member in codegen), 9e (`E#M` with a local named like the type). Added 7b (array element STRING length), 7c (REF= unchecked), 7d (REF_TO alias vs base length), 7e (LEN on a named STRING type: compile() vs CLI). Added 5b (library REFERENCE TO inputs; manifest lacks the kind). Added 3b (user and library FUNCTION unknown named arg) and 3c (interface method signature mismatch → abstract class, fails g++). Next running: S3b batch 3 leftovers (Part A, 14 items), batch 4 (Part B, items 15–21: the coordination doc's rows 14–16, 18–20, 25), then Part C (runtime tests into npm test, the 4 CMake failures, test_iec_composite.cpp) — one PR each, merged before the next. Post-S9 list: 4 CMake failures, CMake tests into npm test/CI, `test_iec_composite.cpp`, library named-arg ordering, threaded forced-global race, optional cleanups (UNION proxies, FOR bound re-evaluation, BOOL as bool, default STRING 254 vs 80). S3b merged (PR #62 `f15e128`): wrappers = their value (static_asserts), `STRUCPP_MAY_ALIAS` on IECVar/enum/generated STRUCTs + IEC_Ptr scalar deref, `-fno-strict-aliasing` only in builds we drive (not in tests, so tests prove the attribute); C++ diff = 2,450 `struct STRUCPP_MAY_ALIAS X`; arm-none-eabi 13.2 full build OK, avr-g++ 7.3 probe only (no libstdc++). Release F note: RAM per scalar ÷3, SIZEOF PLC sizes, external hosts should add -fno-strict-aliasing. S4 merged (PR #63 `c12696d`): IECString = `char[N+1]`, memchr length, bounded compares, one-member Var wrappers, zero tail on construction, gdb pretty-printer fixed (it had stopped printing strings); runtime-only, C++ identical; MIRROR/LIST_*/FIND_NUM/FLOAT_TO_REAL right through real calls. Release F note: SIZEOF(STRING(80)) 81, embedded $00 ends a string, LEN ~10 ns. Post-S9 list also: a library FUNCTION called with named args is not reordered (`LIST_GET(SEP := 44, …)` fails g++). After S9, separately: 4 pre-existing CMake failures (TimeTest.UnitConversion, DateTest/DtTest.Construction, StringTest.Substring), wire `src/runtime/tests` into npm test/CI, `test_iec_composite.cpp` missing from CMakeLists. Batch 3 left: items 8–19 minus done (see list), plus found in #57: user `TYPE SR` vs library FB `SR`; `TYPE T : STRING(10)` loses length; enum alias emitted as `IECVar<E>`. Found by S9 design: the bundled OSCAT `.stlib` manifest lists FUNCTION VAR locals as required inputs (`library-compiler.ts:690`), so CHR_TO_STRING, MIRROR etc. cannot be called from user code — fix right after S9 (S9's OSCAT e2e needs them callable). OSCAT also WRITES through these pointers (MIRROR, LIST_*), and IECString's separate `length_` must follow the terminator — S9 input.  (my calls by the rules): S3b batch 4 = vendor forms the toolkit sample uses, before R3.2 (`end_semicolon_optional`, empty FOR body, `0` → any POINTER TO as NULL, POINTER TO STRING := ADR(str), in-FB ACTIONs before the body, VAR part in property accessors, GVL.x in FB init args); S4 = LTIME first, STRING[n]/WSTRING[n] in every profile; new S10 = `platform_types` + `bit_type` under twincat3; HRESULT/OTCID stay vendor-library types. Release E is cut after batch 3 item 7 (note owed in the doc); release F = S9 alone. S9 plan: IECVar<T> becomes the raw value, forcing moves to a table applied at cycle start/end; design check of forcing users (debugger, tests, timing) first. Queued at the end of batch 3 (my calls, by the rules): enum value used as INT refused like the variable form (15); VAR initialisers validated against the enum (16); `ARRAY[E2#A..E2#B]` by the standard (17); `:= E2.B` type default parses (18); REF() of ARRAY OF enum element (12); `REF_TO STRING(10)` length (13); cross-length STRING mixes (14). Remote `bugfix/*` branches are not auto-deleted after merge (left; deleting them is outward-facing). Batch 3 list (those three, E2#B lexing, POINTER TO ARRAY OF BYTE over ADR(dword), alias-of-derived STRUCT, SINT#200, uninitialised alias PROGRAM vars, alias vars not IECVar-wrapped, library global `speed`, DIALECTS Checks list). Release E note not yet posted. Was next: ADR into POINTER TO
  STRUCT, UNION one-member initial values. Found: LT#/LTIME# literals absent (S4); `SINT#200` unchecked; an enum member named like a FUNCTION/METHOD hijacks
  its return assignment in C++ (passes analysis, fails g++); alias-of-base := alias-of-derived STRUCT is accepted
  (the EXTENDS check is skipped when both sides are alias names); `REF(s)` into REF_TO STRUCT passes analysis, fails
  g++ (runtime wraps targets in IECVar); an FB call through a pointer `pf^(v := 4)` is a parse error. Found: the lexer refuses `INT#-123`/`LREAL#-0.9` (Ed. 3 Table 5 allows
  it) — added to S3a.
  **Decided 2026-11-09 (user, by card):** `itf = 0`/`<> 0` stay always on; only `itf := 0` needs `interface_zero`.
  PROGRAM methods: one instance per PROGRAM — a PROGRAM is written once and called, never declared/instantiated like
  an FB, so `PRG_A.M()` reaches that single instance from anywhere. Order: typed TRUNC, `trunc_dint`,
  `interface_zero` first (~3 d), then PROGRAM methods, then FB VAR_IN_OUT by reference last. The vendored profile now extends `iec-3`.
  The IEC Ed. 3 copy the user supplied is licensed to another party: cite clause numbers only, never its text. **R4 DONE 2026-11-09** — `src/objectsTreeModel.js` (VS Code-free node graph; ids and contextValue set
  in one place, `getParent` = `node.parent`), thin `treeDataProvider.js`, `groupRootsByProject` moved out of
  `projectMap.js`; `test_objects_tree_ids.js` pins 396 ids / 301 reveal chains (a required gate); suite 84/84 FULL.
  Intended fix: grouped-mode reveal chains now show the tree's own project label (86 mismatches gone). **MERGED** — PR #30 squash `d97cec3`
  into `dev` 2026-11-09 after the dev-host gate passed on Windows; the session branch was restarted from `dev`. and R3.2 full scope (7 d). Next roadmap item: R4.
- **R2 phase 1 BUILT 2026-11-09** on `claude/focused-ptolemy-m6acaz` (pushed; no PR yet — squash-merge rule above
  applies). What exists: Activity Bar container `twincat` (`media/twincat-activitybar.svg`) holding `twincatStart` →
  `twincatExplorer` → `twincatLibraries` (ids unchanged, moved out of `explorer`); start page
  (`src/startPage.js`, `src/startPageHtml.js`, `media/startPage.{js,css}`, shared name rule `media/projectName.js`);
  commands `twincat.openStartPage/createProject/openProject/generateSt/openSettings/openGettingStarted/openRoadmap/
  openReleaseNotes/reportIssue` (`src/commands/startCommands.js`; `generateSt` is NEW — Generate ST was webview-only);
  recents in globalState `twincat.recentSolutions` (`src/recentProjects.js`). Create = `src/projectTemplate.js`
  over `resources/templates/tc3.1.40{24,26}/`, GENERATED by `scripts/build-project-templates.js` (`--check` runs in
  `test_project_template.js`); GUID inventory + derivation calls (approved by the planner 2026-11-09) in DEVELOPMENT.md
  "Project templates". Defect found+fixed: `solutionMap.js` skipped `.tspproj` (a 4024 solution never grouped).
  New harnesses: `test_project_template`, `test_template_diagnostics` (created projects: 0 diagnostics),
  `test_start_contributions`, `test_start_commands`, `test_recent_projects`, `test/browser/run_start_page.js`, and a
  start-page phase in `test/devhost/` (NOT run — Windows only).
  **Remaining:** (1) user, Windows: create one project per version through the command, prove it opens and builds in
  XAE 3.1.4024 / 3.1.4026 — the `.xtv` `TmcHash` is kept stale on purpose (XAE recomputes it) and is the first thing
  to suspect if 4026 complains; (2) `node test/devhost/run.js`; (3) eyeball sidebar, welcome buttons and the start
  page in light + dark themes; (4) phase 2 (XAE automation, decision 1) — not started, TODO in ROADMAP.md R2.
- **Licence AGPL-3.0-or-later** since v0.11.0 (user's call 2026-11-09; ≤ 0.10.1 stay MIT): `LICENSE` is the verbatim
  gnu.org text (sha256 `0d96a4ff…abcb0`), shipped in the VSIX. Monaco keeps its MIT notice. Optional, not done: SPDX headers.
- **R11 Marketplace publishing: our part PREPARED (2026-11-17, `claude/focused-ptolemy-m6acaz`), version 0.11.1.**
  Gallery fields in `package.json`; `release.yml` → new `publish.yml` (per-marketplace jobs, pinned vsce 4.1.1 /
  ovsx 1.4.0, `--skip-duplicate`, secret unset → notice; retry: "Re-run failed jobs" or *Publish* by tag —
  DEVELOPMENT.md "Publish to the VS Code Marketplace and Open VSX"). **User's steps:** (1) repo secrets `VSCE_PAT`
  (Azure DevOps PAT, *Marketplace → Manage*, all organisations) and `OVSX_PAT` (open-vsx.org token); (2) once:
  `npx ovsx create-namespace a-abushaqra -p <token>` and request its ownership on open-vsx.org; (3) merge to `main`,
  run *Release* there (not as draft/pre-release, which skip publishing).
- **Compiler name in the UI (user ruling 2026-11-09):** the extension's UI and user-facing README name no compiler
  ("Build project", not "Check with STruC++"); `test_start_contributions.js` pins that the start page never says
  STruC++. Developer docs, ROADMAP.md and the published roadmap page may keep the name.
- **R3 inputs:** STruC++ fork `AbuShaqra/STruCpp`, default branch `development` (@ `2c223c9`, v0.7.0, GPL-3.0-only,
  Node ≥ 22; dialect flags `--dialect-file`/`--dialect-path`, `src/dialect.ts`, `docs/DIALECTS.md`;
  `npm run build:bundle` → `dist/strucpp-bundle.cjs`). The TwinCAT profile is vendored at
  `resources/dialects/twincat3.json` — that file is the only external input. **Do not name, link or describe where
  it came from** in any file, commit or comment (user rule 2026-11-09: the source is a private repository the user
  has disconnected). The STruCpp repo has its own CLAUDE.md process rules — read them before changing it.
- **Cloud-session traps (2026-11-09):** the git proxy accepts pushes ONLY to the session branch (deleting other
  branches failed every time); `git reset --hard` was refused by the auto-mode classifier — use revert + merge.

## Open / deferred (each with the reason it waits)
- Deepening roadmap: everything but P7 (now roadmap R4) is shipped or ruled (P9 no-go; rulings in the findings file).
- **Manual residue on the user's machine:** Libraries-view scoping (TreeView description rendering, webview tab
  switches, startup seeding, `.plcproj`-watcher path end-to-end); library member expansion has never been visually
  confirmed; squiggle rendering is eyeballed only; peek dismissal over the real bridge round-trip.
- **Showcase screenshots** (`scratch/showcase/{run.js,runner.js,shot.ps1}`) exist only on the user's machine
  (`scratch/` is git-ignored) — move to `scripts/showcase/` (+ `.vscodeignore`) if they are worth keeping.
- **Deferred by decision** (indexing cuts, L1 reverse index, rename v1 limits, ESLint 10, small language gaps): the
  ROADMAP.md backlog lists them; each one's reason and numbers are in `docs/handoff-findings.md` "Deferred work".
- **Browser harnesses:** all four passed on 2026-12-01 (cloud container, preinstalled Playwright), the "no errors"
  catch-all included; it used to trip on a worker-level 404 elsewhere — environmental, not chased down.

## Do-not-break list (details in the findings file / DEVELOPMENT.md)
- `sample/` is ground truth: every diagnostic on it is a bug; never raise a baseline. Verify library-related
  changes with `_Libraries/Beckhoff Automation GmbH` present AND moved aside (move it, never delete).
- Never teach `custom/reindex` to skip; never add `_libraries` to `SKIP_DIRS`; register library symbols on demand
  only; cached signature records stay private copies (DEVELOPMENT.md "Indexing cost").
- Library types are anonymous UNKNOWN on purpose; member-checking them stays OFF (four guards in `types.js`).
- Normalized (lowercased) path keys are identity, never file paths or uris
  (`.claude/memory/normalized-keys-are-not-file-paths.md`); scope every name-keyed structure per `.plcproj`.
- `.gitattributes eol=crlf` is load-bearing — never delete it. Use `dir/*`, not `dir/`, before gitignore negations.
- TwinCAT's XML loader is order-sensitive: root `<Folder>` tags and new members must land before `<LineIds>`.
- `templates/` ships in the VSIX and must stay generic; `scripts/Build PLC project/` is the fuller, unshipped
  copy. The user syncs the two BY HAND — never promote one into the other automatically.
- Internal ids (`twincat.*`, `twincat.xmlViewer`) are deliberately not renamed.
- Conditional pragmas (R12): the LSP never evaluates a define for diagnostics or the index, and never re-exposes a
  branch of an unbalanced segment; a unit with no directive must keep the old whole-unit block matcher
  (`test_conditional_pragmas.js` pins it byte-identical over the sample).

## Working agreement
Implementation is delegated to the **`implementer`** agent; the main conversation owns architecture/planning/review/
commits. **Verify every agent claim** (several haven't survived checking); agents run in parallel only with strictly
disjoint file ownership, and never run `git stash`/`checkout`/`reset` while another agent has uncommitted work
in the tree (2026-11-09: one stashed to count old-code failures; harmless only because the other's work was
already committed); `package.json`/`HANDOFF.md` stay centrally owned. **Verify your own claims too** — three
times an unmeasured but plausible assumption was wrong. Measure, then report.
**Hard-won lessons live in `.claude/memory/`** (committed, so they cross machines), injected each session by the
`SessionStart` hook in `.claude/settings.json`. Write new ones THERE, not in the per-machine bank — rules in
CLAUDE.md. Note `autoMemoryDirectory` cannot do this job: it is **ignored from a checked-in settings.json** by
design, which is why this is a hook.
