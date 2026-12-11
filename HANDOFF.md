# HANDOFF

Where the work *stands*. Read before starting; keep current (handoff rule in [CLAUDE.md](CLAUDE.md)). Target under
500 lines (user ruling 2026-11-09) — prune finished items rather than appending, but never drop a real finding to hit it. **Shipped features
live in git history (PRs/commits); the findings that would cost to re-derive live in
[docs/handoff-findings.md](docs/handoff-findings.md)** — read the section covering what you are about to touch.

## Status
- **Repository renamed `TC_PLC_Toolkit` → `AbuShaqra/tc-toolkit` (user, 2026-12-08; PR #125).** Every link in the repo now names
  `tc-toolkit` (GitHub redirects the old one); `docs/handoff-findings.md` history and the `C:\work\TC_PLC_Toolkit` paths in
  `test/fixtures/xae/` are left as recorded. A local clone's folder may still be called `TC_PLC_Toolkit`.
- **R24 library tools: Done 2026-12-11 (PR #138, merged `03a3b1b`).** Stub pack release v0.4.0 ships 93
  `<Lib>.docs.json` files beside the packs (index `docs: {file, sha256}`; index categories are `{id, label, phase}`).
  `src/core/stubLibrary.js` + `src/mcp/libraryTools.js` add `list_libraries`, `find_library_symbol`, `get_library`,
  `get_library_symbol` and `suggest_libraries` — read-only; docs fetched first, `.stlib` fallback for old packs,
  `off`/folder settings. An independent reviewer found one blocker (object-shaped categories) and several defects;
  all fixed and rechecked before merge (PR "Review"). Gates on the final tree: lint 0, typecheck 0,
  `REQUIRE_FULL_SUITE=1 npm test` **165/165 FULL**; real v0.4.0 check: 93 docs cached, 0 `.stlib`. **The roadmap
  artifact page was not republished:** this session's credential is a gateway, not a claude.ai login, so every
  Artifact call is refused; republish `docs/roadmap.html` to
  <https://claude.ai/artifact/8RG7TZtBV2cuupsrwWtknv> next session.
- **R25 library references: phase 1 done 2026-12-11 (PR #140, merged `2b8df7d`); phase 2 open.** Adds
  installed-library discovery in both confirmed XAE stores (4026 ProgramData, 4024
  `C:\TwinCAT\3.1\Components\Plc\Managed Libraries`; auto-detected, both walked) plus
  `repositoryFolders`, "Add Library Reference…" (unpinned/pinned, byte-preserving `.plcproj`), MCP
  `add_library_reference`, and installed marking in `suggest_libraries`. Metadata
  (DefaultNamespace/Company/Version/Placeholder) comes from the archive string table; the
  [spec](docs/superpowers/specs/2026-12-08-r25-library-references-design.md) was reconstructed. Gates
  167/167 FULL; independent review + recheck. **Phase 2 (`tcpkg`, 4026) is in progress on `r25-tcpkg-install`:**
  the CLI is confirmed on the user's laptop (TcPkg 2.6.37 — `install <packages>...` with
  `packageName=version`, `-y`/`--bypass`/`--bypass-confirmation`/`--no-prompt` to suppress its own
  confirmation, `list [<package>]` and `list -i` printing `Name Version` lines; default install args
  `["-y"]`, the VS Code modal is the confirmation). Gates on the branch (2026-12-11, Windows 11,
  Node 26.14.0, g++ 16.2.0): lint 0, typecheck 0, `REQUIRE_FULL_SUITE=1 npm test` **168/168 FULL**;
  with the two untracked sample sidecars present in this checkout it is 166/168
  (`test_objects_tree_ids`, `test_test_run_panel`) and both pass with those files moved aside.
  Independent review + recheck done; **PR #143 open (not merged)**. Remaining: the Windows hand check (confirmation,
  elevation/UAC, marker + store re-read, the real `--as-json` output). The stub-pack
  `<Lib>.docs.json` `package` mappings are being added in the public packs repo by a parallel session
  (pack 0.4.0 ships docs but has no `package`; the toolkit's `parseDocs` already accepts the optional
  field, so no toolkit change is needed when the packs publish).
- **R23 library stub packs in test runs (2026-12-08, PR #124):** `runProjectTests` takes `libraryStubs` and
  passes one `-L` folder per referenced pack; Test Explorer and MCP `run_tests` use
  `tcToolkit.tests.libraryStubs` (`download`/`off`) and `libraryStubsFolder`. Index
  `https://github.com/AbuShaqra/tc-toolkit-stubs/releases/latest/download/index.json` (format 1); the PLC
  Libraries view fills missing types from a pack (`stubCatalog.js`, "stub"); a non-`twincat3` index is refused.
  `test_stub_packs.js` (fake fetch; g++ end to end). **Build is deliberately not wired** (a stub may omit a pin →
  false positive); **the index SHA-256 guards transport only** (signing is next if packs leave the user's own
  release). Compiler gaps found while building packs (still to schedule): a METHOD call on a VAR_IN_OUT FB,
  MOCK of a library FB, a STRUCT with BIT members, a macro-named enum value, `TO_DINT(enum)`.
- **R22 website (GitHub Pages) merged into `dev` (2026-12-07, PR #107, `9207c37`):** `site/` (landing page + `assets/` CSS, IDE demo video, `ide.png`),
  `scripts/landing-page/build-site.js` (docs pages from `docs/user-guide.md`, README Install, CHANGELOG into `_site/`;
  fails when a new `##` guide section is in no `GROUPS` entry), `scripts/landing-page/record-demo.js` (re-records the
  demo in code-server), `.github/workflows/pages.yml` (deploys on pushes to `main`). DEVELOPMENT.md "The website".
  Pages source is GitHub Actions (user set it 2026-12-07). **`dev` merged into `main` without a release** (user, 2026-12-07,
  so the site goes live now): `main` now holds unreleased work at version 0.13.0; the next release is still a `dev → main`
  PR plus the *Release* run, and its notes cover everything since v0.13.0. **Custom domain `tctoolkit.dev`** (user bought it
  at Cloudflare, 2026-12-07): site tags and README point there (`package.json` `homepage` stays on GitHub: `test_start_contributions.js` pins it); the user set up the Cloudflare DNS
  and *Settings → Pages → Custom domain*, and the site is live there (2026-12-07; DEVELOPMENT.md "The website"). Contact address
  `hello@tctoolkit.dev` (user, 2026-12-07; a forward, never write the personal address): site footer and closing section,
  docs footer, README "Contact", new `SECURITY.md`. The guide has screenshots (`docs/images/`, captured by
  `scripts/landing-page/capture-docs.js`; user ask 2026-12-07). The ST diff and the g++ / XAE Shell Settings shots come from desktop VS Code
  (`capture-desktop.js`; in code-server the diff opened the custom editor empty). Desktop VS Code 1.149 on Linux: Compare
  with Git (ST) and a click on the object in Source Control *Changes* both open the side-by-side ST diff (R21's
  replacement works there; Windows still unchecked). Not captured: the Start Page (its paths show the capture's temp folder), PLC Libraries (the sample indexes no types). The docs link
  the guide's anchors: renaming a guide `##` heading renames its page URL.
  Library stubs on the site (user ask 2026-12-08, branch `claude/project-thread-xpo7od`): landing section `#stubs`
  (between Tests & diffs and AI agents) and a "PLC library tools" box in `#ai`; the guide's *Library stubs* is now a
  `###` under Unit tests (anchor `#library-stubs`) and *Library tools* a `###` under AI agents. **The R24 MCP library
  tools are described as shipped** (user, 2026-12-08: no "coming soon"; he will not share the site until they are
  ready), and asked for it to go to `dev` and on to `main` now, so the live site names tools that R24 has yet to build.
- **Anthropic OSS scanner enrollment (2026-12-07, user request):** `.oss-scanner/Dockerfile` (node:24-bookworm + g++,
  `npm ci --ignore-scripts`, lint, typecheck, `npm test`; a failing step only warns) and `.oss-scanner/threat_model.md`
  (untrusted input = every file of an opened project; severity scale). Built locally with Docker: 162/162 FULL, and
  162/162 again with `--network none`. `SECURITY.md` links the threat model. The enrollment `projects/tc-toolkit/project.yaml` in
  `anthropics/oss-scanner` pins `#dev`; it passes `tools/validate.py`. `tools/check` was not run here: the sandbox's
  TLS proxy breaks npm inside its build. Acceptance is Anthropic's call (they target critical projects).
- **R21 merged 2026-12-06 (PR #102, `06d7031`; suite 162/162 FULL, CI green):** (1) the Test Results panel said "The test
  run did not record any output" — `testCommands.js` wrote only to the output channel; every line now also goes to
  `TestRun.appendOutput` (CRLF), plus a line per result and a summary (`src/core/testRunOutput.js`; harnesses
  `test_test_run_output.js`, `test_test_run_panel.js` = the real handler on the sample, 18/18). (2) Source Control
  diffs of a `.TcPOU` failed with `EntryNotFound` from the git extension's `readFile` (user, Windows): it reads
  `git show --textconv`, and the R19 filter's command names the extension's versioned install folder, stale after
  an update (cause inferred, not reproduced on Windows); with the filter off it showed XML. Now a `git:` diff tab
  on an object is replaced with the ST diff of the same refs (`replaceScmDiffTabs`, `stChanges.scmDiffOfTabInput`;
  `~`/`''` = index, `~N` = stage N; setting `tcToolkit.git.stDiffInSourceControl`, default on; harness
  `test_st_scm_diff.js`), and `manual` mode re-points an enabled repository's command at startup
  (`stTextconvConfig.refresh`). Manual check owed by the user: Changes / Staged Changes / Timeline in real VS Code.
- **Test-mode access (user report 2026-12-06):** pins `22c26b0` and `e90c0d2` allowed FB internals in tests but failed
  on PRIVATE/PROTECTED method calls (g++ "is private within this context") and refused `MAIN.x`. User's call: allow
  both → fork S20 item 56, merged as fork #314 (`95fa9e7`); `MAIN.x` is one program instance whose state carries
  across tests, like globals. Re-pinned here at `95fa9e7`: suite 162/162 FULL, sample tests 18/18.
- **v0.13.0 released 2026-12-04** (GitHub release `v0.13.0` with its VSIX; `dev → main` PR #69, release run
  47353431634): compiler re-vendored at fork `ff326fdd` (S18 batch H + S19), the `twincat3` profile gains
  `query_interface`/`query_pointer`, the editor highlights/completes those operators. Published to the VS Code
  Marketplace and Open VSX by the *Release* run (both jobs succeeded). Suite 150/150 FULL, CI green.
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
  path by `test_test_runner_timeout.js`). The user guide lists every assertion, `ADVANCE_TIME` and the mocks
  (2026-12-07, user ask); `test_test_runner_real.js` runs each of them through the toolkit's pipeline. `engines.vscode` is now `^1.67.0`: the Testing API's tab resolution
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
  tables. Both have fork tests; merged as fork #265 (development `8fccf71`, 2026-12-05; suite 9066 passed on Linux,
  g++ 13.3). Pinned here at `8fccf71` by PR #75 (`0b7a06e`). **Now pinned at fork `95fa9e7`** (2026-12-06, after S20 item 56; before it `22c26b0`): S20
  items 1–22, 32–34, 37–40 and 56; at `95fa9e7` only the bundle changed (headers and libraries byte-identical). `scripts/vendor-compiler.js` now
  normalizes line endings (a Windows checkout was vendoring CRLF into `resources/compiler/**`, which is
  `-text` and pins bytes). Gates after the re-vendor: vendored-compiler pin, both samples 0/0, sample
  diagnostics 0, typecheck, `test_test_runner_real`, sample tests 18/18.
  **Fork full suite on Windows (g++ 16.2.0), 2026-12-05:** 8621 passed / 411 failed, every failure
  `spawnSync cmd.exe ETIMEDOUT` at `compileAndRunStandalone`'s 5 s run of a freshly built `.exe` —
  reproduced with one file alone, still unexplained (not the changed code; those g++ e2e suites normally
  skip on Windows, `which` from Git Bash made them run). Not a merge blocker for the toolkit.
  **Objects tree (user, 2026-12-05):** `.test.st` files are now listed as read-only `testFile` rows that open
  as text (they were hidden; plain `.st` already showed). Snapshot `test/fixtures/objects-tree-ids.json`
  regenerated; model test covers the row. Two breaks it and its neighbours shipped are in Traps.
- **R20 done (2026-12-05, PRs #79–#82).** Detail is in ROADMAP and the PRs; what stays useful: a renamed object
  diffs against its old path (`renameSourceAt`, `src/git/stObjectText.js`; git needs mostly unchanged lines to see
  a rename, so a two-line fixture is not detected — `test_mcp_test_diff_tools.js` uses 30 lines). MCP `run_tests`
  appends the JSON report with **no confirmation** and `list_tests` returns the compiler's `--list-tests --json`
  per project, falling back to the scanner with `source:'scanner'` (user, 2026-12-05). *Enable ST diffs* writes
  `.git/info/attributes` (`git rev-parse --git-path`), never the tracked `.gitattributes` (user, 2026-12-05);
  Disable removes a legacy `.gitattributes` block only when the old `originalEol` key is set. Older
  object-extension lists outside R19 (`codeIdentity`, `xaeErrorPlacement`, `customEditorProvider`) differ on
  purpose and stay.
- **R20 / S20 (user, 2026-12-05; S20 in progress: items 1–66 and 68–99 merged as fork #267–#446 (`52e851c`; 77, 90 and 91 fix the user's VAR_IN_OUT METHOD, library MOCK and library-clash reports; the toolkit re-pins once the queue empties, user 2026-12-08); 100–121 open; 100 next, paused at the user's request after 99 (2026-12-10) (100–121: pre-existing bugs the reviews found); 79–84 are the known gaps, scheduled by the user 2026-12-07):** the review of #67–#74, the direct `dev` pushes and fork #247–#265.
  Toolkit items are ROADMAP R20; fork items are [docs/fork-followups.md](docs/fork-followups.md) "S20". **Decided
  (user, 2026-12-05): new commands use `tcToolkit.*`**; existing `twincat.*` ids stay (CLAUDE.md). **Done
  (user, 2026-12-05): the `Co-Authored-By: Claude` trailers of #71–#74 removed** — `dev` rewritten from `c8ac6d7`
  to `ebccc23` (the 10 commits from #71 up; messages only, same trees, authors and dates; old → new hashes, e.g.
  #71 `131e656` → `711ec9b`, #75 `8e1a63a` → `0b7a06e`). A clone with the old `dev` must
  `git fetch && git reset --hard origin/dev`. The old commits survive on the merged branches `docs/mcp-write-test`,
  `feature/mcp-test-guide`, `feature/start-page-tests-diffs` until they are deleted. Older trailers (#30 `d97cec3`,
  August commits) are also on `main` and were not touched.
- **Released:** **v0.11.1** on GitHub (2026-11-17 16:32 UTC, Release run 44126083730, VSIX attached; notes from CHANGELOG).
  The run's publish jobs **skipped** both marketplaces (no `VSCE_PAT`/`OVSX_PAT` secrets). VS Code Marketplace has **0.11.0**
  (uploaded by hand 2026-11-17 15:25 UTC); Open VSX has nothing yet. To finish R11: add the secrets (Open VSX: create the
  `a-abushaqra` namespace first), then run *Publish* with tag `v0.11.1` (no new version needed).
- **Fork follow-ups (S13) DONE 2026-11-24:** fork #190–#213 (development `56a51c3`). User decisions and the open
  "Found in #…" follow-ups (unscheduled, user's call) are in [docs/fork-followups.md](docs/fork-followups.md); manual test
  owed by the user; From-tab row 49 summarises batches 1–4. S14 DONE 2026-11-25 (fork #214, row 35 closed).
  **S15 (S13's follow-ups):** plan, batches A–G and 4 user decisions in docs/fork-followups.md "S15"; **S15 done 2026-11-28**: A–G merged (#215–#221; development `35c4e76`). Manual test of S13–S15 owed. S16 (S15's follow-ups) **done 2026-11-29**: A–G merged (#222–#232; development `c8b84eb`); G's open list is S17 (user 2026-11-29). **S17 resumed 2026-12-01:** merged #233 (`c3a95d9`), #234, #237 (`p^` typing), #239 (its follow-up), #235 (values, ROL/ROR width, FB_init order; user 2026-12-01 ×3: an indexed target whose index a call on the right (or an FB/PROGRAM output capture) may change keeps development's value, order made explicit in C++; `1342770`), #238 (METHOD named like its FB: renamed only where its own block declares it, inherited case via a base-class cast; `7d52837`), #236 (g++ failures and checks; `d102d2a`, development head). Batches A, B, C, E, F done. **S17 done 2026-12-02:** batch D merged as #240 (`73aa0ec`, development head); user 2026-12-02: library interface diamonds stay refused; new feature `inline_array_result` silences the inline ARRAY result warning — now in `resources/dialects/twincat3.json` with the 0ca7eec pin. **S18 done 2026-12-04** (#241–#257), **S19 done 2026-12-04** (#259), R18 prerequisites #262, test codegen #265 (development `8fccf71`); review follow-ups are S20. Fork PR flow uses `gh api` REST only: open with body "x" then PATCH the body, review, fix, recheck, `gh api .../pulls/N/merge -X PUT -f merge_method=squash -f sha=<40-char>`. The fork's own `HANDOFF.md` holds its state and traps. Session scratchpad (probes, worktrees) is not durable. Manual test of S13–S19 owed. The coordination-doc scheduled check is disabled (user, 2026-12-05).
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
- **Last verified:** 2026-12-11 (Windows 11, Node 26.14.0, g++ 16.2.0 WinLibs) — R25 phase 2 branch: lint 0,
  typecheck 0, `REQUIRE_FULL_SUITE=1 npm test` **168/168 FULL** with the two untracked sample sidecars moved aside
  (166/168 with them present; both failures pass without them). Earlier, 2026-12-11 (Linux container, Node 22,
  g++ 15.2, compiler `95fa9e7`) — lint and typecheck exit 0,
  `REQUIRE_FULL_SUITE=1 npm test` 165/165 FULL (R24; compile-real, mcp-compile-real, cpp-real, gpp-real ran). Earlier,
  2026-12-06 (g++ 13.3): 162/162 FULL. On 2026-12-05,
  with compiler `8fccf71`, on Windows 11, Node 26, g++ 16.2.0 via WinLibs — `REQUIRE_FULL_SUITE=1 npm test` green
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
- **R13–R15 (merged 2026-11-13 … 11-16) and their follow-ups:** findings, owed hand checks and traps moved to
  [docs/handoff-findings.md](docs/handoff-findings.md) "R13–R15: shipped detail".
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
- Repo is **public** (checked 2026-12-07). History was rewritten twice and the repo deleted-and-recreated 2026-08-26; that sweep is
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
- **R25 phase 1 done (PR #140); phase 2 (`tcpkg`) is implemented on `r25-tcpkg-install`, PR #143 open**
  (review + recheck done, 168/168 FULL; the Windows hand check remains, and the stub-pack `package`
  mappings are in progress in the packs repo); **S20 item 100 paused.**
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

## Traps
- **S20 items merged with no reviewer pass (found 2026-12-08):** the fork's rule (user 2026-12-03, fork HANDOFF "How
  work is done here") wants an independent reviewer agent per finished task; no S20 PR from #300 to #430 records one.
  The first reviewer run (item 92) found three bugs the gate missed, one a silent wrong value. Your call 2026-12-08:
  no retroactive review; from item 92 on, a reviewer runs before the gate and its result goes in the PR's "Review".
- **Two full fork suites at once flake (2026-12-08):** a gate run beside an agent's full `npx vitest run` took 2444 s
  (vs ~1300 s) and `tests/cli/cli-test-nested-return.test.ts` hit its 120 s spawn timeout with empty output (items
  29–31's gate; passed on rerun). Tell agents to finish their full run before a gate starts, or rerun the failure
  alone before treating it as real.
- **A merge commit pushed without its checks (2026-12-07):** `typecheck && build && tests; git commit && git push`
  in one shell line committed and pushed a fork merge (item 25, `1d60b1e`) that failed typecheck — the `;` ran the
  commit after the `&&` chain stopped. Fixed with a follow-up commit. Chain the commit and push with `&&` too, or
  run them as a separate call after reading the checks.
- **Every `.stlib` on `-L` is compiled into every test run (2026-12-08):** used or not, so one bad library breaks all
  tests and each adds build time (12 stub packs: +1.5 s). Pass only what a project references (R23 does), and
  build-check a new library with a trivial `--test` run, not only `--compile-lib` (which never runs g++).
- **Screenshots of VS Code-only UI from code-server (2026-12-07):** code-server opened the ST diff in the custom
  editor, empty, and the shot was dropped as "not checkable"; the user then asked for desktop VS Code. It runs in
  the cloud sandbox: `update.code.visualstudio.com` is blocked, but the `.deb` from `packages.microsoft.com` is not
  (`capture-desktop.js` header). Run it as a non-root user, or a "run as root" toast lands in the shot.
- **Docker builds in the cloud sandbox (2026-12-07):** `dockerd` starts with `sudo dockerd &`, but `npm ci` inside
  a build fails `SELF_SIGNED_CERT_IN_CHAIN` (the sandbox's TLS proxy), and repeated pulls of `node:*` hit Docker Hub's
  429 rate limit; passing proxy build-args or `--network host` broke `apt-get`. Cost three failed builds. Instead:
  build from a throwaway copy of the Dockerfile with `FROM mirror.gcr.io/library/node:…` and
  `ENV NODE_EXTRA_CA_CERTS=<copy of ~/.ccr/ca-bundle.crt in the context>`, no build-args; never commit either.
- **Two sessions republishing the roadmap page (2026-12-07):** one session's record cards lived only on its own
  branch; another session merged its own work into `dev` and republished `docs/roadmap.html` from `dev`, which
  silently dropped the first session's cards from the live page (items 57 and 58 until v402). The Artifact
  publish refuses a stale write only from the session that is behind. Before publishing, `git merge origin/dev`;
  keep record commits flowing into `dev` (a records PR) rather than letting them pile up on a branch.
- **Recording the IDE demo in code-server (2026-12-07):** (1) starting code-server was refused by this harness's
  auto-mode check until the user approved it on a card — ask first; (2) a fresh Playwright context lands in
  Restricted Mode (workspace trust is kept in the browser) and the extension never activates: use a persistent
  context and click "Yes, I trust the authors"; (3) online values said "Code differs" because the sample has no
  `.tmc` from a build — the demo copy patches `checkCode`. All three are handled in `record-demo.js`.
- **A fork gate can silently test the wrong commit (2026-12-06, item 56):** the scratchpad gate script ran
  `git fetch && git checkout $sha` in a worktree of another clone, where the unpushed item 56 commit did not exist; the
  failed checkout fell through and the gate passed on the previous item's commit (identical counts, 640/9267, gave it
  away). Cost: one wasted ~30 min gate. A gate must push the commit first and verify `git rev-parse HEAD` equals the
  requested sha before running anything; check the log's first line and the new test files' presence.
- **`test_mcp_server.js` fails intermittently on CI's Windows Node 16 leg (2026-12-06, records PR #103's first head
  `deee033`; the next head passed, as did #102):** "a cancel while the dialog is open ends the call" never passed. Its
  `xae_build` hit the 5 s answer timeout (`askWindow`, `src/core/xaeConfirm.js`) although the test cancels within
  ~2 s and the loop checks `cancelled()` first on every 10 ms poll, and the timeout's `CoreError` ended the suite.
  Root cause unproven (a stalled event loop on the runner is the only reading the code allows). Cost: ~15 min
  tracing a docs-only PR. If it recurs, make that case's `answerTimeoutMs` far larger than the cancel wait.
Things that cost real time and could catch the next session: what happened, what it cost, what to do instead.
Newest first. More, by area, in [docs/handoff-findings.md](docs/handoff-findings.md) "Process, tooling and
environment traps".

- **A wall-clock bound in a test flakes on the Windows runner (2026-12-05).** `test_mcp_connect.js` asserted a 40 ms
  guard wait gave up in < 200 ms; Node 16 took 273 ms on records-only PR #84, which cost a CI round. The bound is now
  < 1500 ms (still far under the 3000 ms default it must not wait for). Bound a timing check by what it must tell apart.
- **A fixed sleep in an async test flakes on the Windows runner (2026-12-05).** `test_compile_commands.js`'s "waits
  for the MSYS2 registry search" slept 100 ms and then expected the build to be at the registry wait; on Node 20 in
  PR #81 it was not there yet (0, 1), which cost a CI round. Poll for the state with a bound, then assert.
- **A direct push to `dev` skips CI, and its breaks surface on the next PR (2026-12-05).** `8f54f00`, `2be487c`
  and `a9cd5e7` went straight to `dev`; PR #75 then failed on two breaks they carried (the next two entries) and
  cost a CI round plus a diagnosis. Land work through a PR; if a push already happened, run *CI (manual)* on `dev`.
- **Windows 8.3 short paths vs git's canonical path (CI, 2026-12-05).** `git rev-parse --show-toplevel` prints
  the long, symlink-resolved path; the GitHub Windows runner's temp dir is `C:\Users\RUNNER~1\…`, so
  `path.relative` made `../../RUNNER~1/…` and `st_diff` plus two R19 tests failed only on CI (the user's Windows
  machine has no short name in its paths). Never `path.relative` a caller's path against a path git printed;
  `repoRoot` (`src/git/stObjectText.js`) resolves `--show-cdup` against the caller's directory instead, and
  `test_st_object_text.js` reproduces the mismatch with a directory link on every OS.
- **A snapshot fixture records whatever is on disk (2026-12-05).** `test/fixtures/objects-tree-ids.json` was
  regenerated on a machine with an untracked `sample/TcToolkitSample/.claude` folder (Claude Code had been run in
  the sample), so `test_objects_tree_ids.js` failed on every clean clone. Regenerate snapshots only on a clean
  checkout (`git status --ignored sample` empty), and read the snapshot diff before committing.
- **The roadmap timeline groups by `PLAN` order (2026-12-05).** `docs/roadmap.html` prints a lane heading at every
  lane change, so a row appended after the other lane's rows gets a second "TC Toolkit" / "STruC++ fork" heading
  (R18/R19 were put after S19, R20/S20 next to them; the user asked why). Insert a row inside its lane's block;
  the page must show exactly two `.g-lane` headings. Also in `.claude/memory/roadmap-plan-order-is-lane-grouping.md`.
- **Merging `main` into `dev` corrupts vendored compiler files (v0.13.0, 2026-12-04).** Git auto-merged
  `resources/compiler/include/iec_std_lib.hpp` and duplicated a 100-line block (fixed in `1fb06c9`). For
  `resources/compiler/**` take the dev side explicitly, then run `test_vendored_compiler.js`.
- **A vendored build differs by line endings (2026-12-05).** A build from a CRLF Windows checkout embeds CRLF
  sources in `resources/compiler/libs/*.stlib` (`-text`, bytes pinned): re-vendoring `8fccf71` on Linux shrank
  `iec-standard-fb.stlib` 113179 → 110999 bytes with no content change. Expect it when the build machine changes;
  check the difference is line endings only before committing.
- **Cloud sessions (2026-11-09, revised 2026-12-05):** deleting other branches fails every time, and the REST
  ref API (`PATCH git/refs/heads/dev`) is refused by the proxy ("Write access to this GitHub API path is not
  permitted"). A plain `git push --force-with-lease=dev:<old> origin <sha>:refs/heads/dev` DID go through on
  2026-12-05 (user-approved rewrite) — so a push to `dev` is possible here: never do it without the user's go.
  `git reset --hard` has been refused by the auto-mode classifier before — use revert + merge.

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
commits. **Every finished task gets an independent reviewer agent before its gate and PR** (user ruling 2026-12-11;
CLAUDE.md "Independent review"), with the result in the PR's **Review** section. **Verify every agent claim**
(several haven't survived checking); agents run in parallel only with strictly
disjoint file ownership, and never run `git stash`/`checkout`/`reset` while another agent has uncommitted work
in the tree (2026-11-09: one stashed to count old-code failures; harmless only because the other's work was
already committed); `package.json`/`HANDOFF.md` stay centrally owned. **Verify your own claims too** — three
times an unmeasured but plausible assumption was wrong. Measure, then report.
**Hard-won lessons live in `.claude/memory/`** (committed, so they cross machines), injected each session by the
`SessionStart` hook in `.claude/settings.json`. Write new ones THERE, not in the per-machine bank — rules in
CLAUDE.md. Note `autoMemoryDirectory` cannot do this job: it is **ignored from a checked-in settings.json** by
design, which is why this is a hook.
