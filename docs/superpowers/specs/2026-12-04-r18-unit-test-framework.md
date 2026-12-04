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
- Never added to the `.plcproj`; the workspace scanner, Objects tree, Generate ST and MCP tools must ignore them.
  Documentation states the rule and why (XAE would reject `TEST`/`SETUP`).
- A test file belongs to the nearest ancestor `.plcproj`; a test file outside any project is listed but cannot run.
- Syntax is the compiler's own: optional `SETUP`/`TEARDOWN`, `TEST 'name' … END_TEST`, `ASSERT_*`. Test-mode
  parity lets tests read/write internal `VAR`/`VAR_TEMP` of same-project POUs (upstream behaviour); library
  internals stay hidden.

## Execution pipeline

1. Discover test files (`--list-tests --json` from the bundled compiler, or the toolkit's parser for the file
   list). TestItem hierarchy: file → TEST.
2. On a run, export every object of the owning project as ST into a temp directory
   (`<tmp>/tctoolkit-tests/<project-hash>/`), exactly as Generate ST does but outside the project folder.
   Configurations are not exported; POUs, DUTs and GVLs are.
3. Run the bundled compiler:
   `node compiler.cjs <exported sources…> --test <test file(s)> --dialect-file resources/dialects/twincat3.json
   --gpp <discovered g++> --json`.
4. Parse the JSON report; map each test to its TestItem and each failure to file/line; compile diagnostics go to
   the Problems panel; a non-zero build fails the run with the compiler output in the test output channel.
5. Delete the temp directory on completion or cancel.

## Toolchain

- Reuse `src/gpp.js` discovery: `tcToolkit.tests.gppPath` → `tcToolkit.compiler.gppPath` → PATH/MSYS2 (Windows).
- Tests execute generated code locally, so g++ 7+ is required. Without it: tests are listed, the run reports
  skipped with "no C++ toolchain", and `--list-tests` still works.
- One compiler child per run; cancellation kills it; timeout `tcToolkit.tests.timeoutMs` (default 30000).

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

- Unit: glob/project mapping; temp export (object → ST, no project writes); JSON parsing (passed/failed/skipped/
  faulted, multiple assertions); failure line mapping; g++ absent/skipped; cancel/timeout.
- Integration: a sample project with 2–3 `.test.st` files, run through the bundled compiler and g++ (Linux CI; the
  g++-less path exercised by injecting no toolchain); sample gate covers that XAE ignores the sidecars.
- Browser/dev-host: Test Explorer run through the extension host when the harness is available.

## Risks

- Windows toolchain discovery is the main support burden; reuse `gpp.js` and its tests.
- Exporting all objects per run costs time on big projects; cache by project content hash, and use
  `--list-tests` for discovery so opening a folder does not compile.
- Internal-member access couples tests to implementation; documented, opt-in by using it.
