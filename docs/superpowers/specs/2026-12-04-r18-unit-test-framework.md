# R18 — Unit test framework in the toolkit (design plan, 2026-12-04)

Status: planned after S19. Fork plan: `STruCpp/docs/R18-R19-PLAN.md`.

## Goal

A developer writes ST tests in sidecar files, sees them in VS Code's Test Explorer, runs them against the
project's own POUs, and gets pass/fail and assertion locations back — without adding test syntax to any
`.TcPOU`/`.TcDUT`/`.TcGVL` and without XAE ever compiling them.

## Non-goals (v1)

Debugging tests with gdb/cppdbg, coverage, running on a PLC/XAE, writing tests from the UI, mocking UI, watch mode.

## Test files

- Convention: `**/*.test.st`; configurable with `tcToolkit.tests.globs`. Recommended location `Tests/` next to the
  `.plcproj`, versioned in Git.
- Never added to the `.plcproj`; the workspace scanner, Generate ST and MCP tools must ignore them.
  Documentation states the rule and why (XAE would reject `TEST`/`SETUP`). The Objects tree lists them as
  read-only `testFile` rows that open as text (user, 2026-12-05; the first build hid them).
- A test file belongs to the nearest ancestor `.plcproj`; a test file outside any project is listed but cannot run.
- Syntax is the compiler's own: optional `SETUP`/`TEARDOWN`, `TEST 'name' … END_TEST`, `ASSERT_*`. Test-mode
  parity lets tests read/write internal `VAR`/`VAR_TEMP` of same-project POUs (upstream behaviour); library
  internals stay hidden.

## Execution pipeline

1. Discover test files (`--list-tests --json` from the bundled compiler, or the toolkit's parser for the file
   list). TestItem hierarchy: file → TEST.
2. On a run, export every object of the owning project as its compiler-check unit (`buildCheckUnit`) into a
   temp directory (`<tmp>/tctoolkit-tests/<project-hash>/`): pane text verbatim, members before the body, a GVL
   named by its global list. This is the same engine R19's diff view uses; it is not the XML→ST clean
   conversion. Configurations are not exported; POUs, DUTs and GVLs are.
3. Run the bundled compiler:
   `node compiler.cjs <exported sources…> --test <test file(s)> --dialect-file resources/dialects/twincat3.json
   --cxx-flags "-I resources/compiler/include" <project define args> --gpp <discovered g++> --json`.
   The include path is what the generated C++ needs; without it the compiler cannot find the runtime
   headers. Project and per-object conditional-pragma defines are passed as Compile Project passes them.
4. Parse the JSON report; map each test to its TestItem and each failure to file/line (the failure's `line`
   becomes the TestMessage location when it lies inside the test file). Diagnostics on a real file (a test
   file, a loose source) go to the Problems panel; one on an exported temporary unit is printed in the test
   output channel, since its path disappears with the temp directory. A run with no report, or a report with
   only diagnostics (compile/parse error), marks the selected tests errored with that diagnostic, never
   "did not run" with no cause.
5. Delete the temp directory on completion or cancel.

## Toolchain

- Reuse `src/gpp.js` discovery: `tcToolkit.tests.gppPath` → `tcToolkit.compiler.gppPath` → PATH/MSYS2 (Windows).
- Tests execute generated code locally, so g++ 7+ is required. Without it (or with a too-old g++), the run
  reports the toolchain problem on every selected test, and `--list-tests` still needs no g++.
- The compiler needs Node 22+: reuse Compile Project's `checkSetup`/`findNode` (PATH, Windows install
  locations, and the editor's own runtime only with `ELECTRON_RUN_AS_NODE=1`), never a raw `process.execPath`.
- One compiler child per run; cancellation and `tcToolkit.tests.timeoutMs` (default 30000) stop it with
  `runChild`'s process-tree kill, so g++/cc1plus/as do not outlive the run and the temp directory can be
  removed immediately.

## VS Code integration

- `TestController` with `runProfile` (Run) for TestItem file/case; "Run All", "Run file", "Rerun failed".
- Test Explorer shows pass/fail; assertion message in the item; a per-run output channel ("TC Toolkit Tests").
- Optional `tcToolkit.tests.runOnBuild` (default false): after a successful Build Project, run the project's tests
  and add the counts to the build summary.
- Start Page tile "Tests": Run all, last counts, link to the Test Explorer.
- Commands: `tcToolkit.tests.runAll`, `tcToolkit.tests.runFile`, `tcToolkit.tests.refresh`.
- Settings: `tests.enabled` (true), `tests.globs`, `tests.runOnBuild` (false), `tests.timeoutMs`, `tests.gppPath`.

## MCP

- `list_tests`: read-only, returns the compiler's list JSON for a project.
- `run_tests`: executes generated code; off by default behind `tcToolkit.mcp.allowTestRun`, same reasoning and
  confirmation model as `xae_build`; returns the JSON report. Runs in a temp directory, never writes the project.

## Safety

- Test execution is explicit; run-on-build is opt-in.
- Temp-only writes; no network; timeout and cancellation; a crash is reported as a faulted run, not a toolkit
  crash.

## Phases

1. Fork prerequisite: `--test --json`, `--list-tests --json`, test-mode parity (see fork plan).
2. Toolkit: discovery + temp export + TestController + run/parse (largest phase).
3. Start Page, Build integration, MCP tools, sample tests and docs.
4. Optional later: debugging (gdb/cppdbg), watch mode, on-PLC runner (R18.2, separate fork work).

## Tests

- Unit: project mapping; temp export (object → ST, no project writes, GVL list name); TEST-name scanning
  matched to the lexer (single/double quotes, doubled quote, `$hhhh`, block-commented headers); JSON parsing
  (passed/failed/faulted, multiple assertions); failure line mapping; timeout/cancel stops the process tree
  (`test_test_runner_timeout.js`).
- Integration: the sample project exported and run end to end through the bundled compiler and g++ — a passing
  test, a failing assertion at its line, and test-mode internal-member access (`test_test_runner_real.js`);
  the sample gate covers that XAE ignores the sidecars.
- Browser/dev-host: Test Explorer run through the extension host when the harness is available.

## Risks

- Windows toolchain discovery is the main support burden; reuse `gpp.js` and its tests.
- Exporting all objects per run costs time on big projects; cache by project content hash, and use
  `--list-tests` for discovery so opening a folder does not compile.
- Internal-member access couples tests to implementation; documented, opt-in by using it.
