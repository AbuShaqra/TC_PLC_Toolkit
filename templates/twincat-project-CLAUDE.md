# CLAUDE.md — TwinCAT PLC project

Field guide to this repository's file formats. Read it before touching any `.TcPOU`, `.TcGVL`,
`.TcDUT`, `.TcIO` or `.plcproj`. The traps below are all real; each one has burned someone.

## What the files are

This is a **Beckhoff TwinCAT 3** PLC project. The code is **Structured Text (IEC 61131-3)**, but it is
not stored as source files — every object is an **XML wrapper with the ST buried inside
`<![CDATA[ ... ]]>` blocks**. TwinCAT owns that XML: it writes the metadata, the ordering, the GUIDs
and the line bookkeeping, and it will happily rewrite the whole file if you disturb them.

One object = one file:

| Extension | Root element | Holds |
|---|---|---|
| `.TcPOU` | `<POU>` | `FUNCTION_BLOCK`, `PROGRAM` or `FUNCTION` |
| `.TcGVL` | `<GVL>` | a `VAR_GLOBAL` list |
| `.TcDUT` | `<DUT>` | `STRUCT` / enum / `UNION` / alias |
| `.TcIO` | `<Itf>` | an `INTERFACE` |
| `.TcTLEO` | `<EnumerationTextList>` | an enum whose members also carry display text — its `<Declaration>` is an ordinary `TYPE X : (…); END_TYPE`, i.e. a DUT in every way that matters |

Other `.Tc*` files exist (`.TcTTO` tasks, `.TcVMO`/`.TcVIS` visualisations, `.TcTLO`/`.TcGTLO` text
lists). They are not ST, and no code change touches them — but they **name project symbols as plain
strings**, so a *rename* does reach them. See *Renaming reaches outside the ST* below.

## XML anatomy

```xml
<?xml version="1.0" encoding="utf-8"?>
<TcPlcObject Version="1.1.0.1" ProductVersion="3.1.4026.18">
  <POU Name="FB_StackLight" Id="{a1f0c3d2-…-2e5d8f0b1a01}" SpecialFunc="None">
    <Declaration><![CDATA[FUNCTION_BLOCK FB_StackLight
VAR
    refRed  : REFERENCE TO BOOL;
    fbBlink : FB_Blink;
    _bError : BOOL;
END_VAR]]></Declaration>
    <Implementation>
      <ST><![CDATA[]]></ST>
    </Implementation>
    <Folder Name="Methods" Id="{5e4df96d-…}" />
    <Property Name="bError" Id="{…f1}">
      <Declaration><![CDATA[{attribute 'monitoring' := 'variable'}
PROPERTY bError : BOOL]]></Declaration>
      <Get Name="Get" Id="{…f2}">
        <Declaration><![CDATA[VAR
END_VAR]]></Declaration>
        <Implementation><ST><![CDATA[bError := _bError;]]></ST></Implementation>
      </Get>
    </Property>
    <Method Name="SetRed" Id="{…a07}" FolderPath="Methods\">
      <Declaration><![CDATA[METHOD SetRed : BOOL
VAR_INPUT
    bOn : BOOL;
END_VAR]]></Declaration>
      <Implementation><ST><![CDATA[bRedCmd := bOn;]]></ST></Implementation>
    </Method>
    <LineIds Name="FB_StackLight.SetRed">
      <LineId Id="2" Count="0" />
    </LineIds>
  </POU>
</TcPlcObject>
```

Rules that follow from that shape:

- **Only a POU has an implementation.** `<GVL>`, `<DUT>` and `<Itf>` carry a `<Declaration>` and
  nothing else. A POU's body is `<Implementation><ST><![CDATA[…]]></ST></Implementation>`.
- **Child elements of a POU/Itf**: `<Method>`, `<Property>` (whose own `<Declaration>` is just the
  signature — the code lives in nested `<Get>` / `<Set>`, each with its own `<Declaration>` and
  `<Implementation>`), `<Action>` (implementation only — an action has *no* declaration), and
  `<Transition>` (SFC).
- **Inside an interface** (`.TcIO`) methods and accessors have a `<Declaration>` and **no**
  `<Implementation>` — an interface declares, it does not implement.
- `<Folder>` elements plus the `FolderPath="Methods\Internal\"` attribute are TwinCAT's **virtual
  folders inside an object**. They are not disk folders and do not affect scope. Backslash-separated,
  trailing backslash included.
- The ST inside a CDATA block therefore may never contain the sequence `]]>`.

## The rule that matters most: edits must be surgical

**Change the text inside the one CDATA block you mean to change, and nothing else. Byte for byte.**
TwinCAT and Git both diff these files; any incidental change shows up as a spurious diff, and TwinCAT
may treat a mangled object as changed code and force an online-change/rebuild.

Never do these, however tempting:

- **Do not reformat or pretty-print the XML.** Indentation, attribute order and self-closing style are
  TwinCAT's.
- **Do not touch `Id="{…}"` GUIDs.** They identify objects across builds and in the `.plcproj`.
- **Do not renumber, reorder or delete `<LineIds>`.** They are TwinCAT's line bookkeeping for online
  change, keyed `Name="Root"` / `Name="Root.Member"` / `Name="Root.Prop.Get"`. They are stale the
  moment you edit the code — that is fine and expected; TwinCAT rewrites them itself. Fabricating or
  "fixing" them is worse than leaving them alone. Delete a `<LineIds>` block only when you delete the
  component it names.
- **Do not normalise encodings or line endings.** These files are CRLF, and whether a file starts with
  a UTF-8 BOM varies file by file (in one real 152-object project: 93 with, 59 without). Rewriting a
  file with different endings or a stripped BOM makes every line show as changed. The **configuration
  objects are the exception**: `.TcVIS`/`.TcVMO`, `.TcTLO`/`.TcGTLO` and `.TcTTO` are consistently
  UTF-8 *with* a BOM. Strip it before you compute string offsets into one and write it back, or every
  edit in the file lands one character off.
- **Do not re-sort child elements.** TwinCAT writes sub-objects alphabetically
  (`SubObjectsSortedByName` in the `.plcproj`); a new method belongs in that order, not at the end.
- **Do not move a `<Folder>` below the members.** TwinCAT's XML loader is **order-sensitive** inside
  `<POU>` / `<Itf>`: the root-level `<Folder>` elements must sit between the root `</Implementation>`
  (`</Declaration>` for an interface, which has no root implementation) and the first `<Method>` /
  `<Property>` / `<Action>`. A folder written after the members makes XAE **drop those members from the
  compile** — one `C0004` per method and property, on a file that opens fine and looks well-formed.
  Keep the folder group contiguous, and put a new root folder at the end of it.
- **Keep new members above the `<LineIds>` blocks.** TwinCAT's canonical order inside the root element
  is: root declaration and implementation, then folders, then members, then every `<LineIds>` block
  last. Given the loader's order-sensitivity above, match that order rather than appending.

A safe edit is: locate the exact `<![CDATA[` … `]]>` span of the component you want, splice new text
between those delimiters, write the file back unchanged elsewhere. Prefer a targeted string
replacement over any XML DOM round-trip — a DOM parser will re-quote attributes, drop the BOM and
re-indent, and you will have rewritten the file.

## Telling the object kinds apart

Classify from the **declaration text**, after stripping comments and pragmas (a comment saying
"replaces the old FUNCTION" must not decide anything).

A `.TcPOU` is one of:
- `PROGRAM Name` — singleton, called by a task.
- `FUNCTION Name : RetType` — stateless, has a return type.
- `FUNCTION_BLOCK Name` — instantiable, stateful; the default.

**Trap:** `FUNCTION_BLOCK` *contains* the word `FUNCTION`. Test for `FUNCTION_BLOCK` first, or match
`FUNCTION` only when not followed by `_BLOCK`.

A `.TcDUT` is one of:
- `TYPE X : STRUCT … END_STRUCT END_TYPE` — a structure. May `EXTENDS` another struct:
  `TYPE ST_Derived EXTENDS ST_Base : STRUCT …`.
- `TYPE X : UNION … END_UNION END_TYPE` — overlapping members.
- `TYPE X : (A := 0, B, C) DINT; END_TYPE` — an **enum**: the body opens with `(`. The base type after
  the `)` is optional.
- `TYPE X : DWORD; END_TYPE` / `TYPE X : STRING(80); END_TYPE` — an **alias**.

**Traps:** `END_STRUCT` / `END_UNION` contain `STRUCT` / `UNION` — a naive substring test finds them
in every struct's terminator, so anchor on word boundaries. And an alias is not "anything without a
paren": `TYPE T : STRING(80);` has a paren and is still an alias. What decides is whether the body
*starts* with `(`.

## Structured Text facts that bite

- **ST is case-insensitive.** `fbPump`, `FBPUMP` and `FbPump` are one symbol; so are `if` and `IF`.
  Any search, rename or reference hunt that is case-sensitive is wrong.
- **A method's `VAR` block is private to that method.** A variable declared inside a `METHOD` exists
  only in that method — nothing in another method, another POU or another file can name it. An FB's
  own `VAR` members are the opposite: they are reachable from outside through an instance
  (`fbAxis.bDone`). Do not conflate the two when tracing a symbol.
- **But a method's `VAR_INPUT` / `VAR_OUTPUT` / `VAR_IN_OUT` are NOT private** — they are its
  *parameters*, and call sites name them from anywhere: `fbAxis.MoveAbsolute(fVelocity := 5, bDone => bOk)`.
  So `bDone` may be declared as a `VAR_OUTPUT` in a dozen methods of the same FB, and each one is a
  *different symbol*: `Halt`'s `bDone` and `Stop`'s `bDone` share only a name. When a method calls
  another (`Reset(bDone => bStepDone)`), that `bDone` belongs to **Reset**, not to the caller. Any
  rename or reference hunt that ignores which method owns the parameter will be wrong, in both
  directions.
- **`GET` and `SET` are keywords, but methods are named `Get` and `Set` all the time.** They are
  property accessors *only* at the head of a declaration inside a `PROPERTY`. Everywhere else they are
  ordinary identifiers — `fbQueue.Get(Item := n)` is a plain method call on a Tc3 `FB_Queue`. A tool
  that treats every `GET` as an accessor and scans forward for `END_GET` will swallow the rest of the
  method and everything after it. (This exact bug hid 24 of one FB's 44 methods from a language
  server.) The same caution applies to any keyword that can be a member name.
- **The two declaration-site initialisation syntaxes bind to different things:**
  - `inst : FB_T(p := v);` passes `p` to **`FB_T`'s `FB_init` method** (whose parameters are that
    method's `VAR_INPUT`, and which may be *inherited* from a base FB). TwinCAT always also accepts
    the implicit `bInitRetains` / `bInCopyCode`.
  - `inst : FB_T := (p := v);` initialises **the FB's own `VAR_INPUT`**.

  They look alike and are not. Read the FB before assuming which parameters are legal.
- **VAR block kinds** in use: `VAR`, `VAR_INPUT`, `VAR_OUTPUT`, `VAR_IN_OUT`, `VAR_GLOBAL`, `VAR_TEMP`,
  `VAR_STAT`, `VAR_EXTERNAL`, `VAR_INST`, `VAR_CONFIG`, with the modifiers `CONSTANT`, `RETAIN`,
  `PERSISTENT`. `VAR_INST` inside a method is a *method-scoped variable that keeps its value between
  calls* — it is stored on the instance, not on the stack.
- **`AT %I*` / `AT %Q*` / `AT %MB100`** after a variable name is a direct-address binding, legal in a
  VAR block and in a STRUCT/UNION body: `b_stop AT %I* : BOOL;`.
- **Pragmas are `{ … }` metadata, not code**, and always on their own line. The ones that change
  meaning: `{attribute 'qualified_only'}` on a GVL or enum **forces the prefix** — with it,
  `GVL_Mode.b_active` and `E_State.IDLE` are the only legal spellings, and a bare `b_active` will not
  compile. Others are annotations (`{attribute 'monitoring' := 'variable'}`, `{attribute 'strict'}`,
  `{attribute 'to_string'}`) and `{region "…"}` / `{endregion}` are folding markers.
- **OO extensions**: `EXTENDS` (single inheritance) and `IMPLEMENTS I_A, I_B` on a `FUNCTION_BLOCK`;
  `EXTENDS` on an `INTERFACE`; `ABSTRACT` / `FINAL` and `PUBLIC` / `PRIVATE` / `PROTECTED` / `INTERNAL`
  sit **between the keyword and the name** (`FUNCTION_BLOCK ABSTRACT FB_Axis IMPLEMENTS I_Axis`), so
  the name is not always the second token. `THIS^` and `SUPER^` are the self/base references.
- **TwinCAT-only operators**: `REF=` (reference assignment: `THIS^.bSignal REF= bSignal;`),
  `AND_THEN` / `OR_ELSE` (short-circuit), `__ISVALIDREF(ref)` (a `REFERENCE TO` may be unbound —
  guard before use), `ADR`, `SIZEOF`, `__NEW`.
- **Literals**: time/typed literals use `#` — `T#500MS`, `LTIME#…`, `TOD#12:00:00`, `DT#…`, and based
  numbers `16#FFFFFFFF`, `2#1010`. `T#500MS` is one token, not `T`, `#`, `500MS`.

## Project skeleton

- **`*.plcproj`** — the project file (MSBuild XML). It is the **object list**: every source object has a
  `<Compile Include="POUs\Foo\FB_Bar.TcPOU"><SubType>Code</SubType></Compile>` entry, and every disk
  folder a `<Folder Include="…">`. **A `.TcPOU` that is not listed here does not exist to TwinCAT.**
  When you add, rename, move or delete an object you *must* update the `.plcproj` in the same change.
  Paths are backslash-separated and relative to the `.plcproj`.
  It also declares the library references, in two shapes:
  ```xml
  <PlaceholderReference Include="System_VisuElems">
    <DefaultResolution>VisuElems, 4.8.0.0 (System)</DefaultResolution>
    <Namespace>VisuElems</Namespace>
  </PlaceholderReference>
  <LibraryReference Include="Tc2_EtherCAT,3.5.1.0,Beckhoff Automation GmbH">
    <Namespace>Tc2_EtherCAT</Namespace>
  </LibraryReference>
  ```
  The `<Namespace>` is **the name you type in ST** — and it is often none of the other names. TwinCAT's
  recipe library is `RecipeManagement` in the project file, `Recipe Management` by title, and
  `Recipe_Management` in code.
- **`_Libraries/`** — vendored library archives, laid out `<company>/<title>/<version>/`.
  `.compiled-library`, `.compiled-library-ge33` and `.library` are ZIP containers.
  **`.compiled-library-v3` is an opaque non-ZIP format** (magic `10 a6 d5 a7`) and cannot be read by
  anything but TwinCAT. Do not try to parse or edit any of them.
- **`*.tmc`** — the TwinCAT type-system export: plain XML, one enormous line, `<DataType>` blocks with
  fields, enum values, methods and base types for the types the project actually *uses*. **Generated
  by the build — never hand-edit it.** It is the only readable description of library type structure.
- **`_CompileInfo/`, `_CompileInfo_Upload/`** — build output. Large, derived, disposable.
- **`ST_Files/`** — if present, **generated `.st` exports** of the objects (they carry a "Generated
  clean version stripping XML wrappers" header). They are a *read-only view*, and they are not
  round-tripped: editing one changes nothing, and the next export overwrites it. **The `.Tc*` XML is
  the source of truth.**

Derived, so usually git-ignored: `_CompileInfo*/`, `ST_Files/`. `_Libraries/` and the `.tmc` are often
ignored too (they are bulky and machine-generated), which means a fresh clone can be missing every
library symbol — check that before concluding a type "does not exist".

## Renaming reaches outside the ST

Renaming an object, or one of its members, is a **project-wide** edit. Four things name the symbol, and
only the first is code:

1. **the ST itself** — every `.Tc*` CDATA block, searched case-insensitively;
2. **the `.plcproj`** — the `<Compile Include="…">` path, whenever the file name changes;
3. **the object's own XML metadata** — the root `Name=` attribute, and the `<LineIds Name="Root.Member">`
   keys, which are named after the component they belong to;
4. **the configuration objects, which name symbols as plain strings**:
   - `.TcVIS` / `.TcVMO` visualisations — quoted dotted paths, e.g.
     `<v n="BasicTypeNodeValue">"GVL_Line.fbClamp.bDone"</v>`, plus real ST inside `STSnippet` elements;
   - `.TcTLO` / `.TcGTLO` text lists — a dynamic-text entry's *text* is itself a symbol path
     (`GVL_Line.arrStates[INDEX]`);
   - `.TcTTO` task configurations — the entry POU, as `<PouCall><Name>MAIN</Name></PouCall>`.

Miss (4) and the project still looks correct in the editor: it either fails at build, or builds while the
HMI reads a symbol that no longer exists.

**But edit (4) only where the path provably resolves to the symbol you are renaming.** The decoys have
exactly the same shape — a text list holds display keys (`Palletizer.Turn1`) beside real symbol paths in
the same file, and visualisations are full of library names (`VisuElems.*`, `VisuDialogs.*`). So the
polarity is the reverse of the code side: in ST, leave an occurrence you cannot resolve alone and let the
compiler catch it; in a configuration object, an unproven edit silently corrupts the HMI, so change
nothing you cannot prove. A `<PouCall>` value containing a dot is a library POU (`VisuElems.Visu_Prg`),
never a project one.

## Building and testing the project

A full compile is the ground truth for a code edit; these scripts drive a headless TwinCAT build so you
can confirm an edit still compiles without opening the IDE. Sidecar ST tests — see **Unit tests** below —
cover behaviour and are never added to the `.plcproj`. Treat a green build as the ground truth after any
change to a `.Tc*` file or the `.plcproj`: a clean grep proves nothing, a successful build proves the
project still compiles and resolves.

- **`build_plc_project.ps1`** — the builder, and what to call from a shell, automation or CI.
- **`build_plc_project.bat`** — the interactive / double-click wrapper. Runs the `.ps1` with
  `-STA -NoProfile -ExecutionPolicy Bypass`, forwards its arguments verbatim (`%*`), prints `BUILD OK`
  or `BUILD FAILED - exit code <n>`, and pauses so the window stays open.
- **`build_plc_project.md`** — the full argument reference. `Get-Help .\build_plc_project.ps1 -Full`
  carries the same text.
- **`test-resolve-twincat-target.ps1`** — unit tests for the version logic. COM-free: no TwinCAT
  installation, no shell, no solution, and it never launches an IDE.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build_plc_project.ps1                # the only .sln in the repo
powershell -NoProfile -ExecutionPolicy Bypass -File .\build_plc_project.ps1 MyProject       # by name
.\build_plc_project.ps1 MyProject -TcVersion 3.1.4026.22                                   # …pinned to a version
```

What to know before you rely on it:

- It builds through the **COM Automation Interface** (the DTE COM object), not the `devenv` CLI — the XAE
  Shell command-line crashes on startup, so this is Beckhoff's documented path for automated builds.
- **Which solution:** `-SlnPath` (alias `-Solution`, positional) accepts a bare name, a directory holding
  exactly one `.sln`, or a path — resolved most-specific first, and any ambiguity is an error listing the
  candidates, never a silent pick. Omit it and the **repo root** — the nearest enclosing `.git` directory,
  walked up from the script, not a fixed level above it — is searched **recursively**; exactly one `.sln`
  is used, two or more exit `2` with the candidates listed (the normal state once a sandbox clone exists).
- **It selects the XAE Shell automatically** — and it must, because building with the wrong version
  *fails, or silently upgrades the project*. The `.ps1` reads the saved version from the project's
  `.tsproj` (`TcVersion="3.1.<build>.<rev>"`) and derives the **XAE Shell** it launches (the DTE ProgId)
  from the build number:

  | TwinCAT build | XAE Shell | ProgId |
  |---|---|---|
  | `3.1.4024.x` | XAE Shell (VS2017 isolated, 32-bit) | `TcXaeShell.DTE.15.0` |
  | `3.1.4026.x` | XAE Shell 64 (VS2022 isolated, 64-bit) | `TcXaeShell.DTE.17.0` |

  The **matching shell must be installed** — the script checks the ProgId in the registry and exits `2`
  if it is not. An unknown build number (neither 4024 nor 4026) also exits `2`; add a row to the
  `$ProgIdByBuild` map in the `.ps1` to teach it a new build. The `.tsproj` is searched under **the
  resolved solution's own directory**, never repo-wide, so a sandbox clone can never supply the version
  another project is built with. It is read on *every* run, because it is what `-TcVersion` is checked
  against.
- **`-TcVersion` is the only version knob — and passing it is what turns pinning on.** It takes either a
  version (`3.1.4026.22`) or a DTE ProgId (`TcXaeShell.DTE.17.0`) and derives the other, so the shell and
  the pinned TwinCAT cannot disagree. Omit it and the correct *shell* is still chosen from the project,
  but the shell's configured TwinCAT version is left exactly as it is — nothing is pinned, because you
  did not ask for a particular version.
  - The result is checked against the `.tsproj` **before any COM object is created**, so the common
    mistake costs about a second with no IDE launched: a different **build** (4024 vs 4026) is fatal,
    exit `2`, unless you pass `-AllowVersionMismatch`; a different **revision** (`.17` vs `.22`) is only
    a warning. An unparseable `-TcVersion`, or a build with no shell mapping, is fatal either way.
  - Pinning goes through `TcRemoteManager` and is **confirmed by reading `rm.Version` back**, never
    assumed: a shell that declines the pin fails loudly (exit `2`) instead of printing `Pinned` and
    building on the old version. If the exact revision is not installed, the newest installed version of
    the same build is used and reported; if *no* version of that build is installed the pin is
    unsatisfiable and that is fatal too (`-AllowVersionMismatch` downgrades it to a warning).
  - **Pinning runs on both shells.** It used to be skipped on 4024, on the belief that 4024 is a
    single-version install with no version list — measured false on 2026-07-29: the 4024 shell lists six
    versions (4026.22/.20/.19/.17 *and* 4024.62/.50) where the 4026 shell lists only its own four. The
    4024 versions are visible **only** from the 4024 shell, which is why the list is read from the shell
    chosen for the requested version rather than a fixed one.
  - Setting `rm.Version` reloads the shell environment and floods `RPC_E_CALL_REJECTED`, so the script
    registers an `IOleMessageFilter` (STA only — `powershell.exe -File` is STA, and the `.bat` passes
    `-STA` explicitly; under MTA it warns and builds on) and retries `Solution.Open`, which the reloaded
    environment can reject until it settles. A run that **actually switches** version leaves the shell
    window **visible** — a hidden window during the reload is what makes the switch fragile — so expect
    an XAE Shell on screen; that is not a fault. `SuppressUI` is set either way, so it never stops for a
    dialog.
  - **`-ProgId` and `-PinVersion` no longer exist** (removed 2026-07-29); passing either is a PowerShell
    parameter error. `-ProgId` was a second version knob that could contradict `-TcVersion`, and that
    contradiction is exactly how a build against the wrong TwinCAT used to report success. Copies of the
    script deployed before that date still take both.
- **It will not close a shell it did not open.** Running XAE Shells are censused before COM is asked for
  one, and `Quit()` is called only on a process the script can prove it started; if it cannot prove it,
  the shell is left open and it says so. A stray IDE window is a nuisance — closing a developer's is data
  loss.
- The build configuration is hardcoded to **`Release | TwinCAT RT (x64)`**. If your solution names its
  configuration or platform differently, change `$ConfigName` / `$PlatformName` near the top of the
  `.ps1`, or the build reports the configuration as "not found" and exits 2.
- **The exit code is the pass/fail signal** — gate scripts and CI on it, not on the console text:
  `0` = build succeeded, `1` = build failed (real compile errors), `2` = harness/COM error (shell not
  installed, solution not found or ambiguous, solution would not open, configuration not found, TwinCAT
  version mismatch or unsatisfiable pin). Inside the script, `LastBuildInfo` (the count of failed
  projects) is authoritative; the error-list dump it prints is best-effort and is often empty over
  late-bound COM even on a genuine failure.
- **On a failure, read the output-window dump, not the error list.** Because that error list is usually
  empty over COM, the script also dumps every **Output window pane** when the build fails — and the
  Build / TwinCAT pane there carries the real compiler messages. That dump is where you read what went
  wrong. Only if it too comes back empty is opening the solution in the IDE worth the time.
- A successful build **regenerates the derived output** (`_CompileInfo*/`, and the `.tmc` when the used
  types changed). That is expected, and it is exactly why the `.tmc` must never be hand-edited — see
  *Project skeleton* above.

## Unit tests

Behaviour is tested by sidecar `*.test.st` files, never by adding syntax to a project object. Put one
under the PLC project directory (for example `Tests/FB_Counter.test.st`); it is **not** added to the
`.plcproj`, and TwinCAT and XAE never compile it. The toolkit's Test Explorer lists and runs it, and the
MCP server has `write_test` (create/replace one), `list_tests` (read-only) and `run_tests` (gated by the
user's `tcToolkit.mcp.allowTestRun`; never turn that on yourself).

```st
SETUP
    VAR c : FB_Counter; END_VAR
END_SETUP

TEST 'starts at zero'
    ASSERT_EQ(c.Count, 0);
END_TEST

TEST 'counts up'
    c.Count := 0;
    c.Count := c.Count + 1;
    ASSERT_EQ(c.Count, 1);
    ASSERT_TRUE(c.Done = FALSE);
END_TEST
```

- Name syntax: `TEST '<name>' … END_TEST`, single or double quotes, `$` escapes as in ST strings. Give
  each test a distinct name (the report matches tests by name).
- `SETUP` runs before each test and `TEARDOWN` after it, including after a failure or a run-time fault.
- Assertions: `ASSERT_EQ`, `ASSERT_NEQ`, `ASSERT_TRUE`, `ASSERT_FALSE`, `ASSERT_GT`, `ASSERT_LT`,
  `ASSERT_GE`, `ASSERT_LE`, `ASSERT_NEAR`; each takes an optional final message, which must be a
  single-quoted STRING literal (`ASSERT_EQ(c.Count, 1, 'one step')`).
- Declare the instances and variables the tests use in `SETUP` or the test. Tests may read and write the
  internal `VAR`/`VAR_TEMP` of the project's own POUs, as TwinCAT allows; library internals stay hidden.
- `write_test` takes the **whole file text**. After writing, run `list_tests`, then `run_tests` when the
  user has allowed it; a refusal is the gate, not an error to work around.

## Working here

1. **The real code is inside the CDATA blocks.** Grep the `.Tc*` files themselves, case-insensitively,
   across all four extensions — a type used in a POU is usually declared in a `.TcDUT` or a library, not
   nearby. `ST_Files/` is easier to read if it exists, but it is never authoritative and never edited.
2. **When you add an object, update the `.plcproj`.** When you delete one, remove its `<Compile>` entry;
   its `<LineIds>` go with the file.
3. **When you add a method/property to a POU**, add the child element inside the existing `<POU>`, with
   a fresh GUID in `Id`, in alphabetical position, indented like its siblings — and leave every other
   byte of the file alone.
4. **An unresolved name is usually a library symbol, not a bug.** Before "fixing" an identifier you
   cannot find, check the `.plcproj` namespaces and the `.tmc`.
5. **A rename is never a find-and-replace.** ST is case-insensitive, a method's parameters are named at
   call sites in other files, and the visualisations, text lists and task configs name symbols as
   strings — see *Renaming reaches outside the ST*.

## Handoff file — read this first, keep it current

**At the start of every session, read [HANDOFF.md](HANDOFF.md) before doing anything else.** It carries what this file cannot: the *current* state of the work — what changed recently and whether it is committed, which tests pass or fail and why, known bugs with their root causes, and the pending task pipeline with the decisions already made. CLAUDE.md describes the project as it is designed; HANDOFF.md describes where the work actually stands right now.

**Keep it updated as you work.** Update HANDOFF.md whenever you:
- finish a task, or leave one deliberately unfinished (say what remains and why);
- discover a bug, root-cause it, or decide not to fix it (record the finding — a diagnosis you throw away gets re-derived at cost);
- change test status (a new harness, a newly failing or newly passing gate);
- make or receive a decision that constrains future work (record the decision *and its rationale*);
- commit, so "uncommitted work" stays accurate.

Rules for the file: it reflects the present, not a changelog — replace stale entries instead of appending to them, and delete items once they are done and committed. Never let it contradict the repo; if they disagree, the repo wins and HANDOFF.md is what needs fixing. Prefer specifics (`file:line`, real counts, real error text) over summaries.
