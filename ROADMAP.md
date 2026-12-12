# TC Toolkit — Roadmap

The order of planned work for the extension. **This file is the source of truth**; the published page
(<https://claude.ai/artifact/8RG7TZtBV2cuupsrwWtknv>) is rendered from it by hand out of `docs/roadmap.html`.
Keep both current in the same change — rules in [CLAUDE.md](CLAUDE.md) ("Keep the roadmap current").

**Last updated:** 2026-12-12 · **Current release:** v0.13.0 · **Re-measured:** 2026-11-11 · **Next:** S21, item 141 · **Lanes:** 2

How to read it: items run top to bottom in the **Order** column. IDs are stable names and do not change
when the order does. Estimates are working days for one developer; start and end dates are **forecasts**
over working days (Mon–Fri) assuming the items run one after another. An item may start early once the
items before it are done. Only the order is binding. When an item slips, update its dates and every date
after it. An item is listed under "Done" once its PR is merged into `dev`, with the PR number; its row stays in the
table, marked **Done**, until the next prune.

## Order of work

| Order | ID | Item | Planned | Re-measured | Start | End | Status |
|-------|----|------|---------|-------------|-------|-----|--------|
| 1 | R3.1 | STruC++ spike: sample project through the compiler under the TwinCAT dialect | 2 d | ~15 min | 2026-11-09 | 2026-11-09 | **Done** 2026-11-09 — PR #29 |
| 2 | R4 | Objects-tree model: a VS Code-free node graph behind a thin tree provider | 4 d | ~3 h | 2026-11-09 | 2026-11-09 | **Done** 2026-11-09 — PR #30 |
| 3 | R2 | TC Toolkit sidebar (Activity Bar icon) + start page; create a new project (3.1.4024 / 3.1.4026) | 8.5 d | ~7 h + your XAE proofs | 2026-11-09 | 2026-11-10 | **Done** 2026-11-10 — PR #31 |
| 4 | R3.2 | Compile project: a check command with the compiler's errors mapped to the panes | 7 d | ~5 h + your Windows checks | 2026-11-10 | 2026-11-10 | **Done** 2026-11-10 — PR #32 |
| 5 | R3.3 | STruC++ bundling, Node 22 discovery, licence files, settings, docs | 3 d | ~2 h | 2026-11-10 | 2026-11-11 | **Done** 2026-11-11 — PR #33 |
| 6 | R3.4 | Library declarations for Compile Project, built from the user's own installed libraries | 2 d | ~1.5 h | 2026-11-10 | 2026-11-11 | **Done** 2026-11-11 — PR #33 |
| 7 | R6 | Indexing speed: memoized signature-file discovery; persisted archive cache; per-project background scan | 5.5 d | ~1 h | 2026-11-10 | 2026-11-11 | **Done** 2026-11-11 — PR #33 |
| 8 | R7 | Rename v1 limits: `.plcproj` sync inside the rename transaction; rename sibling implementors of a shared interface | 2.5 d | ~25 min | 2026-11-10 | 2026-11-11 | **Done** 2026-11-11 — PR #33 |
| 9 | R8 | Language: nested block comments; hover help for pragmas | 1.5 d | ~1 h | 2026-11-11 | 2026-11-11 | **Done** 2026-11-11 — PR #33 |
| 10 | R9 | Tooling: ESLint 10 (re-triage, Node floor); the dev-only `brace-expansion` advisory | 0.75 d | ~30 min | 2026-11-11 | 2026-11-11 | **Done** 2026-11-11 — PR #33 |
| 11 | R3.5 | Compile Project: compiler at release I, conditional pragmas, `.plcproj` compiler defines | — | ~6.8 h | 2026-11-11 | 2026-11-11 | **Done** 2026-11-11 — PR #35 |
| 12 | R12 | Language server: `{IF}`-aware diagnostics | 1 d | ~45 min + your check | 2026-11-12 | 2026-11-12 | **Done** 2026-11-12 — PR #36 |
| 13 | R13 | Compile button: optional C++ generation into `CPP_Files/` and a g++ compile check | 3 d | ~2.5 h + your check | 2026-11-12 | 2026-11-13 | **Done** 2026-11-13 — PR #37 |
| 14 | R14 | Build and activate through XAE's Automation Interface | 3 d | ~2 h + your check | 2026-11-12 | 2026-11-14 | **Done** 2026-11-13 — PR #38 |
| 15 | R15 | ADS online monitoring: watch and write variables of the running PLC from the editor | 3 d | ~2 h + 1.5 d | 2026-11-16 | 2026-11-18 | **Done** 2026-11-16 — PR #41, released in v0.11.0 |
| 16 | R11 | Publish to the VS Code Marketplace (and Open VSX) | 0.5 d | ~1 h + your account step | 2026-11-17 | 2026-11-17 | **Done** 2026-12-02: **v0.12.0 on the VS Code Marketplace** (published by the *Publish* workflow with the user's `VSCE_PAT` secret, 13:08 UTC); from now on *Release* on `main` publishes to the Marketplace by itself. Open VSX set aside (user 2026-12-02). Earlier: 0.11.0 uploaded by hand 2026-11-17 |
| 17 | R16 | MCP server: coding agents work on a TwinCAT project through the toolkit's engine (design approved 2026-12-01, [spec](docs/superpowers/specs/2026-12-01-mcp-server-design.md)) | ~6–8 d (my sizing) | — | 2026-12-02 | 2026-12-10 | **Done**: phase 1b merged (#54); phase 1 slice 1 merged (#55: `src/core/` object and `.plcproj` edits, all-or-nothing, errors shown); slice 2 merged (#56: compile and XAE in the core; paste/rename name rules; duplicate members refused); phase 1 done; phase 2 merged (#57: `src/mcp/` stdio server `tc-toolkit`, 7 read-only tools, guides as resources); phase 3 merged (#58: write tools, unsaved-edit state, pending edits kept as conflicts); phase 4 merged (#59: `compile` and `xae_build`, the latter off by default and Windows-only); phase 5 merged (#60: launcher, `config.json`, **Connect AI Agent…**, Copilot registration, setup tools, shared XAE lock); phase 6 merged (#61: docs). **Done 2026-12-01**; follow-ups from the user's first test merged 2026-12-02 (#62: Connect AI Agent on the Start Page and the PLC Objects title bar; `xae_build` asks with a real one-field form, new setting `tcToolkit.mcp.confirmXaeBuild`); hand checks owed |
| 18 | R17 | XAE build confirmation asked in the VS Code window (the Claude Code panel declines MCP forms unseen; [spec](docs/superpowers/specs/2026-12-02-xae-confirm-in-vscode-design.md)) | ~1 d (my sizing) | — | 2026-12-02 | 2026-12-03 | **Done** 2026-12-02 — PR #63 (merged into `dev` 12:22 UTC); hand check in real VS Code owed |
| — | R10 | L1 reverse index for Find References | 2 d | ~1.5 h | — | — | **On trigger only:** past ~1000 files or > 200 ms per search (today 29 ms cold) |

**Forecast (2026-11-17):** the toolkit lane is finished — R15 merged on 2026-11-16 (PR #41) and shipped in v0.11.0 the
same day, with the compiler at fork release N (PR #40). In the fork, everything up to S7 is done; S12 waits for the Ed. 4
text and S8 waits on S12; S13, the release-N follow-ups, ran 2026-11-23 to 2026-11-24 (fork #190–#213). R11, publishing,
is the only open toolkit item and is planned for today (user, 2026-11-17); S12 does not hold it.
R10 runs on trigger only.

### Velocity (measured 2026-11-09, re-measured 2026-11-11)

"Planned" is the original estimate in one developer's working days; "Re-measured" is session time (agents doing
the work in parallel, plus review, checks and merge), taken from the commit and merge times of 2026-11-09:

| Item | Planned | Actual (wall clock) | Notes |
|---|---|---|---|
| R5 (3 fixes + #25) | 3 d | ~30 min to code-complete | three agents in parallel; merged later with R1 |
| R1 | 0.5 d | ~10 min | |
| R3.1 spike | 2 d | ~15 min | |
| S1 (fork language server) | 1.5 d | ~25 min | |
| R4 | 4 d | ~3 h | includes a worker restart and a re-run |
| S2 design pass + merge with the user's findings | — | ~1.7 h | |
| S2 steps 1, 1b, 2, 3, 4, 5 | 9 d | ~2 h 5 min (14:03 → 16:08) | each step 10–30 min, review and full fork checks included |
| S9 (fork, raw memory layout) | 4 d | ~2 h 30 min (09:40 → 12:07, Nov 10) | 7 PRs |
| R3.2 | 7 d | ~1 h 30 min (20:53 → 22:21, Nov 10) | plus the user's Windows checks |
| R3.3, R3.4, R6, R7, R8, R9 | 15.25 d | ~3 h of build (22:25 → 01:30, Nov 10–11) | merged 09:33 Nov 11 after the user's overnight Windows check |
| S3b fork fixes (#88–#111) | — | ~35 min per PR | probe, fix, full gates with g++, review, merge; 24 PRs Nov 10–11 |

**Re-measured 2026-11-11:** Nov 10–11 confirm the pace — the toolkit lane's code (about 30 planned days) was built in about 6 hours of agent time; what sets the calendar is the user's Windows checks, not the build. Fork fixes run about 35 minutes each. About **20 planned days in ~7 hours** of one session day. One day is not a trend: these were well-specified items with
a written plan behind them. The re-measured column therefore assumes **about half** the observed speed (~30 min per
planned day for fork steps, more for toolkit items that touch the webview or the tree), and the calendar assumes one
working session per day.

## STruC++ fork lane (parallel)

Work in the compiler fork (`AbuShaqra/STruCpp`, branch `development`, GPL-3.0-only — its code stays there; read
its CLAUDE.md first). It runs **alongside** the toolkit lane (user's call, 2026-11-09); the toolkit only waits
for it where a row says so.

| Order | ID | Item | Planned | Re-measured | Start | End | Status |
|-------|----|------|---------|-------------|-------|-----|--------|
| 1 | S2 | Close the fork's gaps: 13 steps + 1b + the folded-in items | 27.5 d (+ ~11 d folded) | ~11.2 h | 2026-11-09 | 2026-11-09 | **Done** 2026-11-09 — fork #5–#24 |
| 2 | S3a | False positives on correct code found during S2 | 3 d | ~1 h | 2026-11-09 | 2026-11-10 | **Done** 2026-11-10 — fork #25–#29 |
| 3 | S3b | The other S2 follow-ups: code the checker passes but g++ rejects, checker and parser gaps, housekeeping | 7 d | ~3.5 h | 2026-11-10 | 2026-11-12 | **Done** 2026-11-12 — fork #30–#130, releases E–K |
| 4 | S11 | Conditional compilation pragmas (`{IF defined(X)}` …) as a dialect feature, on in `twincat3` | 2 d | ~3 h | 2026-11-11 | 2026-11-11 | **Done** 2026-11-11 — fork #116 and #119 (S11b), release I |
| 5 | S4 | Ed. 3 forms the fork refused: LTIME, LDATE/LTOD/LDT, CHAR/WCHAR, string index, `STRING[n]`, typed `TRUNC_<type>`, `STRUCT OVERLAP` | 8.5 d (7–10) | ~4.5 h | 2026-11-12 | 2026-11-12 | **Done** 2026-11-12 — fork #131–#139, release L |
| 6 | S5 | Profile-handling defects (S2 plan §1d) | 1 d | ~30 min | 2026-11-12 | 2026-11-13 | **Done** 2026-11-13 — fork #149 |
| 7 | S6 | Runtime safety defects (S2 plan §1d, 14 items) | 7 d | ~3.5 h | 2026-11-13 | 2026-11-18 | **Done** 2026-11-15 — fork #151–#185, release N |
| 8 | S7 | `iec` audit: narrow what `iec-3` accepts (C1–C9) | 6 d | ~3 h | 2026-11-15 | 2026-11-17 | **Done** 2026-11-15 — fork #188–#189 (C6 moved to S12) |
| 9 | S13 | Release-N follow-ups: the consolidated open fork findings (~65 items, [docs/fork-followups.md](docs/fork-followups.md)) in four batches, in this order: (1) silent wrong results, (2) library manifest lengths and kinds, (3) accepted code that then fails in g++, (4) missing diagnostics, tooling and test hygiene, (5) further findings added 2026-11-23 (8: lazy test parser, DT/TOD minus a literal, test-mode docs and install, ADVANCE_TIME in loops, then literal underscores refused under iec-3 — user, 2026-11-23 — long TO_ conversion names and member access on a call result, after checking the standard), (6) OOP through interfaces, added 2026-11-23 and run right after batch 5 (user, 2026-11-23): a method result through an indexed interface element, an interface variable in a POU's VAR crashing the generator, a global named like a method, NOT over an AND of comparisons | — (~77 items) | ~4–5 d (my sizing) | 2026-11-23 | 2026-11-28 | **Done** 2026-11-24 — fork #190–#213 (batches 5, 6, 1, 2, 3, 4); user decisions in docs/fork-followups.md; manual test by the user owed |
| 14 | S14 | One-pass diagnostics (coordination row 35, part 1): every error the analysis can find is reported in the same run — the type checker and the later semantic pass no longer stop after earlier errors (without duplicates or cascades), `compile()` stops only before code generation, one failing pass no longer drops the others' errors, and the phases that genuinely cannot run after a broken earlier one are documented. Also: the shared in-out warning (part 2, fork #143) in `analyze()`/`--check` too, and a false "Undeclared variable" for a library base FB's inherited VAR | — | ~2–3 d (investigation's sizing) | 2026-11-24 | 2026-11-27 | **Done** 2026-11-25 — fork [#214](https://github.com/AbuShaqra/STruCpp/pull/214) (`54a617d`); coordination row 35 closed |
| 15 | S15 | S13's follow-ups (~150 small items from S13's reviews, all already on development, in [docs/fork-followups.md](docs/fork-followups.md) "S15"), in seven batches: (A) silent wrong values, (B) pointers/references/aliases that fail g++, (C) OOP, interfaces, properties, call results, (D) standard functions, strings, test files, (E) libraries and missing checks, (F) debug table, diagnostics, tooling, (G) global initial values. User decisions 2026-11-25: untyped literal that does not fit warns; LTIME→TIME in fields and inputs warns (strict error); namespace-qualified library calls under twincat3; inline REFERENCE TO ARRAY | — | ~5–7 d (my sizing) | 2026-11-25 | 2026-12-02 | **Done** 2026-11-28 — fork #215–#221; follow-ups are S16 |
| 16 | S16 | S15's follow-ups (~35 items found implementing and reviewing S15, in [docs/fork-followups.md](docs/fork-followups.md) "S16"): forms that pass the check and fail g++, silent acceptances and doubtful values, missing checks, cleanly refused forms, housekeeping; user decision 2026-11-25: a variable named like its FB's method is accepted and renamed in C++. Complete since S15 closed (2026-11-28) | — | ~2–3 d (my sizing) | 2026-11-28 | 2026-12-02 | **Done** 2026-11-29 — fork #222–#232; follow-ups in docs/fork-followups.md "S16" (G's open list) |
| 17 | S17 | S16's follow-ups (~40 items its reviews found and left, all already broken on development, in [docs/fork-followups.md](docs/fork-followups.md) "S16", G's open list): silent wrong values first, then forms that pass the check and fail g++, then checks, messages and library gaps. User decision 2026-11-29: make them S17 | — | ~2–3 d (my sizing) | 2026-11-29 | 2026-12-02 | **Done** 2026-12-02 — fork #233–#240 (development `73aa0ec`); user 2026-12-02: library interface diamonds stay refused, feature `inline_array_result` (add to the toolkit's twincat3 profile with the next compiler pin); leftovers are S18 |
| 18 | S18 | S17's follow-ups (the gaps S17's reviews found and left, all already broken on development before S17, in [docs/fork-followups.md](docs/fork-followups.md) "S17", the "Found by" and "Left by" lists): silent wrong values first (e.g. `ADR(r)` of a global REFERENCE TO, `ps^.r + li`), then forms that pass the check and fail g++, then false refusals and missing diagnostics. User decision 2026-12-02: make them S18 | — | ~2–3 d (my sizing) | 2026-12-02 | 2026-12-05 | **Done** 2026-12-04 — fork #241–#257 (A–H); suite 9020 passed, 2 environment failures; S19 follows |
| 19 | S19 | S18's follow-ups (user 2026-12-04, in [docs/fork-followups.md](docs/fork-followups.md) "S19"), in this order: (1) a REF_TO target takes a raw value and fails g++ (`q := motor`, an output capture `u(o => q)`, an alias `p : PR; p := 5`); (2) a library TYPE alias of REFERENCE TO records no level in its manifest, so `REF=` and REFERENCE TO inputs reject it; (3) F's uncovered operand forms (address operands of ABS/MAX, SEL/MUX of pointer types, a CASE lowered by a library constant, a POU-local constant in an inline enum, pointer operands of shift/rotate/bitwise); (4) a plain variable named like a vendor operator suppresses lowering and still emits a call. All already broken before S18; re-probe each on the development head after H | S18 | ~1–2 d (my sizing) | 2026-12-05 | 2026-12-09 | **Done** 2026-12-04 — fork #259; suite 9054 passed, 2 environment failures |
| 20 | R18 | Unit test framework in the toolkit: sidecar `*.test.st` files (never added to a `.plcproj`, so XAE ignores them) discovered in the Test Explorer and run through the compiler's `--test` path against the project's exported objects, with pass/fail per case and Start Page / Build integration. Fork prerequisite: `--test --json` and `--list-tests --json`, plus **test-mode parity** — TEST/SETUP/TEARDOWN may read and write internal `VAR`/`VAR_TEMP` members of same-project POUs, as the original compiler allows, while production code and library internals keep the fork's refusal (user, 2026-12-04); plan [docs/superpowers/specs/2026-12-04-r18-unit-test-framework.md](docs/superpowers/specs/2026-12-04-r18-unit-test-framework.md); fork plan STruCpp `docs/R18-R19-PLAN.md` | S19 | ~2–3 d (my sizing) | 2026-12-04 | 2026-12-04 | **Done** 2026-12-04 — PRs #71–#74 (with R19); sample unit tests 2026-12-05 (`2be487c`, test codegen fixed in fork #265); review follow-ups are R20 |
| 21 | R19 | Git diffs of TwinCAT XML with the wrappers stripped: compare and review only the ST in Declaration/Implementation, ignoring XML metadata, GUIDs and LineIds (user, 2026-12-04); plan [docs/superpowers/specs/2026-12-04-r19-st-git-diffs.md](docs/superpowers/specs/2026-12-04-r19-st-git-diffs.md); no fork change | S19 | ~1–2 d (my sizing) | 2026-12-04 | 2026-12-04 | **Done** 2026-12-04 — PRs #71–#72; review follow-ups are R20 |
| 22 | R20 | R18/R19 review follow-ups (user 2026-12-05; the review of #67–#74 and the direct `dev` commits): (1) wrong behaviour — a renamed object diffs as wholly added (`git mv A.TcPOU B.TcPOU` opens `HEAD:B.TcPOU`; the spec asks for a header change), MCP `run_tests` throws on a report without `summary`; (2) spec gaps — commands `tcToolkit.tests.runAll`/`runFile`, a Start Page Run all with last counts, test files outside a project listed (cannot run), `run_tests` confirmation like `xae_build` returning the JSON report, `list_tests` returning the compiler's list JSON, an untracked file's header line in R19, the compare-with-index command in a menu, the R18/R19 caches; (3) naming — "TwinCAT" names UI ("Refresh TwinCAT ST changes", "Refresh TwinCAT tests", "Open TwinCAT Test Explorer", the "TwinCAT ST changes" view, the "TwinCAT tests" controller) and `test_start_contributions.js` missed it; new commands use `tcToolkit.*` (user, 2026-12-05; existing `twincat.*` ids stay): the 8 R18/R19 commands already do — add a guard to `test_start_contributions.js` that no new command takes `twincat.`; (4) DEVELOPMENT.md file map (src/git/*, src/core/testFiles/testRunner, src/commands/stDiffCommands/testCommands, scripts/st-textconv.js) and its test table (9 new harnesses); (5) code — the run-tests flow duplicated in `src/commands/testCommands.js` and `src/mcp/testTools.js`, a `git()` helper in 4 files, the object-extension list in ~10 places, a refresh timer never cleared on dispose; the repo's own `.gitattributes` holds the managed diff block, so Disable here edits a tracked file; (6) the `Co-Authored-By: Claude` trailers of #71–#74 were removed by rewriting `dev` (user, 2026-12-05; done) — three direct pushes to `dev` that CI never ran (`8f54f00`, `2be487c`, `a9cd5e7`); the full suite on the `8fccf71` pin PR found two breaks from them — `2be487c`'s Objects-tree snapshot recorded an untracked local `.claude` folder, and R19's repository root was git's long path against the Windows runner's 8.3 temp path — both fixed there | R19 | ~1.5–2 d (my sizing) | — | 2026-12-05 | 2026-12-08 | **Done** 2026-12-05 — PRs #79–#82: (1) both bugs and (3) the naming and the command-id guard (#79); (4) DEVELOPMENT.md and (5) code (#80); (2) run commands, start page last counts, outside-project files, Compare with Index menu (#81); part 4 (#82, your calls of 2026-12-05): `run_tests` appends the JSON report with no confirmation, `list_tests` returns the compiler's list JSON, an absent side's header line, the export and ST caches, and Enable writes the untracked `.git/info/attributes` instead of the tracked `.gitattributes` |
| 23 | S20 | S18/S19/R18 review follow-ups in the fork (user 2026-12-05; detail in [docs/fork-followups.md](docs/fork-followups.md) "S20"): `__QUERYPOINTER` into `POINTER TO INT` is an error in default mode and a wrong pointee returns FALSE where XAE returns TRUE (against the 2026-12-02 decision); S19 item 3's `MAX(ADR(x), 0)` and `SHL`/`ROL(ADR(x), 1)` still fail g++; the FB_init order check sees only `VAR_EXTERNAL` globals; R18 JSON vs the plan; test codegen limits (TEST-local FB_init, unchecked init arguments, a global REFERENCE TO FB property); non-distinct diagnostic texts; a severity audit of the new default-mode errors; code health | S19 | ~2–3 d (my sizing) | ~7.5 d, 106 items | 2026-12-08 | 2026-12-10 | **Done** 2026-12-12 — items 1–106 merged (fork #267–#461); the open items moved to S21 (user, 2026-12-12); items 101–106 (library bases, alias defaults, named and open ARRAY types, ARRAY bounds and lists) merged as fork #450–#461; item 1 (`__QUERYPOINTER` binds any typed pointer, TRUE as XAE) merged as fork #267 (`ab459aa`); items 2 and 12 (address operands of MAX/SHL/ROL/…/`TO_*` are their integer value) merged as fork #268 (`94ba867`); item 3 (the FB_init order check sees a global stored without VAR_EXTERNAL) merged as fork #269 (`8a151be`); item 4 (test JSON: the plan follows the output, your call; operands as written, fault sites, `diagnostics` always present) merged as fork #270 (`048feee`); item 5 (FB_init in TEST VARs, init arguments checked in test files, access through a global REFERENCE TO, broken in production too) merged as fork #272 (`f301154`); item 6 (each check has its own diagnostic text) merged as fork #274 (`cdcc651`); item 7 (severity audit: an IQueryInterface-less query source and a REF_TO beside ADR warn, errors under --strict, your calls; a REF_TO into a POINTER TO is an error; selection typing order-independent; a 3,360-statement SEL/MUX matrix guards it) merged as fork #276 (`ec6dfd5`); items 8 and 9 merged as fork #278 (`849d342`): the argument order was not a bug, but interface method outputs were never checked and a POINTER TO output of another type (array pointers too) passed and failed g++, now refused; the REAL→DINT difference does not reproduce (all implicit forms truncate, as documented); item 10 (code health, a refactor with output identical to development) merged as fork #280 (`8958ea1`); item 11 (S18 leftovers: a METHOD named like its block reported as written; the typed `p^` re-check no longer copies nested statements, about 2× faster when deep) merged as fork #282 (`2dd400b`); item 13 (the --strict hint for an `__XWORD` source names `TO_<T>`, which exists, instead of the undeclared `__XWORD_TO_LWORD`) merged as fork #284 (`a4d61a8`); item 14 (the 64-bit address guard sees address offsets in expressions; a conversion that cuts an address warns, an error under iec-3 and --strict, your call; EQ/NE/… of a pointer built as the operator, your call; `ADR(x) = p` with the ADR on the left failed g++) merged as fork #286 (`5b815cb`); item 15 (a TEARDOWN fault no longer hides the fault before it) merged as fork #288 (`03efe2f`); item 16 (two declarations no longer share one C++ name) merged as fork #290 (`a4243c0`); item 17 (a library FB property through a library base's member) merged as fork #292 (`2037ddc`); item 18 (CONFIGURATION `REFERENCE TO` globals through VAR_EXTERNAL; `ADR` of one gave the wrong address) merged as fork #294 (`9ad6eb5`); item 19 (a library base METHOD beside a same-named global reference) merged as fork #296 (`17730ec`); item 20 (the unbound-reference fault names a list global as written) merged as fork #298 (`9d1d4aa`); item 21 (`REF= x` and `:= x` bind a declared REFERENCE TO, your call 2026-12-06) merged as fork #300 (`a038eb9`); item 22 (generated code built as C++17, your call 2026-12-06) merged as fork #302 (`2cec099`); items 33 and 34 (`__XWORD` arithmetic: `xw - ADR(y)` is an address difference, `xw * 2` is a ULINT number) merged as fork #304 (`ab711a4`); item 32 (a conversion function given an ARRAY is refused, it failed g++) merged as fork #308 (`eb2b5fb`); item 37 (a property through an inherited `REFERENCE TO` member, it failed g++) merged as fork #310 (`de7f55a`); item 38 (a library base member beside a same-named global was refused) merged as fork #312 (`b552b7c`); item 56 (your call 2026-12-06: tests may call same-project PRIVATE/PROTECTED methods and name `MAIN.x`) merged as fork #314 (`95fa9e7`), the toolkit re-pinned to it (toolkit #104); item 35 (a pointer or an address compared with a REAL, STRING, BOOL or other value is refused, it failed g++; NULL in EQ..LE/MAX/MIN/LIMIT too) merged as fork #316 (`cc3688b`); item 36 (library globals `Sqrt` and `Sqrt_` get distinct C++ names; an archive with a renamed global is format version 2, your call) merged as fork #318 (`1ab6320`); item 41 (a property getter calling a library base method, it failed g++) merged as fork #320 (`674c511`); item 42 (a method without a result, or an action, used as a value is refused, it failed g++) merged as fork #322 (`6cb8f1f`); item 43 (a call to a base's PRIVATE method, or a library block's PRIVATE/PROTECTED method, is refused, it failed g++) merged as fork #324 (`71de000`); item 44 (a library base method wins over a same-named user function in the check, as in the generated code) merged as fork #326 (`6701034`); item 45 (`MOVE` of an ARRAY into a scalar, or back, is refused, it failed g++) merged as fork #328 (`f3a4238`); item 46 (MIN/MAX/LIMIT of a wide unsigned beside a signed operand compare unsigned: now a warning, an error under --strict, a negative constant beside ULINT/LWORD refused) merged as fork #330 (`ed17749`); item 47 (a pointer from a call, property, `THIS` or arithmetic compared with a REAL, STRING or BOOL is refused, it failed g++) merged as fork #332 (`b0c0aa8`); item 48 (`THIS.rf.P` through a `REFERENCE TO` member reaches the bound FB, it failed g++) merged as fork #334 (`aeab7a6`); item 49 (two libraries' globals sharing one C++ name are refused, they failed g++) merged as fork #336 (`28a2e45`); item 50 (a TEST reaches a library global renamed in C++, it failed g++) merged as fork #338 (`0d4554c`); item 51 (uses of an inherited `REFERENCE TO`: a method or FB call, a VAR_IN_OUT argument, CONCAT, a library base's private VAR; they failed g++) merged as fork #340 (`db3798f`); item 52 (every access through a `REFERENCE TO` a shared global takes its lock; your call: `gr.a := gr.a + 1` stays two locked steps, documented) merged as fork #342 (`331f1b0`); item 55 (a signed and an unsigned integer compare by value and warn, an error under --strict, GT/EQ/… too; `EQ(UDINT#16#FFFFFFFF, -1)` is now FALSE) merged as fork #344 (`b93d8ba`); item 54 (a `REFERENCE TO` a subrange variable binds the variable, range-checked; it bound a copy or failed g++) merged as fork #346 (`6186c14`); item 58 (a comparison of `THIS` compares its address; it failed g++) merged as fork #348 (`2ba17a2`); item 57 (tests: a library PRIVATE/PROTECTED property refused, in production too, as an optional archive field, your call; `p.g`, unknown members and `arr[1].LPriv()` refused before g++) merged as fork #350 (`0bcef31`); item 53 (two tasks indexing shared globals by each other deadlocked; the index is now read before the target's lock) merged as fork #352 (`1f78879`); item 59 (a `REFERENCE TO` passed to a VAR_IN_OUT `REFERENCE TO` aliases it; a pointer or another FB type is refused; it failed g++) merged as fork #354 (`8e43b4a`); item 60 (a library's references to shared globals always take the lock, your call 2026-12-07; they reached them unlocked) merged as fork #356 (`2dc47ae`); item 61 (subrange `REF_TO`, references to an alias of a subrange, and library subranges by reference; they failed g++ or were refused) merged as fork #358 (`1f5fd60`); item 62 (`THIS` stored or selected builds as its address; comparing FB instances or ARRAYs is refused) merged as fork #360 (`5e3af63`); item 63 (a test reads and writes a CONFIGURATION global, the same instance the program uses; a test writing a CONSTANT is refused) merged as fork #362 (`7d209dd`); item 64 (an index calling a function that reaches another shared global is read before the lock; two tasks could deadlock) merged as fork #364 (`bad5e77`); item 65 (a REF= into a shared STRUCT global's reference field is bound in place under its lock) merged as fork #366 (`54cb8ab`); item 68 (a shared global given to a REFERENCE TO input is bound in place under its lock) merged as fork #368 (`6148df4`); item 66 (a reference or a mismatched pointer given to a POINTER TO in-out is refused) merged as fork #370 (`fee2626`); item 69 (a program's store into a library subrange variable is range-checked) merged as fork #372 (`50442b2`); item 70 (references to a plain alias and subrange reference arrays) merged as fork #374 (`a3436ba`); item 71 (selected addresses compared; FB instance and ARRAY operands refused) merged as fork #376 (`ed11ef7`); item 23 (diagnostic texts name the rule each site enforces) merged as fork #378 (`303fd77`); item 24 (the selection matrix baseline; mixed-type address selections into a POINTER TO input) merged as fork #380 (`d336680`); item 26 (REF_TO arithmetic refused, `pi := pp^` checked, `ADR(x) + n` in SEL builds) merged as fork #382 (`a9d9472`); item 27 (a selection of an inline ARRAY or a STRING pointer read through `^`) merged as fork #384 (`5baa4b9`); item 25 (a name that is both a variable and an enumerator warns; where an enumeration is expected in an initial value it is the enumerator) merged as fork #386 (`11f93e1`) after its first gate caught enum initial values that no longer built; item 28 (`REF(THIS^)` and THIS operands) merged as fork #388 (`8d576ad`); item 77 (fixes your 2026-12-07 report that a METHOD call on a VAR_IN_OUT FB fails g++; also a value into a REF_TO input refused, `rb = ADR(d)` builds) merged as fork #390 (`fd37884`); 72–87 and 29–31 fixed on branches; item 90 (your report: MOCK on a library FB instance now works — TON, CTU, user `.stlib` blocks, nested and extended — with normal builds byte-identical) merged as fork #392 (`38db1c6`); items 29–31 (REFERENCE TO outputs, REF_TO alias outputs, library method outputs checked) merged as fork #394 (`6e05be8`); item 74 (a STRUCT, FB or ARRAY argument an input does not convert to is refused) merged as fork #396 (`48ca0e0`); item 91 merged as fork #398 (`dde0463`); item 75 (a named ARRAY type in SEL/MUX judged by its shape) merged as fork #400 (`165f19c`); item 76 (pointer and REF_TO operators that fail g++ refused) merged as fork #402 (`556835e`); items 72–73 (accesses through a global's reference members take the right lock) merged as fork #404 (`4afdf28`); item 78 (REF_TO comparisons of unrelated targets refused, related ones build) merged as fork #406 (`08b0dba`); item 79 (the variable/enumerator clash rule covers globals, inherited members, library enumerations and CASE labels) merged as fork #408 (`8f7dcb4`); item 80 (stores into library subrange ARRAY fields range-checked) merged as fork #410 (`3f1a75f`); item 81 (references to a STRING or enumeration alias bind) merged as fork #412 (`0f77a52`); item 82 (FB inputs judged through library bases) merged as fork #414 (`c12493a`); item 83 (SEL/MUX ARRAY elements judged by STRING length and pointer target) merged as fork #416 (`1a368fc`); item 84 (address arithmetic stored into a POINTER TO or REF_TO judged as the plain-integer form) merged as fork #418 (`8f72c4a`); item 85's lock part (each REFERENCE TO member's target under its own lock, a binding read once per statement) merged as fork #420 (`3072266`), its comparison part (REF_TO comparisons of storage held alike build, the rest refused) as #422 (`b2073d7`); item 86 (`CONCAT(ar[i]^, 'k')` over an ARRAY OF REF_TO STRING builds) merged as fork #424 (`40c41fb`); item 87 (subranges start at their low bound; library ARRAY alias stores checked) merged as fork #426 (`fa5f84a`); item 88 (typing through `ar[i]^`) merged as fork #428 (`3ae32f0`); item 89 (subrange bounds past 2^53 and typed-literal bounds) merged as fork #430 (`4328629`); item 92 (two libraries' same-named POUs through namespaces) merged as fork #432 (`4be11a7`) after three reviews; item 98 added (a bare name two libraries declare warns as ambiguous and names the first `-L` library it takes, your call 2026-12-08); item 99 added (library global emission order fails g++ in three cases, found by item 97's review); item 93 (ANY/ANY_* inputs on user FUNCTIONs, the full descriptor a body reads) merged as fork #434 (`ea3e5fe`) after five reviews; items 100–102 added (a false refusal of a library member named like a renamed name, a library base found by load order, a dropped library alias default; found by the reviews, all predate them); item 97 (a library block's FB_init runs from a program; a program global reading a library global before its FB_init is refused) merged as fork #436 (`bd678e4`) after seven reviews; item 98 (a bare name two libraries declare warns as ambiguous, naming the library it takes) merged as fork #438 (`84da6f9`) after three reviews; item 95 (ANY inputs on FBs and METHODs, as TwinCAT) merged as fork #442 (`d491b1f`) after ten reviews; paused after item 100 at your request (2026-12-10), item 101 next; item 100 (a library block member named like a function two libraries declare was refused: a chunk's dependencies now leave out the names it declares) merged as fork #448 (`58713fd`) after a review and a recheck; item 99 (library global emission order: a global read by an earlier block's body, a program global reading a library global or naming a library block) merged as fork #446 (`52e851c`) after a review and a recheck; item 121 added (a STRUCT field default reading `lh.q` or a non-constant library global is accepted where a plain global is refused, and `lh.q` fails g++); item 96 (nothing writes a constant, your calls 2026-12-09) merged as fork #444 (`eb30d9f`) after six reviews; items 115–120 added (older constant and call gaps item 96's reviews found); paused before item 99 at your request (2026-12-09); item 114 added (an operator keyword used as a name is never checked); item 94 (arrays of arrays, as TwinCAT; refused under iec-3) merged as fork #440 (`4881fb4`) after seven reviews; items 107–113 added (older bugs item 95's reviews found: CONFIGURATION pointers and library enum values that fail g++, a missing race warning, positional-argument binding, test-file shapes that fail g++, long expressions overflowing the stack); items 104–106 added (older ARRAY bugs item 94's reviews found, two of them silent wrong values); item 103 added (a named `ARRAY[*]` element type fails g++, found by item 94); item 95 added (ANY inputs on FBs and METHODs, your call 2026-12-08); item 96 added (a non-CONSTANT VAR_EXTERNAL of a constant global is writable, found by item 93's review); item 97 added (a library block's FB_init never runs from a program, a silent wrong value, found by item 92's review; your call 2026-12-08: next, before 94; in progress); a reviewer pass now runs before each gate (your call 2026-12-08), item 93's ruling (your call 2026-12-08: a constant passed to an ANY input is refused, as TwinCAT); item 92 added (two libraries declaring one POU name, each used through its namespace, must build; needed by the library stub packs; user 2026-12-08); item 93 added (ANY / ANY_* as a declared input type, for the stub packs; decided: the full descriptor a body can read); item 88 (typing through `ar[i]^`) fixed on a branch; item 94 added (arrays of arrays, `ARRAY OF ARRAY OF INT`, as TwinCAT accepts; user 2026-12-08); the toolkit takes these fixes in one re-pin when the queue empties (your call 2026-12-08); item 91 (a user library declaring a block a bundled library also declares, such as `MC_Power`, fails g++) merged as fork #398 — your calls 2026-12-08: the user's library wins over a built-in one, with a warning; two non-built-in libraries declaring one name, such as yours and OSCAT, is an error naming both; items 79–84 (the known gaps items 25, 26/76, 69, 70, 74 and 75 left) scheduled at your call 2026-12-07 (your calls 2026-12-07: mixed-type addresses into a POINTER TO input are accepted; a name that is both a variable and an enumerator warns, an error when strict; REF_TO comparisons of different types stored alike, such as DWORD and UDINT, are refused); item 57 decided (your call 2026-12-07: archives record property visibility as an optional field, no format bump) (your call 2026-12-06: a UDINT/DINT comparison compares by value and warns; ULINT/LWORD beside a signed operand too); item 52 decided (your call: lost updates on `gr.a := gr.a + 1` stay, documented); next 60–71, then 23–31; item 71 added (address and instance operands item 62 left); items 69 and 70 added (a program's store into a library subrange is unchecked; array-of-reference and plain-alias references item 61 left); item 68 added (a shared STRUCT global passed straight to a REFERENCE TO input fails g++); items 65–67 added (a REF= on a shared global struct's reference field fails g++; a POINTER TO in-out given a reference copies the value; a possibly spurious REF= warning); item 64 added (a user FUNCTION index can still nest two locks); item 63 added (a test cannot name a CONFIGURATION global); item 62 added (`THIS` and FB-instance operands item 58 left); item 61 added (subrange references item 54 left); items 59 and 60 added (a VAR_IN_OUT REFERENCE TO given a reference fails g++; a library on its own does not lock its local references); item 58 added (`THIS` compared with anything fails g++); item 57 added (test-mode gaps item 56 left); item 56 added (your call 2026-12-06: test mode may call same-project PRIVATE/PROTECTED methods, which failed g++, and name a program's members as `MAIN.x`, one instance whose state carries across tests like globals; library ones stay refused); items 39 and 40 (your call 2026-12-06: accesses through a `REFERENCE TO` a shared global take that global's lock; an unbound one faults with its name) merged as fork #306 (`e353954`); items 45–48 added (`MOVE` of an ARRAY into a scalar fails g++; MIN/MAX of a ULINT beside a signed operand compare unsigned; a pointer from a call compared with a REAL; `THIS.rf.P` through a reference); items 41–44 added (library base method calls the checker or g++ mishandles); items 39–40 added (a reference global bound to a shared global bypasses its lock; an unbound REFERENCE TO INT global's fault names nothing); items 36–38 added (library globals sharing a C++ name; a property write through an inherited reference; a library base member beside a same-named global); items 32–35 added (a scalar hint for an array assignment; `xw - ADR(y)` refused; `xw * 2`/`MOD`/`10 - xw` typed INT; pointer comparisons beside REAL/STRING); items 28–31 added (`THIS^` operands, REFERENCE TO outputs failing g++, REF_TO alias outputs refused, library FB method outputs unchecked); items 23–27 added (other shared texts, the matrix's 132-per-mode baseline, an enum initial value on a shared line, pointer arithmetic gaps, selection limits); items 13–16 added (an undeclared `__XWORD_TO_LWORD` hint; the 64-bit guard misses expressions; a TEARDOWN fault hides the body's; two FUNCTIONs sharing a C++ name); items 17–22 added by item 5 (library properties through library bases, CONFIGURATION references, a library METHOD vs a global reference, a fault naming the C++ name, `REF=` in a declaration, a C++17 warning) |
| 32 | S21 | S20's follow-ups in the fork (user, 2026-12-12; detail in [docs/fork-followups.md](docs/fork-followups.md) "S21"): the 29 items S20 left open, 107–135, numbers kept, and 136–141 added since (TwinCAT's parameter names on standard blocks and functions, library interface order, an enumeration value hiding a TYPE, types pointing at each other, shared ARRAY locks and index order, pointer elements bound to in-outs). First the wrong values and two regressions: a library STRUCT pointing to one that holds a block fails g++ (122, reported by the toolkit session), an index on a CONFIGURATION pointer is dropped (107), a library FUNCTION pulling a block ahead of one it holds (135), lost ARRAY and test-variable defaults (123), other silent wrong values (124, 125, 115, 110); then forms that fail only in g++, valid code refused, test files, and message wording | S20 | ~5–9 d (my sizing, from S20's last items) | — | 2026-12-12 | 2026-12-21 | **In progress** since 2026-12-12 — item 122 merged as fork #463 (`9c01aa22`; existing library archives need no rebuild) and 107 as #464 (`1bf32529`), 141 in work; item 131 (what an `ANY` input takes) is scoped by the user's XAE check and run-time measurements |
| 24 | R21 | Test Explorer output and Source Control ST diffs (user, 2026-12-06): (1) a test run recorded nothing for VS Code's Test Results panel ("The test run did not record any output": the text went to the output channel only) — each line now also goes to the run, plus one line per test with its duration or failure and a closing summary; (2) a TwinCAT object's Source Control diff failed ("The editor could not be opened": the git extension reads `git show --textconv` and the R19 filter's command named a removed build) or showed XML — the diff tab VS Code opens is replaced with the ST diff of the same two versions (Changes: index ↔ working tree, Staged Changes: HEAD ↔ index), setting `tcToolkit.git.stDiffInSourceControl` (on by default); an enabled repository's filter command is re-pointed at the running build at startup | R20 | ~0.5 d (my sizing) | — | 2026-12-06 | 2026-12-06 | **Done** 2026-12-06 — PR #102; manual check of the three diff kinds owed by the user |
| 25 | R22 | Website on GitHub Pages (user, 2026-12-07): a landing page (hero with a VS Code demo recorded in code-server: snippet, completion, going online; features; unit tests and ST Git diffs; AI agents; getting started; LinkedIn link) and a Docs section rendered from `docs/user-guide.md`, README's Install and CHANGELOG on every deploy, instead of a GitHub Wiki (user's ask was a wiki; the docs cannot drift from the guide). Deployed by `.github/workflows/pages.yml` on pushes to `main`; needs Settings > Pages > Source: GitHub Actions once (user) | R21 | ~0.5 d (my sizing) | — | 2026-12-07 | 2026-12-07 | **Done** 2026-12-07 — PR #107 into `dev`; `dev` merged into `main` without a release the same day (user) to publish it |
| 26 | R23 | Library stub packs in unit test runs (user, 2026-12-08): a test run loads, with `-L`, a compiled stub `.stlib` for each library the `.plcproj` references (types and blocks with empty bodies, named as the public documentation names them), downloaded once from the public `tc-toolkit-stubs` releases into `~/.tc-toolkit/library-stubs` and checked by SHA-256; settings `tcToolkit.tests.libraryStubs` (`download`/`off`) and `tcToolkit.tests.libraryStubsFolder`. Only referenced packs are passed (the compiler builds every `.stlib` on `-L` into each test). Build keeps its exact local library declarations (R3.4): a stub leaves out a pin whose type it lacks, which in a check would flag correct code. The PLC Libraries view shows a pack's definitions, marked stub, for a library with no local data (user, 2026-12-08) | R22 | ~1 d (my sizing) | — | 2026-12-08 | 2026-12-08 | **Done** 2026-12-08 · PR [#124](https://github.com/AbuShaqra/tc-toolkit/pull/124) |
| 27 | R24 | Library tools for AI agents (user, 2026-12-08): a "PLC libraries" tool group in the MCP server, read from the cached stub packs (R23) and offline: `list_libraries` (by category or keyword: name, category, one-line description, dependencies), `find_library_symbol` (which library, folder — DUT, GVL, ITF, POU — and kind), `get_library` (description and contents by folder), `get_library_symbol` (the full declaration with pins, types and defaults) and `suggest_libraries` (ranks libraries for a task and marks each as already referenced by the `.plcproj` or to be added in XAE's Library Manager). The names avoid the existing `find_symbol`, which searches the project's own code. Each pack gains a `<Lib>.docs.json` beside its `.stlib`, listed in the index with its SHA-256: a one-line library description in our own words, and per symbol its folder, declaration, one-line summary and a link to the public documentation (never the documentation's own text). TwinCAT 3 packs only; every result is marked as a stub declaration. Free. Waits for the stubs release that adds the remaining libraries and the docs files | R23 | ~3–4 d (my sizing) | — | 2026-12-11 | 2026-12-11 | **Done** 2026-12-11 — PR #138; pack release v0.4.0 ships 93 `<Lib>.docs.json` files; independent review and recheck, every finding fixed |
| 28 | R25 | Add library references and install libraries (user 2026-12-08): "Add Library Reference…" in PLC Libraries lists the installed libraries the project does not reference yet and writes a `*` placeholder into the `.plcproj` as XAE's own Add library does (byte-for-byte otherwise, a version can be pinned); MCP `add_library_reference` adds installed libraries only, and `suggest_libraries` marks each library referenced, installed or not installed. On 4026, a missing library's `tcpkg install` command is shown and confirmed, then run by the user (agents only suggest it; XAE closed; credentials stay in the user's `tcpkg` setup) | R24 | ~3–4.5 d (my sizing; phases ~2–3 d + ~1–1.5 d) | — | 2026-12-11 | 2026-12-14 | **Done** 2026-12-11 — PR [#140](https://github.com/AbuShaqra/tc-toolkit/pull/140) (phase 1: installed-library discovery, "Add Library Reference…", MCP `add_library_reference`, both-store auto-detection, installed marking) and PR [#143](https://github.com/AbuShaqra/tc-toolkit/pull/143) (phase 2: *Install Library…* — docs `package` or a read-only `tcpkg list --as-json` picker, modal confirm, elevated install, atomic marker, store re-read + *Add Reference…*; the MCP prints the command only). Independent review + recheck each; 168/168 FULL. CLI confirmed on the user's laptop (TcPkg 2.6.37 — `install <packages>...`, `-y`/`--no-prompt`, `list -i`; default install args `["-y"]`). Stub packs 0.5.0 (2026-12-12) name the package for 88 of 90 libraries. Remaining: the Windows hand check; [spec](docs/superpowers/specs/2026-12-08-r25-library-references-design.md) |
| 29 | R26 | Library definitions in completion and the syntax check (user, 2026-12-12): the libraries a project references complete after their namespace and without it, with members and call parameters, and their names are known to the syntax check, also on a machine without them (from their stub packs; real definitions win, and a stub never causes an error) | R23 | ~0.5 d (my sizing) | — | 2026-12-12 | 2026-12-12 | **Done** 2026-12-12 — PR [#147](https://github.com/AbuShaqra/tc-toolkit/pull/147) |
| 30 | R27 | The library version a stub pack describes (user, 2026-12-12): each pack in the stub index names the installed library version its declarations were compared with; the PLC Libraries view, the agents' library tools and the test-run notes show it where the project pins another version | R23 | ~0.5 d (my sizing) | — | 2026-12-12 | 2026-12-12 | **Done** 2026-12-12 — PR [#149](https://github.com/AbuShaqra/tc-toolkit/pull/149); shown once stub packs that carry the version are released |
| 31 | R28 | Installed libraries without a stub pack (user, 2026-12-12): a library installed on the PC, from any vendor, completes and passes the syntax check from TwinCAT's own contents list, with no export, build or stub pack; names only, so parameters still need *Update Library Definitions* or a stub pack | R26 | ~0.5 d (my sizing) | — | 2026-12-12 | 2026-12-12 | **Done** 2026-12-12 — PR [#150](https://github.com/AbuShaqra/tc-toolkit/pull/150) |
| 10 | S8 | Flip the no-flag default to the strict dialect, in its own release | 0.5 d | ~20 min | 2026-12-01 | 2026-12-01 | **On hold until S12** (user, 2026-11-15): the default moves to `iec-4` once that dialect exists, not to `iec-3`; until then a build with no flag stays as lenient as today. The toolkit passes `--dialect-file`, so it is unaffected |
| 11 | S9 | Raw memory layout in the runtime: a variable is just its value, STRING a NUL-terminated `char[N+1]`, forcing in a bounded table | 4 d (3–5) | ~2.5 h | 2026-11-10 | 2026-11-10 | **Done** 2026-11-10 — fork #58–#64, release F |
| 12 | S10 | Vendor types and forms for the `twincat3` and `codesys3` profiles | 3 d | ~1.5 h | 2026-11-12 | 2026-11-13 | **Done** 2026-11-13 — fork #144–#148, #154–#155, release M |
| 13 | S12 | A new built-in `iec-4` dialect (IEC 61131-3 Ed. 4, 2025): properties with `PROPERTY_GET`/`PROPERTY_SET` (default PROTECTED), `USTRING`/`UCHAR` (UTF-8) with `LEN_MAX`/`LEN_CODE_UNIT`, `${…}` character codes, string/byte-array conversions, new and changed conversions, `ASSERT`, mutexes and semaphores; IL, octal literals and untyped TRUNC removed, BCD deprecated; also decides C6 (override without `OVERRIDE`, from S7) | 9 d | ~5 h | 2026-11-24 | 2026-11-28 | **Waiting for the standard text** (user will send the full Ed. 4 document; the list so far is from a published comparison that calls itself a selection). Decided 2026-11-15: after S7, does not hold the Marketplace release |

**Why this order.**
1. **R3.1 (spike) first:** the STruC++ work is the largest unknown. The spike needs no decisions, and what
   the compiler rejects on the sample decides the size of R3.2–R3.3 while other work proceeds.
2. **R4 before R2:** R2 adds an empty state and a create flow to the Objects tree, and R4 rebuilds the
   Objects tree's model. Doing R4 first means R2 is written once, against the new model.
3. **R2, then R3.2–R3.3 once S2 is merged:** R2 needs its templates made and proven in XAE on the user's machine, the same
   session R4's dev-host gate needs. S2 (fork lane) comes before R3.2 because a check command that flags correct code is
   worse than none (decided 2026-11-09); R3.2–R3.3 then build on a compiler that accepts the sample.
4. **R6–R9 after R3:** the former backlog, scheduled 2026-11-09, followed R3.4; all four merged with R3.3–R3.4 in PR #33.
5. **R3.5, then R12:** R3.5 brings the compiler's conditional pragmas to Compile Project; R12 then stops the
   language server's own diagnostics from flagging valid code inside `{IF}` branches (user, 2026-11-11).
6. **Publishing (R11) last:** no Marketplace release until the toolkit lane and the fork lane are both finished
   (user, 2026-11-10); S12 does not hold it (user, 2026-11-15).

### R4 — Objects-tree model (deepening roadmap P7)

**Goal.** Give the Objects view (now *PLC Objects*) a real, VS Code-free node model, so the tree provider becomes a thin
adapter. The last open phase of the deepening roadmap
(the deepening plan, deleted as finished; in git history at `c021eaa`, "Phase 7 — Candidate 05").

**Plan.** Create `src/objectsTreeModel.js`: a node graph with parent links, children and stable ids. It also
takes over the "fewer than two projects → flat tree" rule, which today sits in the LSP-ownership module
`src/lsp/projectMap.js`. `src/treeDataProvider.js` then answers `getParent` from `node.parent` and
`getChildren` from `node.children`. `test/test_tree_reveal.js` stops patching module resolution, because the
model needs no `vscode` stub. New harness: `test/test_objects_tree_model.js`.

**Done when.** `getParent` does no linear scans and builds no sibling nodes; `contextValue` and id are set in
one place; the suite and typecheck pass; and **`node test/devhost/run.js` passes on the user's Windows
machine**. That gate is mandatory: reveal ancestry and tab identity are exactly what this changes, and
headless gates missed the 0.6.0 duplicate-tab regression in this area.

### R2 — TC Toolkit sidebar, start page, and creating a new project

**Goal.** The extension gets its own icon in the Activity Bar. It opens a sidebar (named TC Toolkit since PR #33), and from there a user
with no TwinCAT project in the workspace (or an empty folder) can create one without opening TwinCAT XAE first.

**Sidebar and start page (user's ask 2026-11-09; decided that day by card):**
- **Views:** a new Activity Bar container (`viewsContainers.activitybar`, own monochrome icon; named **TC Toolkit**
  since PR #33) holds a **Start** view plus the **PLC Objects** and **PLC Libraries** views (shipped as "TwinCAT
  Objects" / "TwinCAT Libraries", renamed in PR #33), which *move out of the Explorer*
  (users can still drag them back). References stays in the panel.
- **Form:** sidebar **and** full page. The Start view shows compact native buttons (`viewsWelcome`, offline);
  **Open Start Page** opens a full page in an editor tab (a webview) with the create-project form and the rest.
- **Start page options:** *Create new project* (version 3.1.4024 or 3.1.4026, name, location); *Open existing
  project* (a solution or folder, plus recently opened TwinCAT solutions); *Project actions* (Generate ST for all
  or chosen projects, Update Library Definitions, and *Compile Project* since R3.2); *Help and links*
  (getting started, the roadmap page, release notes, report an issue); *Settings* (the extension's settings).
- **Command Palette:** every action is also a command (`TC Toolkit: Create New Project`, `TC Toolkit: Open Start Page`, …;
  the category was `TwinCAT` until PR #33).
- **Size:** R2 grows from 6 d to about 8.5 d (~6 h of session); the sidebar and start page are the extra 2.5 d.

**Key constraint (from earlier work).** A TwinCAT solution is `.sln` → `.tsproj` → `.plcproj`, and only XAE
has ever written a skeleton that XAE accepts: hand-written ones were refused, and the on-disk template is a
67-byte stub that XAE expands at insertion time (see `docs/handoff-findings.md`, "`sample/` is GROUND TRUTH").
Two ways around it:

- **(a) Template from an XAE-made skeleton** — ship a skeleton XAE produced (as `sample/` was made), and on
  create copy it, rename it and regenerate every identity GUID. Works offline, on any OS, without TwinCAT
  installed. Must be proven to open and build in XAE before it ships.
- **(b) Drive XAE** — automate XAE as `scripts/Create sample PLC project/build-sample-solution.ps1` already
  does. Always valid output, but Windows-only and needs TwinCAT installed.

**Decisions (settled 2026-11-09).**
1. **Approach:** (a) the template, with (b) XAE automation offered as well where TwinCAT is installed.
2. **Scope:** a new solution only (`.sln` → `.tsproj` → `.plcproj`) in an empty or project-less folder.
   Adding a PLC project to an existing solution is out of scope.
3. **TwinCAT version:** both 3.1.4026 and 3.1.4024, the user picks. The 4026 skeleton comes from the one
   XAE 3.1.4026.22 wrote for `sample/`; the 4024 skeleton must be produced by a 4024 XAE on the user's
   machine. Each template is proven to open and build in its own XAE version.
4. **Starter content:** `PROGRAM MAIN`, the `PlcTask` that calls it, and an empty GVL.

**Status (2026-11-10):** merged as PR #31 (`e5310ae`, 2026-11-10 20:51 UTC); both templates proven in XAE
3.1.4024/3.1.4026 by the user; dev-host green. Container and views renamed TC Toolkit / PLC Objects / PLC Libraries
in PR #33. Templates: `scripts/build-project-templates.js` → `resources/templates/tc3.1.4024/`, `tc3.1.4026/`
(inventory in DEVELOPMENT.md "Project templates").
- **TODO — phase 2:** decision 1's XAE automation — *Create New Project* drives XAE (as
  `scripts/Create sample PLC project/build-sample-solution.ps1` does) where TwinCAT is installed. Not
  started; listed in the Backlog.

### R3.5 — Compile Project: compiler at release I, conditional pragmas, `.plcproj` compiler defines

**Status:** merged 2026-11-11 23:55 UTC as [PR #35](https://github.com/AbuShaqra/tc-toolkit/pull/35)
(`791fc3a`), see Done.

**What it does.** Re-vendors the bundled compiler at fork `eb52d2c` (release I plus #118 and #119, S11b) and turns on S11's `conditional_pragmas` in
`resources/dialects/twincat3.json`. Compile Project reads `<CompilerDefines>` from each `.plcproj` (case kept; MSBuild
semantics: the last assignment wins, `$(CompilerDefines)` and `$(Prop)` are expanded) and passes them with `--pragma-define NAME[=VALUE]`:
values exact, numbers too, never a global constant, seen by `project_defined()`. `<CompilerDefines>` inside a
`<Compile Include>` item are passed with `--file-define <unit>=NAME[=VALUE]` on the check unit built from that object;
an item with no unit gets a note. Conditions on property groups, item groups and items are evaluated for `Debug|TwinCAT RT (x64)` (user decision, 2026-11-11). Notes go to a
"TC Toolkit Compile" output channel.

**S11b folded in (2026-11-11).** S11b merged in the fork as #119, so its toolkit follow-up is part of this PR instead
of a separate item; the earlier name-only passing of numeric values and the "per-object defines not applied" note are
gone.

### R12 — `{IF}`-aware diagnostics in the language server (decided 2026-11-11)

**Goal.** The language server's own diagnostics stop flagging valid code inside `{IF}` / `{ELSIF}` / `{ELSE}` /
`{END_IF}` groups — a different block head per branch, a declaration whose type differs per branch, a name declared
only in a branch — without losing diagnostics on code outside groups. Scheduled by the user to follow PR #35
(merged 2026-11-11 23:55 UTC); started 2026-11-11 23:57 UTC. Must hold the `sample/` diagnostics gate at zero.

**Design (decided 2026-11-11, from two reviewed designs).** The LSP never evaluates a define: every branch
combination counts as possible. Block errors are kept only when every branch selection has them (cap 64 per
segment; an unbalanced segment reports nothing); semantic diagnostics inside a group's statement are dropped; a
name whose type differs per branch resolves to unknown; a conditional VAR header or POU head makes the parameter set
or the inheritance chain unknown. A unit with no directive keeps the old output byte for byte. Details:
DEVELOPMENT.md "Conditional pragmas in the language server (R12)".

**Status:** merged 2026-11-12 10:56 UTC as [PR #36](https://github.com/AbuShaqra/tc-toolkit/pull/36)
(`02f2b96`) after the user's Windows checks; new `src/lsp/conditionals.js` and `test/test_conditional_pragmas.js`.

### R11 — Publish to the VS Code Marketplace (user's ask 2026-11-09)

**Goal.** The extension installs from the VS Code Marketplace (and Open VSX, for VSCodium, Cursor and similar),
starting with the first release that carries R2's TC Toolkit sidebar.

**The user's part (one-off, ~15 min):** accounts on both marketplaces were created 2026-11-09 and the publisher ID is
`a-abushaqra`, matching `package.json` (confirmed by the user). Remaining: either upload the release VSIX by
hand, or add an Azure DevOps token with the *Marketplace → Manage* scope as the repo secret `VSCE_PAT` (and an Open VSX token as
`OVSX_PAT`). The publisher profile's "About" text was drafted 2026-11-09.

**Licence:** switched to **AGPL-3.0-or-later** on 2026-11-09 (user's call); the first marketplace release is the
first under it, and the CHANGELOG says so. **Our part (~1 h):** `CHANGELOG.md` (exists since v0.11.0); real `categories` / `keywords` / `homepage` / `bugs`; drop `--skip-license`
from the package commands; a "not affiliated with Beckhoff" line in the README (TwinCAT is their trademark);
README images HTTPS and not SVG; optional `"preview": true` until v1.0; a publish step in `release.yml` that runs
only when the secret exists. **Done in PR #33:** the bundled compiler ships with its GPL licence, runtime exception
and source link (`resources/compiler/`).

### R16 — MCP server (user's ask 2026-12-01; design approved 2026-12-01)

**Goal.** Ship an MCP server inside the VSIX so any coding agent (Claude Code, Cursor, Copilot agent mode, Codex,
Claude Desktop) works on a TwinCAT 3 PLC project through the toolkit's own engine, never by hand-editing the XML.
**Design:** [docs/superpowers/specs/2026-12-01-mcp-server-design.md](docs/superpowers/specs/2026-12-01-mcp-server-design.md).
**User decisions (2026-12-01):** a standalone stdio server over a VS Code-free core shared with the extension
(approach A); agent writes refused on files with unsaved or pending edits; agent deletes permanent (recovery
through git). Review amendments folded in the same day: a defined stale-state rule (process id + heartbeat),
pending edits kept as a conflict after an external write, `xae_build` gated by `tcToolkit.mcp.allowXaeBuild`,
the Copilot contribution point, the protocol minimum, and the settings source named in results. Also
2026-12-01: `write_object` requires the version `read_object` printed; pending edits in blocks an outside change
left untouched are re-applied silently (only overlapping blocks are a conflict).
**Phases (each a PR into `dev`):** 1 core extraction (no behaviour change); 1b the three diagnostics false alarms
(Backlog); 2 server + read-only tools; 3 write tools, conflict handling, editor reload; 4 compile and XAE build
tools; 5 launcher, Connect command, Copilot registration, project and guide installers; 6 docs.

### R17 — XAE build confirmation in the VS Code window (user's ask 2026-12-02; design approved 2026-12-02)

**Why.** `xae_build` asks the user through MCP elicitation, but Claude Code's VS Code chat panel advertises
elicitation and declines every form without showing it (Claude Code changelog 2.1.333). Three builds came back
`declined` on 2026-12-02 with no prompt seen; the only way to build was to turn the confirmation off.
**Design:** [docs/superpowers/specs/2026-12-02-xae-confirm-in-vscode-design.md](docs/superpowers/specs/2026-12-02-xae-confirm-in-vscode-design.md).
**User decisions (2026-12-02):** the extension asks in the user's VS Code window (not only the client's form);
a modal dialog, not a notification; request and answer files in the shared folder (approach A), not a socket.
**User decision (2026-12-02, after the build):** TC Toolkit activates in any folder holding a `.plcproj`
(`workspaceContains`), so every such window can answer. **My calls (approved with the design):** once a window was chosen the server never builds unasked; a window
acknowledges a request at once so a queued one does not time out; every window in a trusted workspace takes part.

### S2 — STruC++ fork: close the gaps the spike found

**Plan:** `docs/s2-strucpp-fork-plan.md` (deleted as finished; in git history at `c021eaa`) — the R3.1 spike, a first S2 design and
the user's compiler findings document merged and checked against the IEC 61131-3 Ed. 3 text (clause numbers
and paraphrase only; the copy used is licensed to another party, so no text is reproduced).

**Decided 2026-11-09:** all 13 steps plus step 1b (about 22.5 d), one PR each into the fork's `development`; `iec` means Ed. 3, and the built-in profile is renamed `iec-3` with no `iec` alias (so an `iec-4` can be added later; `iec` is refused with an error naming `iec-3`);
standard forms always on (a wrongly refused standard construct is a defect fix), vendor forms behind new
vendor-neutral features that no profile enables by default (`self_caret`, `property`, `postfix_enum_base`,
`named_global_lists`, `struct_extends`, `union`, `fb_init`); chained comparisons follow Annex A;
`--check --json`.

**Order:** 1 lexer positions + `--check --json` → 1b `iec-3` profile id (no alias) → 2 pragmas (R3.2 can use the check from here) → 3 `SUPER.` /
`self_caret` → 4 member-chain calls → 5 interface variables → 6 interface properties (standard gaps closed,
11 d) → 7 chained comparisons → 8 postfix enum base → 9 named global lists → 10 struct inheritance → 11–12
UNION → 13 FB_init (the sample compiles with no workarounds).

**After S2** the fork lane runs S3a–S8 (rows above). S3a comes before the toolkit's R3.2, because it removes errors
the compiler puts on correct code. **Not estimable yet:** a strict-mode policy for vendor profiles (a decision
first), an Ed. 4 profile (needs a full Ed. 4 read), the rest of the vendor-feature catalogue (explicitly not a plan).

**S3b's list: closed** (2026-11-12). Everything on it merged (fork #30–#130 without #48, #58–#64 and #116), the last
item F4 as #130 (`c1faca7`), cut as release K; batch 5 skipped D6 (already works) and kept D7 refused (user).

**How these were estimated (2026-11-09):** the planned days are my sizing from the lists above, not measured; the
re-measured column applies the velocity below (about 30 min per planned day for fork work, ~45 min for toolkit work),
and the calendar assumes about 4 hours of session per working day, weekends off.

### R3 — Compile TwinCAT projects with STruC++

**Goal.** Compile a TwinCAT project from the extension with the IEC 61131-3 compiler STruC++ (fork:
`AbuShaqra/STruCpp`), selecting the TwinCAT dialect, and show the compiler's errors in the editor panes.

**What exists.**
- The fork (v0.7.0) has **dialect profiles**: JSON files selected with `--dialect`, `--dialect-file` or
  `--dialect-path` (`src/dialect.ts`, `docs/DIALECTS.md`). Profile features today: `program_methods`,
  `pointer_to`, `reference_to`, `ref_assign`.
- The TwinCAT 3 dialect profile is vendored in this repo as `resources/dialects/twincat3.json` (profile id
  `twincat3`, extends `iec-3` (the fork renamed `iec` to `iec-3`, S2 step 1b), enables all four features above). It is passed to the compiler with
  `--dialect-file`.
- The toolkit already turns TwinCAT XML into one ST compilation unit per object with a line map back to each
  pane (`src/stConverter.js`, the live path) — the compiler's input, and the route for mapping its errors back.

**Constraints to respect.**
- **Licence:** STruC++ is GPL-3.0-only (with a runtime-library exception for compiled programs); this
  extension is AGPL-3.0-or-later (since PR #31). Keep the compiler a separate program the extension runs as a process — never
  `require()` it into the extension — and ship its licence and source reference with any bundled copy.
- **Runtime:** STruC++ needs Node ≥ 22; the extension supports VS Code ≥ 1.67, whose bundled Node is older.
- **Offline:** the extension must work offline, so a bundled compiler (the fork's `npm run build:bundle`, shipped
  as `resources/compiler/compiler.cjs` since PR #33) fits better than a download on first use.
- Turning the generated C++ into a binary needs `g++`; checking and generating C++ does not.

**Phases** (scheduled separately in the table above).
1. **R3.1 Spike** — run the `sample/` project's ST through the STruC++ CLI with `resources/dialects/twincat3.json`, under the
   TwinCAT dialect; list every construct it rejects. This sizes the rest.
2. **R3.2 Check command** (full scope, 7 d, decided 2026-11-09; after fork item S2) — a line-preserving *check* emitter in
   the converter (members before the POU body, pragmas blanked, IEC enum base type), a raw-based unit (export
   mode rewrites `REFERENCE TO`/`REF=` and must not be checked), check-only output, and a *Compile Project* command (TC Toolkit: Compile Project) that converts the project, runs the compiler as a
   full semantic check and maps its errors to the right component and pane (VS Code Problems + pane markers).
3. **R3.3 Packaging** — bundle the compiler, find a Node ≥ 22, ship the licence files, add settings (Node
   path, dialect file) and documentation.

**Decisions (settled 2026-11-09).**
1. **Output:** check only — errors in the panes, no files written, no `g++` needed. Generated C++ or a built
   program can be added later as a new roadmap item.
2. **Compiler source:** bundled in the VSIX as `resources/compiler/compiler.cjs` (built from the fork's bundle), with
   COPYING and SOURCE.md, run as a separate process.
3. **Node ≥ 22:** found on the user's machine (`PATH`, or a setting that names it). When none is found, the
   command explains what is missing and how to fix it. `engines.vscode` stays at `^1.67`.

## Backlog (not scheduled)

No estimates on purpose. Older reasons and numbers stay in [docs/handoff-findings.md](docs/handoff-findings.md)
"Deferred work".

**Toolkit**
- **Library tools, follow-up (R24):** once packs carry one-line summaries, PLC Libraries can show them as tooltips.
- **Installed libraries, follow-ups (R28 review):** a project block and a library block of the same name: `f : Lib.FB_X; f.LibOnly()` is wrongly reported as "not a member"; an instance of a project block that extends a library block does not offer the inherited members; the enum values and constants of a library installed only as `.compiled-library-v3` are not known without their type.
- **Stub packs, follow-ups (R27 review):** the agents' `run_tests` leaves out the notes of a test run (stub versions, failed downloads) that the Test Explorer output shows; a malformed `dependencies` entry in the stub index can stop the library tools.
- **Library completion, follow-ups (R26 review):** member completion for library types in `.test.st` files; parameters for `arr[1](` on an array of library blocks; fields for `x : Lib.ST_X := (`; `x.stX.` when `x` has a type written with its namespace.
- **Stub packs, follow-ups (R23):** the PLC Libraries view does not list a pack's global constants (the pack does not record their GVL); it could show each library's mock category once packs carry it. Two libraries that declare one name load together since the compiler re-pin of 2026-12-12; the packs that keep both copies, and the three blocks with `ANY` parameters, come with the next stub release.
- **`__QUERYINTERFACE` / `__QUERYPOINTER` refusals not flagged (user's XAE probe, 2026-12-02):** the language
  checks report 0 findings where XAE refuses: a source interface not extending `__SYSTEM.IQueryInterface` (C0239) and
  a `__QUERYPOINTER` destination that is `PVOID` or not a pointer (C0241). The compile check gains them with fork S18 H;
  the language server needs its own check (conservative: only when both types resolve).
- **`diagnostics` misplaces a property accessor's declaration (found in R16 phase 4 review):** a problem in a GET
  accessor's VAR block is reported one line low and its variable as "not declared" (`compile` places it right), so
  the language server parses an accessor's declarations as statements.
- **MCP discovery under a broad implicit root (R16 follow-up):** the implicit-root *check* is bounded, but once a
  working directory passes it (e.g. a large `~/src` with a `.plcproj` within 6 levels) project discovery walks
  that whole tree, again each 30 s cache window. Paths stay confined; cost only. `--root` avoids it.
- **`TC_EVENTS` from the `.tmc`:** R16 phase 1b silences `TC_EVENTS` / `TC_EVENT_CLASSES` (never flagged, members unchecked)
  rather than resolving them; resolving needs one real `.tmc` export that contains Event Logger classes. Library
  (`.tmc`) enum values are always accepted unprefixed, since the `.tmc` does not reliably mark `qualified_only`.
- **Windows checks owed (v0.11.0):** the Start/Stop PLC toggle, the ADS DLL path settings and the new editor header;
  a run of `test-activation-target.ps1` plus one real stale-target refusal (`b5b2544`); the NetId-trust PowerShell test script (`c95d52b`).
- **Start/Stop in an Error/Exception state:** offer Start or Stop there (disabled today)? The user decides.
- **A confirmed user-mode NetId could be a remote system's** (found 2026-11-16): the ADS confirmation trusts a stale file
  NetId if another system answers at it through a route. Unlikely; a check against the router's route list would close it.
- **Newer elementary types in library declarations** (found by the release N pin): `src/libraryDecls.js` ELEMENTARY lacks
  LTIME, LDATE, LTOD, LDT, CHAR, WCHAR, PVOID, XINT, UXINT, XWORD, __XINT, __UXINT, so library declarations using them are
  left out. Needs the "no usable declaration" fixtures moved to a type still refused (ANY, HRESULT).
- **R14 phase 2** (each needs a Windows probe): remote targets (routes), build one project of a multi-project solution,
  and the Build-pane line numbering inside methods/actions ("approximate" today). The boot project shipped with R15.
- **R2 phase 2: Create New Project through XAE** where TwinCAT is installed (as
  `scripts/Create sample PLC project/build-sample-solution.ps1` does); the XAE Shell path settings it needs exist. Not started.
- **Double-click on a Problems row** opens a `.TcPOU` without jumping (VS Code gives a custom editor no position); the code
  link jumps. Look for a supported way, else say so in the README.
- **R12b informational branch state:** evaluate the `.plcproj` defines in the language server for a hover on `{IF}` and
  greying of inactive branches; never for diagnostics. **Open decision (user):** Debug configuration only, or only where all configurations agree.
- **R12 follow-ups:** Go to Definition on a name declared in several `{IF}` branches returns only the first (needs array
  results from `mapDefinition`); optionally one merged completion item per such name; a conditional POU and
  `<CompilerDefines>` in TcToolkitSample2 once the user has built it in XAE.
- **Find References across a shared interface's sibling implementors** (R7's rename family covers rename only).
- **F2 rename from a call site in the editor panes** (works only in the PLC Objects tree today).
- **Indexing progress "3 of 8 projects"** in the status bar (needs a server → host progress notification).
- **Measure indexing speed on Windows** on a real multi-project workspace with `scripts/measure-indexing.js` (cold
  startup, ~20 s for 8 projects, is still projected).
- **On the user's Windows machine (~1 h):** Libraries-view scoping, library member expansion, squiggle rendering, peek
  dismissal over the real bridge.
- **Open question: pragma hover** — syntax forms, or only the name and the Infosys link? The user decides.
- **Deprecated `twincat.*` setting stand-ins** (PR #34): decide in which release they and `src/settingsMigration.js` go.
- **Dev-only advisory: minimatch 10.2.6 via ESLint 10** (GHSA-g3hv-75wg-m249, moderate): wait for ESLint, or an npm
  `overrides` entry if lint and the suite still pass. Nothing ships with it.
- **Regenerate the social preview** (`node scripts/make-social-preview.js` on Windows, needs Segoe UI) and upload it
  under the repo's Settings → Social preview.
- **Showcase screenshots:** move the scripts from the user's `scratch/showcase/` to `scripts/showcase/` (~30 min).
- **Reply on issue [#25](https://github.com/AbuShaqra/tc-toolkit/issues/25):** v0.11.0 carries Add Get / Add Set
  Accessor (PR #27), so the reply is due.
- **Simulation program** (moved from R14 by the user, 2026-11-12): the generated C++ built with g++ into a standalone
  program that runs the PLC code cyclically on the PC; it cannot run vendor-library blocks (only their signatures exist).
- **ADS coupling of the simulation program** (user, 2026-11-12; after the simulation program): exchange variables with a
  running TwinCAT PLC over ADS, e.g. to feed simulated I/O.

**Fork**
- **Manual test of S13 owed by the user** (fork rule): the new errors and warnings — argument types, pointer stores,
  `ARRAY[*]`, global initial values, FOR control variables.
- **Lifecycle methods for dynamic instances** (user, 2026-11-15; after release N; feature `fb_init`): `__NEW` runs FB_init
  and `__DELETE` runs FB_exit, as for static instances. FB_exit at program stop for static instances needs a stop hook.
- **"Accepted means it builds" property test** (user, 2026-11-14): fuzz ST programs; every program `--check` accepts must
  build and run under g++ with ASan/UBSan.
- **Differential tests** (user, 2026-11-14): the same expression as a body assignment, an initial value and a STRUCT
  field default must give the same value.
- **S11's symbol operators** in `{IF}` pragmas (`defined(variable:/type:/pou:)`, `hasattribute`, `hastype`,
  `hasconstantvalue`, `hasconstanttype`): #116 refuses them with a positioned error; evaluating them needs the symbol tables.

## Done

Shipped work lives in git history and the [releases](https://github.com/AbuShaqra/tc-toolkit/releases).
Newest first; details are in each PR.

**Toolkit**
- **R28 installed libraries without a stub pack** (user, 2026-12-12) — PR [#150](https://github.com/AbuShaqra/tc-toolkit/pull/150) into `dev`: a library installed on the PC, from any vendor, completes with the methods and properties of its blocks, and its names pass the syntax check, read from TwinCAT's own contents list; names only, no parameters.
- **R27 the library version a stub pack describes** (user, 2026-12-12) — PR [#149](https://github.com/AbuShaqra/tc-toolkit/pull/149) into `dev`: PLC Libraries, the agents' library tools and the notes of a test run show it where the project uses another version; packs up to 0.5.0 carry no version.
- **R26 library definitions in completion and the syntax check** (user, 2026-12-12) — PR [#147](https://github.com/AbuShaqra/tc-toolkit/pull/147) into `dev`: the libraries a project references complete after their namespace and without it, with members, inherited members and call parameters, and the syntax check knows their names; the project's own library data wins, stub packs fill the gaps and never cause an error.
- **R25/R23 follow-up: library picker and PLC Libraries** (user's hand test, 2026-12-12) — PR [#146](https://github.com/AbuShaqra/tc-toolkit/pull/146) into `dev`: correct titles, vendors and versions in *Add Library Reference…*, *Change Library Version…*, definitions filled from stub packs where the local data has gaps, an offer to update the definitions after a change (can be turned off), icons on the view's buttons.
- **R25 phase 2: install missing libraries with tcpkg** (user, 2026-12-11) — PR [#143](https://github.com/AbuShaqra/tc-toolkit/pull/143) into `dev`: *Install Library…* lists the stub-pack libraries the installed store lacks; it uses the docs `package` when present, else the read-only, non-elevated `tcpkg list <library> --as-json` and its match picker, falling back to a typed name only when nothing is found. It checks XAE is closed, shows the exact command in a modal, runs it elevated in a visible console (`Start-Process -Verb RunAs`) writing an atomic marker, then re-reads the store and offers *Add Reference…*. The MCP `suggest_libraries` prints the command and never runs it. New settings `tcToolkit.libraries.tcpkgPath` and `tcpkgInstallArgs` (default `["-y"]`). Independent review + recheck; 168/168 FULL.
- **R25 phase 1: add library references** (user, 2026-12-11) — PR [#140](https://github.com/AbuShaqra/tc-toolkit/pull/140) into `dev`: installed-library discovery (the confirmed 4026 ProgramData and 4024 `C:\TwinCAT\3.1\Components\Plc\Managed Libraries` stores, auto-detected and both walked, plus `repositoryFolders`), metadata from the archive string table, *Add Library Reference…* (unpinned or pinned, byte-preserving `.plcproj` edit), MCP `add_library_reference`, and the installed state in `suggest_libraries` (phase 2: PR #143).
- **R24 MCP library tools** (user, 2026-12-11) — PR [#138](https://github.com/AbuShaqra/tc-toolkit/pull/138) into `dev`: five read-only tools over the public stub packs (`list_libraries`, `find_library_symbol`, `get_library`, `get_library_symbol`, `suggest_libraries`); pack release v0.4.0 adds 93 `<Lib>.docs.json` files with each library's description and each declared symbol's folder, kind, summary, public link and declaration. Docs are fetched first (a docs-only search; `.stlib` fallback for old packs). Independent review found a blocker (object-shaped categories) and several defects; all fixed and rechecked before merge.
- **Website: library stubs and MCP library tools** (user, 2026-12-08) — PR [#129](https://github.com/AbuShaqra/tc-toolkit/pull/129) into `dev`, promoted to `main` without a release (#130): a landing section on the stub packs for unit tests, a PLC library tools box in AI agents, and guide sections *Library stubs* and *Library tools*. The R24 tools are described as available (user: no "coming soon"; the site is not shared until R24 ships).
- **Stub packs: TwinCAT 3 index only** (user, 2026-12-08) — PR [#126](https://github.com/AbuShaqra/tc-toolkit/pull/126) into `dev`: test runs refuse a pack index whose `platform` is not `twincat3`, so only TwinCAT 3 packs are ever used.
- **Repository renamed to `tc-toolkit`** (user, 2026-12-08) — PR [#125](https://github.com/AbuShaqra/tc-toolkit/pull/125) into `dev`: every link names the new repository.
- **R23 library stub packs** (user, 2026-12-08) — PR [#124](https://github.com/AbuShaqra/tc-toolkit/pull/124) into `dev`: unit test runs download a compile-only stub pack per referenced library (first release v0.1.0, 12 packs, on the public `tc-toolkit-stubs`), and the PLC Libraries view shows a pack's definitions for a library with no local data. Build keeps its exact local declarations.
- **R22 website on GitHub Pages** (user, 2026-12-07) — PR [#107](https://github.com/AbuShaqra/tc-toolkit/pull/107) into `dev`: a landing page with a VS Code demo recorded in code-server (simulated PLC), and Docs rendered from the user guide on every deploy; `dev` merged into `main` without a release the same day (user) so it publishes
- **Compiler pinned at fork `58500a6` with a local patch** (user, 2026-12-12; PR [#154](https://github.com/AbuShaqra/tc-toolkit/pull/154)) — S20 items 23–106: two libraries may declare one name (`Library.Name` finds each), `ANY` inputs, `MOCK` on library blocks, arrays of arrays, and the rest of the review follow-ups. The patch fixes two breaks in C++ from libraries until the fork has the fix; the next re-pin follows when the fork's queue is empty
- **Compiler pinned at fork `95fa9e7`** (user's report, 2026-12-06) — S20 item 56: a unit test may call a same-project FB's PRIVATE/PROTECTED methods and name a program's members as `MAIN.x` (one instance whose state carries across tests); also items 32, 37 and 38. Only the bundle changed (PR #104)
- **R21 Test Explorer output and Source Control ST diffs** (user, 2026-12-06) — PR [#102](https://github.com/AbuShaqra/tc-toolkit/pull/102) into `dev`: a test run records its lines, one per result and a summary, in the Test Results panel; a TwinCAT object's Source Control diff (Changes, Staged Changes, Timeline) opens as an ST diff of the same two versions (`tcToolkit.git.stDiffInSourceControl`), and an enabled filter is re-pointed at the running build
- **Compiler pinned at fork `22c26b0`** (user, 2026-12-06) — S20 items 1–22, 33, 34, 39 and 40 (fork #267–#306): the review follow-ups merged so far, among them C++17 generated code, `__XWORD` arithmetic and the shared-reference lock. Toolkit suite 159/159 FULL on Linux
- **R20 R18/R19 review follow-ups** (user, 2026-12-05) — PRs [#79](https://github.com/AbuShaqra/tc-toolkit/pull/79)–[#82](https://github.com/AbuShaqra/tc-toolkit/pull/82) into `dev`: renamed objects diff against their old path; R18/R19 UI no longer names "TwinCAT"; one shared test run, `git()` and extension list; run-all/run-file commands and the start page's last counts; MCP `run_tests`/`list_tests` JSON (no confirmation, your call); an absent side's header line; export and ST caches; ST diffs configured in the untracked `.git/info/attributes` (your call)
- **Compiler pinned at fork `8fccf71`** (user, 2026-12-05) — the test-codegen fixes (fork #265: a SETUP instance's FB_init runs, a member path through a file-level global resolves); was `e90c0d2` on a fork branch, now on `development`. [PR #75](https://github.com/AbuShaqra/tc-toolkit/pull/75) into `dev` (`0b7a06e`), which also fixed two breaks from the direct `dev` pushes: the Objects-tree snapshot's untracked `.claude` rows, and R19's repository root against Windows 8.3 short paths
- **R18 unit tests and R19 ST Git diffs** (user, 2026-12-04) — PRs [#71](https://github.com/AbuShaqra/tc-toolkit/pull/71)–[#74](https://github.com/AbuShaqra/tc-toolkit/pull/74) into `dev`: `*.test.st` sidecars in the Test Explorer run through the compiler's `--test --json`; ST-only Git diffs (compare, Source Control group, textconv); Start Page cards; MCP `write_test`, `list_tests`, `run_tests`, `list_st_changes`, `st_diff`; sample unit tests 18/18 (2026-12-05)
- **Compiler pinned at fork `0ca7eec`** (user, 2026-12-02) — on `claude/focused-ptolemy-m6acaz`, for v0.12.0: release N
  (`d9b7c01`) → development `0ca7eec` (S13–S18 A/B); the `twincat3` profile gains S7's seven features plus
  `call_result_access`, `library_namespaces`, `inline_array_result`; both samples 0/0 and g++-clean; compiler messages now
  name variables as declared (one test adapted); `CHANGELOG.md` 0.12.0 with a Compiler part; package 0.12.0
- **R17 XAE confirmation in the VS Code window** (user, 2026-12-02) — [PR #63](https://github.com/AbuShaqra/tc-toolkit/pull/63) into `dev` (`45b49b2`, 12:22 UTC): an agent's `xae_build` asks in the VS Code window as a modal dialog; TC Toolkit starts in any folder holding a `.plcproj`; hand check owed
- **R16 follow-ups** (user, 2026-12-02) — [PR #62](https://github.com/AbuShaqra/tc-toolkit/pull/62) into `dev` (`1d24b5b`): Connect AI Agent entry points; the XAE build confirmation form (a "Build now" checkbox) and the `tcToolkit.mcp.confirmXaeBuild` opt-out
- **R16 MCP server** (user, 2026-12-01) — PRs #54–#61 into `dev` (phases 1b, 1, 2–6); not yet released; hand checks in a real VS Code owed
- **Docs cleanup** (user, 2026-12-01) — [PR #50](https://github.com/AbuShaqra/tc-toolkit/pull/50) into `dev`
  (`013c3b6`), then [PR #51](https://github.com/AbuShaqra/tc-toolkit/pull/51) to `main` (`a514d71`), 2026-12-01: finished
  plans deleted (deepening roadmap, R3.1 spike, S2 fork plan), the R15 decision record folded into DEVELOPMENT.md;
  docs only, no release.
- **v0.11.0 released 2026-11-16 23:10 UTC** ([release](https://github.com/AbuShaqra/tc-toolkit/releases/tag/v0.11.0);
  dev → main PR #42, `ce688ea`; user: release it, 1.0.0 later) — everything since 0.10.1, with a `CHANGELOG.md`:
  - **R15 ADS online monitoring** — [PR #41](https://github.com/AbuShaqra/tc-toolkit/pull/41), squash `fbf2bdd`
    into `dev` 2026-11-16 21:09 UTC (started 2026-11-13 13:20 UTC). Go Online, inline values in both panes, a PLC Watch
    view, confirmed and logged writes (off by default); user decisions D1–D9 in
    DEVELOPMENT.md, "Online monitoring (roadmap R15)". When the local router refuses (4026 user-mode runtime), Go
    Online falls back to a PowerShell helper over Beckhoff's installed TwinCAT.Ads.dll. *Local runtime* targets the
    user-mode runtime's own NetId. Confirmed on the user's PC: Go Online through the helper, inline values, PLC Watch,
    writes, the user-mode NetId, Build and Activate on the first try, boot project with autostart, no helper left after closing.
  - **Compiler at fork release N** — [PR #40](https://github.com/AbuShaqra/tc-toolkit/pull/40) (`3c24371`); the
    `twincat3` profile gains `string_default_80`; fixes a library FUNCTION named LTIME read as a type.
  - **Activation (R14 follow-ups):** every activation installs the boot project with autostart; a user-mode NetId is
    trusted only for a running instance (`c95d52b`) or confirmed over ADS (`0978d5e`); a stale target offers
    "Change the solution's target…" (`b5b2544`).
  - **Native look** (`674bebc`, `7911c1b`, `b1675e6`): one slim themed editor header, a themed Start Page, a new flat TC mark.
  - **Editor Actions menu** (`db32da5`) with status chips; **title-bar buttons** for Build, Build and Activate,
    activation targets and Go Online/Offline, also in the PLC Objects header and on the Start Page (`d27c161`).
  - **Start/Stop PLC** toggle while online, confirmed each time (`cd896ef`).
  - **ADS DLL path settings** `tcToolkit.adsDll.dotNetLibrary` / `nativeDllFolder` (`0f7161f`).
  - **PLC Watch** in the bottom panel by default (`tcToolkit.online.watchLocation` = `sidebar` moves it); per-row
    redraws batched every 300 ms (`c5566b2`, `e17109a`).
  - **Show Problems** opens the Problems panel; the build time also comes from `_CompileInfo` (`f7eeb31`).
- **Release M pinned** — [PR #39](https://github.com/AbuShaqra/tc-toolkit/pull/39), 2026-11-14 (`c370b64`): compiler
  and runtime headers at `75a55de`, the TcToolkitSample g++ gap gone, profile gains the S10 features.
- **R14 Build and Activate through XAE** — [PR #38](https://github.com/AbuShaqra/tc-toolkit/pull/38), 2026-11-13 (`64ff7d9`).
- **R13 C++ generation + g++ compile check** — [PR #37](https://github.com/AbuShaqra/tc-toolkit/pull/37), 2026-11-13 (`02236c8`).
- **R12 `{IF}`-aware language-server diagnostics** — [PR #36](https://github.com/AbuShaqra/tc-toolkit/pull/36), 2026-11-12 (`02f2b96`).
- **R3.5 compiler at `eb52d2c`, conditional pragmas, `.plcproj` compiler defines** — [PR #35](https://github.com/AbuShaqra/tc-toolkit/pull/35), 2026-11-11 (`791fc3a`).
- **Settings keys `tcToolkit.*`** — [PR #34](https://github.com/AbuShaqra/tc-toolkit/pull/34), 2026-11-11 (`cd52afc`).
- **R3.3, R3.4, R6–R9** (bundled compiler, library declarations, indexing, rename, comments/pragma hover, ESLint 10; the name TC Toolkit) — [PR #33](https://github.com/AbuShaqra/tc-toolkit/pull/33), 2026-11-11 (`6424968`).
- **R3.2 Compile Project** — [PR #32](https://github.com/AbuShaqra/tc-toolkit/pull/32), 2026-11-10 (`28f24f1`).
- **R2 sidebar, start page, Create New Project** — [PR #31](https://github.com/AbuShaqra/tc-toolkit/pull/31), 2026-11-10 (`e5310ae`); licence to AGPL-3.0-or-later.
- **R4 Objects-tree model** — [PR #30](https://github.com/AbuShaqra/tc-toolkit/pull/30), 2026-11-09 (`d97cec3`).
- **R3.1 STruC++ spike** (`docs/r3.1-strucpp-spike.md`, deleted; git history `c021eaa`) — [PR #29](https://github.com/AbuShaqra/tc-toolkit/pull/29), 2026-11-09 (`1b82d08`).
- **R5 and R1** (PROGRAMs stay PROGRAMs, XML parsing fixes, Add Get/Set Accessor; Generate ST rounded end) — [PR #27](https://github.com/AbuShaqra/tc-toolkit/pull/27), 2026-11-09 (`0ea9fcd`).
- **Roadmap set-up** (housekeeping) — [PR #26](https://github.com/AbuShaqra/tc-toolkit/pull/26), 2026-11-09 (`caa686d`).

**Fork** (`AbuShaqra/STruCpp`, branch `development`)
- **R18 test-codegen fixes** — fork [#265](https://github.com/AbuShaqra/STruCpp/pull/265) (development `8fccf71`), 2026-12-05: a SETUP FB instance's FB_init runs in the test main; a member path through a file-level global resolves without symbol tables. Suite 9066 passed
- **R18 fork prerequisites** — fork [#262](https://github.com/AbuShaqra/STruCpp/pull/262) (`d688f73`), 2026-12-04: `--test --json`, `--list-tests [--json]`, test-mode internal access
- **S20 S18/S19/R18 review follow-ups** — fork [#267](https://github.com/AbuShaqra/STruCpp/pull/267)–[#461](https://github.com/AbuShaqra/STruCpp/pull/461), 2026-12-05 to 2026-12-12: 106 items; the open ones are S21
- **S19 S18's follow-ups** — fork [#259](https://github.com/AbuShaqra/STruCpp/pull/259), 2026-12-04: REF_TO value rules, library reference aliases, operand checks (item 3 partly open: S20)
- **S18 S17's follow-ups** — fork [#241](https://github.com/AbuShaqra/STruCpp/pull/241)–[#257](https://github.com/AbuShaqra/STruCpp/pull/257), 2026-12-02 – 2026-12-04: batches A–H, incl. derived FB references and `__QUERYINTERFACE`/`__QUERYPOINTER`
- **S17 S16's follow-ups** — fork [#233](https://github.com/AbuShaqra/STruCpp/pull/233)–[#240](https://github.com/AbuShaqra/STruCpp/pull/240) (development `73aa0ec`), 2026-11-29 – 2026-12-02: batches A–F (silent wrong values incl. ROL/ROR width and FB_init order; `p^` typed as its pointee; METHOD named like its FB; g++ failures and checks; unsupported forms: library STRUCT bases, ARRAY results to ARRAY[*] inputs, inline ARRAY results, renamed-name collisions); manual test owed
- **S16 S15's follow-ups** — fork [#222](https://github.com/AbuShaqra/STruCpp/pull/222)–[#232](https://github.com/AbuShaqra/STruCpp/pull/232) (development `c8b84eb`), 2026-11-28 – 2026-11-29: batches A–G (silent wrong values; passes the check then fails g++; missing checks; debug table and housekeeping; unsupported forms and creation order; evaluation order; types, libraries and checks in five parts, incl. library constants with values, library interfaces and runtime-name renaming); manual test owed
- **S15 S13's follow-ups** — fork [#215](https://github.com/AbuShaqra/STruCpp/pull/215)–[#221](https://github.com/AbuShaqra/STruCpp/pull/221) (development `35c4e76`), 2026-11-25 – 2026-11-28: seven batches (silent wrong values; pointers and references; OOP and call results; standard functions and test files; libraries, missing checks and `library_namespaces`; debug table and diagnostics; global initial values); manual test owed
- **S14 one-pass diagnostics** — fork [#214](https://github.com/AbuShaqra/STruCpp/pull/214) (`54a617d`), 2026-11-24
  to 2026-11-25, closing coordination row 35 (user: finish it after S13): the type checker and the semantic pass always
  run; `compile()`/`--check` report what `analyze()` reports and stop only before codegen; a failing pass keeps the other
  passes' errors; the shared in-out warning also in `analyze()`/`--check`. Parity with development's `analyze()` checked
  over ~9,000 mutated files. Follow-up: `analyze()` ~2× when a shared global is bound to a VAR_IN_OUT under racing tasks.
- **S13 release-N follow-ups** — fork #190–#213, 2026-11-23 to 2026-11-24 (development `56a51c3`), in batches:
  5 (#190–#197: lazy test parser, DT/TOD minus a literal, long `TO_` names, `ADVANCE_TIME` in loops, literal
  underscores, `call_result_access`), 6 (#198–#201: OOP through interfaces, NOT over AND), 1 (#202–#205: silent wrong
  results), 2 (#206–#207: library manifest lengths and kinds), 3 (#208–#210: accepted code that failed g++), 4
  (#211–#213: diagnostics, wrong refusals, tooling). User decisions 2026-11-23/24: `MOD()` on REAL refused; pointer into
  a narrower integer warns (strict error); argument narrowing warns like assignment; `ARRAY[*]` refused outside
  parameters (also FB `VAR_INPUT`); fixed-array bounds allowed in strict global initial values.
- **S7 `iec-3` audit** — fork [#188](https://github.com/AbuShaqra/STruCpp/pull/188) (`648137f`) and
  [#189](https://github.com/AbuShaqra/STruCpp/pull/189) (`b6788aa`), 2026-11-15, after release N. **Decided by the user
  2026-11-15:** each construct goes behind a feature that is on without a flag and in the TwinCAT profile, so only
  `--dialect iec-3` changes. Refused under iec-3: PROPERTY, ACTION in ST, bare `THIS^`/`SUPER^`, enum `E.Member`, STRUCT
  `=`/`<>`, `__NEW`/`__DELETE`, `VAR_INST`, names with `__` or a trailing `_`. Warned: `{external}`, `1E-4`, assigning
  the FOR variable, `8#`, IL, plain TRUNC. METHOD default access stays PUBLIC (C4 dropped); C9 closed; C6 moved to S12.
- **Release N cut 2026-11-15** at `d9b7c01` (user: fix the two high follow-ups first, then cut):
  - **S6 runtime safety** — fork #151–#185, 2026-11-13 00:10 to 2026-11-15 11:45 UTC. **Decided by the user 2026-11-13:**
    `/` and DIV by 0, a bad index, NULL or unbound reference, and a subrange store fault at run time (task, POU, line;
    `STRUCPP_NO_BOUNDS_CHECK` opts out); SEL/MUX evaluate every input (documented); FB_exit warns that it is never called;
    `*_TO_STRING` gives IEC literal forms; overflow wraps (narrow types computed wide) with a `--strict` warning on
    constant overflow; dependent global initialisers refused under iec-3/`--strict`; a too-long string literal warns;
    pointer arithmetic counts bytes; NOT on an untyped literal typed from context, on INT refused under iec-3/`--strict`;
    INT into a BOOL input warns; `ADR` into a narrower integer refused in every mode. **2026-11-14:** TIME/DATE/TOD/DT are
    4 bytes and unsigned as on TwinCAT, in every profile (negative and sub-ms TIME literals refused); a plain
    STRING/WSTRING is 80 under `twincat3`; MOD by 0 stays 0; to-string keeps the long IEC prefixes.
  - **Fixes on the way:** CONFIGURATION globals and `REFERENCE TO` initial values (#156); non-ASCII names refused with
    exact positions after them (#160); narrow `ADR` refused on every store path (#161, #167); checker crash on
    unrecoverable statements (#163); test runner runs nested ASSERTs and TEARDOWN after a fault (#168); language-server
    crash fixes (#169); library pointer and array parameter shapes (#177); EN/ENO only on a statement or a whole
    right-hand side (#186, breaking); malformed standard-function calls refused instead of crashing (#187).
- **Release M cut 2026-11-13** at `75a55de`: **S10** vendor types and forms (fork #144–#148, #154, #155:
  `__ISVALIDREF`, `XSIZEOF`, `__POUNAME`, `__POSITION`, `BITADR`, `type_colon_optional`, `conditional_return` (CODESYS),
  platform types, BIT as packed bitfields; user: `type_colon_optional` also under `twincat3`, `conditional_return`
  CODESYS-only, a body `udint := ADR(x)` refused in every mode; multicore operators, the vector type and quoted
  identifiers stay unplanned until real code needs them); **S5** profile handling (#149); the post-S4 follow-ups
  (#140–#143: property reads through a global FB instance, `--strict` per Figures 11/12 for bit strings); RETURN nested
  in a test block (#150).
- **Release L cut 2026-11-12** at `3acc3f6`: **S4** Ed. 3 forms (fork #131–#139). **Decided by the user 2026-11-12:**
  Table 36 functions added; DT_TO_DATE/DATE arithmetic fixed (run-time change); the debug map keeps short type names;
  `T#1_500ms` = 1500 ms; `STRING(1_0)` = 10.
- **Releases E–K, 2026-11-10 to 2026-11-12:** **S3b**, the other S2 follow-ups (fork #30–#130 without #48, #58–#64 and
  #116; last F4, STRING stored as Windows-1252, #130 `c1faca7`); **S11** conditional pragmas (#116, release I) and S11b's
  `--pragma-define` / `--file-define` (#119, `eb52d2c`).
- **Release F cut 2026-11-10** at `e071f4f`: **S9** raw memory layout (fork #58–#64; user kept STRING(n) = n+1 bytes).
- **S3a** false errors on correct code — fork #25–#29, 2026-11-10 (`bc171d0`).
- **S2** the fork's gaps — fork [#5](https://github.com/AbuShaqra/STruCpp/pull/5)–[#24](https://github.com/AbuShaqra/STruCpp/pull/24), 2026-11-09, releases A–C (`b286bc2`).
- **S1** the fork's language server honours dialect profiles — fork [#4](https://github.com/AbuShaqra/STruCpp/pull/4), 2026-11-09 (`a529ea9`).
