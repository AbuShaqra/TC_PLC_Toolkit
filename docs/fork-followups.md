# Fork follow-ups after release N (S13)

Open findings in the STruC++ fork (`AbuShaqra/STruCpp`, branch `development`) that the toolkit bundles. They
were collected in the S6 and S7 review rounds (2026-11-13 to 2026-11-15) and are scheduled as roadmap item
**S13**. None is a regression from release M: each behaved the same (or failed to build) before. The two
high findings of those rounds (EN/ENO on a call inside an expression; `UPPER_BOUND()` with no arguments
crashing the compiler) were fixed before release N and are not listed.

**Kinds:** *wrong result* = builds and runs, computes the wrong value. *g++ fails* = the check accepts the
program, the generated C++ does not compile (nothing wrong runs, but the error comes late and is confusing).
*no diagnostic* = wrong code passes the check. *refused* = correct code is rejected.

Last checked against the fork: 2026-11-15 (release N, `d9b7c01`); batches 5–6 on 2026-11-23 (`e179e2c`). Re-check each item before fixing it.

## S21 — S20's follow-ups (user 2026-12-12)

**Status (2026-12-12):** in progress: 122 and 107 merged, 141 in work. The items S20 left open, moved here at the user's request with their
numbers kept, so "S20 item 121" in older notes is item 121 here. Re-probe each on the development head before fixing it.

**Order (wrong values and regressions first):** 141 (the user's report), 135 and 136 (regressions), 139, 137, 123, 124, 125, 115, 110, then 108, 109, 111–114, 116–119, 121, 126–133, 138 and 140 in number order, and 120 with 134 last.

107. **Done (#464, `1bf32529`).** **A CONFIGURATION `POINTER TO` global fails g++ (found by item 95's reviews, predates it).** Storing into a
    `VAR_GLOBAL gp : POINTER TO DINT` declared in a CONFIGURATION, `gp := ADR(t)` included, generates
    `GP->write(&(D))`, and g++ fails: "'IEC_Ptr<int>' has no member named 'set'" (`iec_global.hpp:108`).
    **Started 2026-12-12 and wider than recorded:** a REF_TO global fails the same way; and an index on such a pointer is
    dropped, so `a := gp[1]` reads a wrong value with no error, and `gp[1] := 50` fails g++ but would overwrite the
    pointer itself once the store builds. All three are fixed together.
108. **A bare library enum value fails g++ (found by item 95's reviews, predates it).** A library enum's value used
    bare (`IF X1 = X1`, `e := LA`) when the program never names the enum type gives "'EA' has not been declared" /
    "'LA' was not declared".
109. **A REFERENCE TO a shared global gets no race warning (found by item 95's reviews, predates it).** With `rg REF= g`
    (`g` a CONFIGURATION global read by two tasks), `ADR(rg)` and an ANY argument `FW(rg)` take the unlocked storage
    with no warning, where `ADR(g)` and `FW(g)` warn.
110. **Positional arguments bound to the wrong input (found by item 95's reviews, predate it).** Mixed named then
    positional arguments are checked against a different input than codegen binds (`fa(c := TRUE, i, t)`: the message
    names BOOL, codegen binds INT), in the sources too. A library FUNCTION whose VAR_OUTPUT comes before an ANY input:
    a positional call is refused with a misleading "lands on its VAR_OUTPUT" message, though the same call to a source
    FUNCTION builds; when the output takes the ANY input's slot (`LH(1, x)`) the C++ `IEC_ANY()` fails g++; and
    positional calls of library FUNCTIONs with an ANY input are refused ("Cannot assign __SYSTEM_ANYTYPE to
    parameter").
111. **Test-file calls that fail g++ (found by item 95's reviews, predate it).** In a `--test` file: a call of an FB
    held in a STRUCT (positional `sa[1].p(4)`, nested `ns.inner.p(...)`, through `REFERENCE TO ST`); `Main.fbs[1](...)`
    ("'MAIN' was not declared"); a test variable named like its FB type apart from case (`g : G`); and a plain value
    passed to a library FUNCTION's explicit `__SYSTEM.AnyType` input, which the sources refuse.
112. **Test-file declarations that fail g++ (found by item 95's reviews, predate it).** In a `--test` file: a member
    store through a `REFERENCE TO` STRUCT (`r.a := 7`); a STRUCT field named `fb` holding an FB; `p : POINTER TO FBA;
    p := ADR(f)`; a variable of a `REFERENCE TO FBA` alias type; a variable of an INTERFACE alias type ("abstract
    type").
113. **A long expression overflows the stack (found by item 95's reviews, predates it).** An expression of a few
    thousand binary terms, in a statement or a CASE label (`y := k AND k AND …`, `1 - 1 - …`, `1 - -1 - -1 … :`),
    ends in "Semantic analysis failed: Maximum call stack size exceeded" (1500 `AND` terms: 3 s; 6000: 55 s).
114. **An operator keyword used as a name is never checked (found by item 95's reviews, predates it).** `NOT`, `AND`,
    `OR`, `XOR` and `MOD` are contextual keywords, so `y := -NOT;`, `k := AND OR 3;` and `k := MOD;` compile with no
    declaration and emit the bare name (`Y = -NOT;`), where an undeclared identifier is refused.
115. **Constant writes item 96 does not see (found by item 96's reviews, predate it).** Silent, g++ passes: a library
    FB's `VAR CONSTANT` is not a constant in a derived FB (`lk := 1`, `SUPER^.lk := 2`, `ADR(SUPER^.lk)`; the loader
    drops the archive's read-only flag); a PROPERTY returning a pointer is not followed (`THIS^.PG^.kf := 3`); a
    multi-level pointer is not followed to a constant member; `THIS^.gs[1].kc(i := 3)` parses as a call of `THIS.GS`
    and drops `[1].kc`, so it is not checked.
116. **Constant gaps g++ catches first (found by item 96's reviews, predate it).** `pr(ic := 11)` on a PROGRAM's
    `VAR_INPUT CONSTANT`; `kh.rk REF= y` rebinding a constant instance's `VAR_INPUT CONSTANT` reference (in
    `walkConstantPath` `visible` counts only "variable" members); `itf.kf := 1` and `ADR(itf.kf)` through an
    interface (an interface member check, not a constant one).
117. **Valid code refused around constants (found by item 96's reviews, predate it).** A write or REF= source through
    a reference held in a constant (`kh.rc := 3`, `ks.rc.i := 5`, `r REF= kh.rc`) and `kp^ := 1` through a
    constant pointer are refused by the root check, though they reach the target; a call through a VAR_IN_OUT FB
    member of a constant (`kb.bio()`) is refused, and whether a VAR_IN_OUT counts like a REFERENCE TO is open; a
    `VAR_EXTERNAL` of a library global is refused outright; in a METHOD a PROPERTY named like a global constant is
    taken for it.
118. **Calls that fail g++ or are not checked (found by item 96's reviews, predate it).** g++ fails on `THIS^.c(i :=
    2)` and `cs[0](...)` in a METHOD, and on a test file's call reaching an FB's internal `c : C`; `kps^.fa[1]()`,
    `kh.pc^()` and `SUPER^.cb[1].M()` are parse gaps.
119. **A test file's own `VAR CONSTANT` is a plain variable (found by item 96's reviews, predates it).** The test
    parser drops CONSTANT on a test-local `VAR CONSTANT` block, so `kn := 3` and `kh.rc REF= y` on it are accepted.
120. **Constant messages spell paths in mixed case (found by item 96's reviews).** FB members print upper-cased
    (`'THIS^.KC'`, `'ks.C'`, `'PS^.FA[..].KC'`), a test file names the type, not the instance (`'G.kc'`).
121. **A STRUCT field default reading a global through a member, or a library global, is accepted (found by item
    99's work; predates it).** `TYPE S : STRUCT a : INT := lh.q; END_STRUCT END_TYPE` with `lh` a global FB instance,
    or `a : INT := LG1` with `LG1` a non-constant library global, passes the check, where `a : INT := g0` (a plain
    global) is refused "must be a constant expression". `lh.q` then fails g++ ("'LH' was not declared": the STRUCT is
    emitted before the globals), all in the program and from a library.

**Added 2026-12-12 (user: "plan what is not planned yet").** Re-checked on fork `58500a63` unless a line
says "to re-check". 122 and 135 are new; the rest were notes
inside finished items or in the fork's HANDOFF.

122. **Done (#463, `9c01aa22`).** **A library STRUCT that points to a STRUCT holding a function block fails g++ in the program (toolkit session,
    2026-12-12; a regression of item 99 (fork #446) for a `TON`, older for a block of the same library).** `TYPE Outer
    : STRUCT p : POINTER TO Inner; …` with `Inner` holding a `TON`: the library compiles, a program using it fails
    with "'INNER' was not declared in this scope". The program's header emits `Outer` first and never declares
    `Inner`. Fixed: the header declares it first. Existing archives need no
    rebuild.
123. **Default values that are lost in ARRAYs and test variables (silent wrong values) (left by item 106).** With `D :
    INT := 7`: a partial list inside a STRUCT or FB initializer (`h : H := (f := [4])`) leaves the rest 0; so does a
    STRUCT field whose ARRAY type has its own partial default, and `v : T1 := [6]` where `T1` has its own default. A
    variable of a test file without an initial value is not initialised at all: `d1 : D` read 27004, 27193 and -12162
    in three runs.
124. **Other silent wrong values (left by items 85, 89 and 105).** A `VAR_INST` of a subrange (`s : INT(5..10)`)
    starts at an arbitrary value, not 5. `ADR(gs.r)`, `r` a REFERENCE TO member of a CONFIGURATION STRUCT global,
    gives the reference object's address, so `p^` reads garbage. `ARRAY[0..BIG - BM]` with constants past 2^53 is
    computed in doubles: one element too few.
125. **A wrong type through `^^` is accepted (left by item 88).** `rr^^ := 'abc'` with `rr : REF_TO REF_TO INT` builds
    with no diagnostic; `pa^`, a whole ARRAY through a pointer, has no type either (`r := pa^` from an ARRAY OF INT
    into an ARRAY OF REAL builds).
126. **ARRAY forms that fail g++ (left by items 104 and 106).** A STRUCT field default naming a constant ARRAY; `[[1,
    2.5], [3, 4]]` into a 2-D REAL ARRAY (mixed literal kinds); rows mixing TIME and LTIME; ARRAYs of four and more
    dimensions, access and initial value; `s.a[1, 1]` on a one-dimensional ARRAY field is not checked.
127. **Names and constants that fail g++ (left by items 79, 89 and 105, and found during item 107).** `STRING(NOPE)`
    with an undeclared name and `STRING(EB)` with an enumeration value; a CASE label naming a variable (`CASE i OF
    k:`); a CONFIGURATION global and a FUNCTION of one name (a global variable list reports it); a subrange from
    LINT's minimum literal.
128. **Address and REF_TO forms that fail g++ (left by items 24 and 85).** `rd := ADR(px^)` into a REF_TO;
    `MAX(ADR(x), ADR(y))` given to a POINTER TO input; `rf = ADR(itf)` and `ADR(itf) = ADR(it2)` of interface
    variables.
129. **A PRIVATE METHOD called inside an FB call's argument reaches g++ (left by item 43).** `e1(i := H())` with `H`
    PRIVATE in the base: "is private within this context". To re-check with it: a PROPERTY setter's body, and a
    library's PRIVATE method through an ARRAY.
130. **Valid code refused (left by items 27, 81 and 104).** A REFERENCE TO CHAR, WCHAR or a STRUCT bound to a variable
    of an alias of it ("not supported yet"); `REF(SUPER^.x)`; `REF_TO ARRAY[0..1] OF INT`, both parse errors. To
    re-check with it: an element of a library's ARRAY OF REF_TO, refused because the archive cannot describe it.
131. **ANY inputs refuse variables TwinCAT accepts (left by items 93 and 95).** Scope from the user's XAE 3.1.4026 check,
    2026-12-12 (60 kinds of argument × 7 generic types, compile results only); the compiler re-probed at fork `9c01aa22`.
    - **`ANY` takes any variable with write access:** also a STRUCT, UNION, ARRAY, enumeration, FB instance, interface
      variable and BIT (`w.1`, a STRUCT's BIT field). Today a STRUCT, ARRAY, enumeration, FB and `w.1` are refused.
    - **`ANY_INT` and `ANY_NUM` also take** an enumeration, BYTE, WORD, `__XWORD`, PVOID and BIT, not BOOL. Today an
      enumeration, BYTE, WORD, `__XWORD` and `w.1` are refused. `ANY_BIT` takes a BIT too; today `w.1` is refused.
    - **Accepted here, refused by XAE:** a `POINTER TO INT` given to `ANY_INT` or `ANY_NUM`. Not probed here: an
      `ANY_INT` input passed on to `ANY_NUM`, and `fb.v := st` from outside (XAE refuses both).
    - **Stays refused:** constants, enumeration values, literals, expressions, call results, `ADR(x)`, `NULL`, a
      VAR_IN_OUT CONSTANT.
    - **Accepted by XAE inside a POU:** its own STRUCT inputs, VAR_IN_OUT STRUCT and `ARRAY[*]`, `THIS^`, and an `ANY`
      input passed on to `ANY`.
    - **Descriptor:** XAE exports `__SYSTEM.AnyType` as pValue, diSize, TypeClass; the compiler puts typeclass first
      (`any-inputs.ts`, `iec_any.hpp`). TYPE_CLASS lacks TYPE_XSTRING=42, TYPE_VARLENARRAY=43, TYPE_ANYSTRING=44,
      TYPE_VECTOR=45.
    - **Run-time values, measured by the user** (TwinCAT 3.1.4026, 64-bit user-mode runtime, 57 cases, 2026-12-12):
      diSize is SIZEOF and pValue is ADR of the variable (not compared for the two bit cases); TypeClass follows the
      variable, not the input's generic type; FUNCTION and FUNCTION_BLOCK inputs agree.

      | Argument | TypeClass | diSize |
      |---|---|---|
      | enumeration (default base, inline; also on `ANY_INT`/`ANY_NUM`) | 25 TYPE_ENUM | 2 (base DINT: 4) |
      | alias | that of the type it resolves to | same |
      | subrange `INT(0..10)` | 24 TYPE_SUBRANGE | 2 |
      | REFERENCE TO | 23 TYPE_REFERENCE | of its target, pValue too |
      | STRUCT, UNION, FB instance | 28 TYPE_USERDEF | SIZEOF |
      | interface variable | 28 TYPE_USERDEF | 8 |
      | ARRAY (1-D, 2-D, of STRUCT) | 26 TYPE_ARRAY | SIZEOF |
      | BIT member of a STRUCT, `byVar.3` | 1 TYPE_BIT | 1, pValue not 0 |
      | POINTER TO INT | 22 TYPE_POINTER | 8 |
      | PVOID, `__XWORD` | 5 TYPE_LWORD | 8 |
      | element, member, `p^`, FB input | that of its own type | same |
      | `ANY` passed on to `ANY` | unchanged, pValue and diSize too | |

    - **Wrong today for arguments already accepted** (probed): a POINTER TO INT gives TYPE_INT (7), a subrange 7, a
      REFERENCE TO INT 7, PVOID and `__XWORD` TYPE_XWORD (40). Right: the elementary types measured, an alias of INT,
      elements, members, `p^` and a passed-on INT. A plain STRING's diSize is 255 (TwinCAT 81) and a WSTRING's 510
      (162), as SIZEOF gives here: the default length of a STRING differs, not this item.
    - **Not measured:** USINT, UINT, UDINT, ULINT, LDATE, LDT, LTOD, VAR_IN_OUT, `ARRAY[*]`, `THIS^`, 32-bit runtimes,
      and where pValue points for a bit.
    - Also open: a test file cannot pass any value to an `ANY` input.
132. **Test-file declarations and names (left by items 92, 94 and 105).** In a `--test` file: `ARRAY[0..N]` with a
    constant `N` fails g++; `ARRAY[0..1] OF ARRAY[0..1] OF INT` does not parse; `LIB.X` is not resolved ("Undeclared
    variable", from item 98's notes, to re-check).
133. **Library lookups and archives (left by items 101, 102 and 104, and found during item 122).** The same library
    found in two folders is emitted twice and fails g++ ("redefinition of 'TON::TON()'"). To re-check first, from the
    items' notes: five passes still find a library base by its bare name (item 101 fixed the main ones); an alias of
    an ARRAY of TIME; a library `ARRAY[*]` element; a library FB's inherited fields in the ARRAY check.
134. **Wording and repeated warnings (left by items 98, 105 and 106; do it with item 120).** Names from library STRUCT
    fields, aliases and globals are shown in upper case; one narrowing warning can appear twice when a default pads
    both a 1-D and a 2-D list; an enumeration value naming a library constant without a value says only "is not a
    constant".
135. **More library forms that fail g++ in the program (found by item 122's review; the first is a second regression
    of item 99 (fork #446)).** A library FUNCTION that names a block holding another block (`Calc(p : POINTER TO
    Tree)`, called by `Node`, which `Tree` holds) pulls `Tree` ahead of `Node`: "field 'ROOT' has incomplete type
    'NODE'". A METHOD's input default or VAR_INST initial value that calls a library FUNCTION needs that early place,
    so the fix must keep it. Older: a program's TYPE that names a library ARRAY, alias or UNION of a STRUCT holding a
    block (`TYPE CE : AI;`); `o.p.n` through a library STRUCT's REFERENCE TO field; `gb[1] := ADR(i)` on a library
    global ARRAY OF POINTER TO a STRUCT is refused; STRUCTs that point at each other through a named pointer type,
    also without a library.

136. **A library interface that EXTENDS a later one fails g++ (found by the toolkit's re-pin; a second break of item 99,
    #446).** "invalid use of incomplete type 'class I_A'" when both are emitted after the blocks: chunks follow source
    order for interfaces, so the base comes second. The same order inside a project fails too, and did at `95fa9e7`.
    The toolkit ships a fix for this and for item 122 (the fork has its own, #463) as
    `resources/compiler/patches/library-struct-forward.patch` (on `58500a6`); the next re-pin drops the patch. Left by
    the patch, older than it: two or more interfaces deriving from a later base whose METHOD takes one of them (`I_B
    EXTENDS I_A`, `I_C EXTENDS I_B`, then `I_A` with a parameter `I_C`) come out before their base; among one library's
    interfaces only bases should order them, as a parameter needs just the announcement.
137. **An enumeration value of one library hides another library's TYPE of that name (found by the toolkit's stub
    work).** With `(…, Float)` in library A and `TYPE FLOAT : LREAL` in library B, a third library's `a : FLOAT` is
    refused "Undefined type 'FLOAT'"; with B alone it builds.
138. **Project types that point at each other (found by the toolkit's re-pin).** A STRUCT or UNION held by value that
    points back to its holder fails g++ ("field 'H' has incomplete type": the type sort counts a pointer as an ordering
    edge), and so do two UNIONs pointing to each other (only STRUCTs are announced).
139. **Shared ARRAY globals, and pointers to a STRUCT: index order, locks, repeated and lost outputs (found by item
    107's review, all older).** A POINTER TO a STRUCT is accessed under its lock as an ARRAY is, so (b) covers it too; by
    the code also one to an enumeration, subrange or FB and an alias of a pointer type. (a) Wrong value: in `Bump() + ga[gb[0]]` the index is read ahead of the whole statement, so before the call to its
    left. (b) In a build with STRUCPP_THREADED two tasks can hang: the index takes a second global's lock inside the
    first when it reads a PROPERTY whose getter reads one (`ga[f.P]`), a REFERENCE TO member of a local STRUCT
    (`ga[ls.r]`), or is copied back inside a condition (`IF F(o => ga[gb[0]]) THEN`). (c) A FUNCTION output into a bit of
    an element (`F(o => ga[0].5)`) builds and the store is lost. (d) A FUNCTION output evaluates its index twice, so
    `F(o => ga[Tick()])` writes the wrong element; into a bit (`F(o => a[Tick()].1)`) also for a local variable, and through a
    dereference (`o => gq[Tick()]^`) for every kind. (e) `EN` does not guard the copy-in of a shared element: `F(EN := gq
    <> 0, o => gq[0])` faults on a null `gq`, and with EN FALSE the index still runs.
140. **A pointer element where a variable is bound fails g++ (found by item 107's review; a local pointer too).**
    `p[1]` passed to a VAR_IN_OUT, or to a FUNCTION's VAR_OUTPUT (a local pointer only); `REF(p[1])` and `r REF= p[1]`;
    an FB called through `pf[1](…)`; `ADD(p[1], i)`; characters through a POINTER TO STRING or an alias of `STRING[4]`.
    `p^` works in an in-out. `__DELETE(gp)` of a shared pointer fails too (an lvalue is needed), and a CHAR output or a
    REFERENCE TO bound to `s[2]`; a FUNCTION output into an element of a POINTER TO an enumeration, TIME into LTIME, and
    a STRING[5] output into a STRING field through a shared POINTER TO a STRUCT.

141. **TwinCAT's parameter names on standard blocks and functions are refused (user, 2026-12-12).** `ctu1(CU := x,
    RESET := y, PV := 3)` gives "CTU has no input or output named RESET", `CONCAT(STR1 := 'a', STR2 := 'b')` "Function
    'CONCAT' has no parameter named 'STR1'", `ctu1.RESET` "Function block 'CTU' has no member 'RESET'". Only the IEC
    names are known (`libs/sources/iec-standard-fb`, the standard function registry); a call by position works.

    | Compiler (IEC) | TwinCAT (Tc2_Standard) |
    |---|---|
    | CTU CU, R, PV | CU, RESET, PV |
    | CTD CD, LD, PV | CD, LOAD, PV |
    | CTUD CU, CD, R, LD, PV | CU, CD, RESET, LOAD, PV |
    | RS S, R1 | SET, RESET1 |
    | SR S1, R | SET1, RESET |
    | LEN IN | STR |
    | LEFT, RIGHT IN, L | STR, SIZE |
    | MID, DELETE IN, L, P | STR, LEN, POS |
    | CONCAT, FIND IN1, IN2 | STR1, STR2 |
    | INSERT IN1, IN2, P | STR1, STR2, POS |
    | REPLACE IN1, IN2, L, P | STR1, STR2, L, P |

    All probed: each TwinCAT form is refused; TON, TOF, TP, R_TRIG and F_TRIG use the same names in both. Read on
    Beckhoff's pages: the counters, RS, SR, LEFT, MID, DELETE, REPLACE. To confirm in XAE or on its page before the fix:
    LEN, RIGHT, CONCAT, INSERT, FIND (from the user's report and the WSTRING twins in the toolkit's Tc2_Standard stub).
    Both spellings are to work, in calls and as members (`ctu1.RESET`), and one parameter given under both names is an
    error. Other differences on the same pages, not part of this: CV and PV are WORD in TwinCAT, INT here.

## S20 — review follow-ups of S18, S19, R18 and the test codegen (user 2026-12-05)

**Status: done 2026-12-12.** Items 1–106 merged as fork #267–#461 (each item below names its PR). The open items, 107 on, moved to S21 (user, 2026-12-12). Found by a standards and a spec review of fork #247–#264 (S18 C–H, S19, R18's
fork side) and by the review of #265 (test codegen). Probed with the compiler at `e90c0d2` (same code as
`8fccf71`). Re-probe each on the development head before fixing it; the wrong values first.

1. **Done (#267).** **`__QUERYPOINTER` against the 2026-12-02 decision (wrong value / false refusal).** The decision: a pointee that
   is neither the instance's FB nor a base of it is a warning by default and an error under --strict, because XAE
   builds it. (a) `pi : POINTER TO INT; r := __QUERYPOINTER(ib, pi);` is an error in default mode ("must be a
   POINTER TO or REF_TO a FUNCTION_BLOCK, not INT"); an unrelated FB pointee correctly warns. (b) The warning says
   "the query returns FALSE", but XAE returns TRUE with a wrongly typed pointer — the fork changes the value.
   Also not asked for: a `REF_TO` destination is accepted.
2. **Done (#268).** **S19 item 3 still open (g++ fails).** `lw := MAX(ADR(x), 0);`, `MAX(ADR(x) + 2, 0)` ("'IEC___XWORD' does not
   name a type"), `lw := SHL(ADR(x), 1);`, `ROL(ADR(x), 1)` ("no matching function for call to 'SHL(IEC_INT*,
   int)'") pass the check. `ABS(ADR(x))` and `SHL(p, 1)` are refused. HANDOFF lists only the MAX part.
3. **Done (#269).** **The FB_init order check (E3, U2) sees only `VAR_EXTERNAL` globals (missing warning).** Global instances
   `rd : FB_Rd; wr : FB_Wr;` where rd's FB_init reads `v := arr[0];` and wr's stores `arr[gi] := 5;` (or
   `arr[0] := 5;`) give no warning when the FBs read the global directly; with `VAR_EXTERNAL arr` it fires.
4. **Done (#270).** **Decided (user, 2026-12-05): the plan follows the shipped output, and the real defects are fixed (operands as written, the fault site of a TEST/SETUP/TEARDOWN body, `diagnostics` always present).** **R18 JSON differs from `docs/R18-R19-PLAN.md`.** `version: 2` (plan: `schemaVersion: 1`); `assertion` is
   `"ASSERT_EQ"`, not the assertion text; the message spells the path upper-case (`"C.N expected 5, got 1"`); a
   successful `--list-tests --json` has no `diagnostics` key; a fault reads "… in ?, line 14". Align the plan or
   the output (the toolkit's R18 reader depends on the current shape — change both together).
5. **Done (#272).** **Test codegen limits (from #265's review).** An FB instance in a TEST's own VAR block gets no FB_init
   (`generateVarDeclaration`, `test-main-gen.ts`: `lc : Counter(start := 9)` reads 0); init arguments in a test
   file are never checked (`analyzeTestFile` skips `validateFbInitArguments`): positional arguments are dropped
   silently (wrong values, an unbound reference), a misspelled name compiles, an undeclared one fails as a raw g++
   error; a global `REFERENCE TO <FB>` read as `pr.Prop` in a test emits a field (`PR.get_ISON()` on the
   reference; check the production compile too); the #265 tests are string checks only — add a g++ e2e test.
6. **Done (#274).** **Diagnostic texts not distinct (user rule).** "Operator '…' does not apply to … and …" from the new temporal
   AND/OR/XOR and BOOL-beside-date/time checks (`type-checker.ts` ~5109, ~7213, same as ~7171); "REF_TO
   initializers are not supported…" from 2 sites; "…a REF_TO can only hold a reference to its declared type"
   from 3; "…a REF_TO output needs…" from 2.
7. **Done (#276).** User decisions 2026-12-05: a query source interface that does not EXTEND
   `__SYSTEM.IQueryInterface` warns (an error under --strict); SEL/MUX of `ADR(...)` beside a same-type pointer is
   accepted; a REF_TO beside an ADR warns (an error under --strict). A REF_TO into a POINTER TO is an error (it
   failed g++); selection typing no longer depends on the input order; the runtime queries from the source
   interface. Guarded by a 3,360-statement SEL/MUX matrix (item 24). **Severity audit (user rule).** These new checks are errors by default; each must have failed g++ or run wrong
   on development before, else a warning by default: `__QUERYINTERFACE`/`__QUERYPOINTER` "needs an interface
   variable" and "must EXTEND __SYSTEM.IQueryInterface", the pointer operand of AND/OR/XOR, SEL/MUX "mixes … a
   selection takes one type".
8. **Done (#278): not a bug.** With `allowDerived = false` the check is symmetric; the two sites differ on derived
   FBs on purpose (a function/method output binds by C++ reference, so a base REF_TO fails g++; an FB output is
   copied). Fixed beside it: interface method outputs were never checked, and a function/method POINTER TO output
   (also to an ARRAY, or into a REF_TO) of another type passed and failed g++. **Possible bug:** `sameReferenceShape(target, value, allowDerived = true)` is called `(paramShape, targetShape,
   false)` at ~18026 but `(targetShape, outShape)` at ~19408 — opposite argument order, and the two analogous
   checks disagree on derived FBs.
9. **Done (#278): does not reproduce.** Every implicit REAL→DINT truncates alike; `REAL_TO_DINT` rounds (the
   documented open question in the fork's `docs/IEC_COMPLIANCE.md`); a g++ test pins it. **To check:** `d := ps^.di + ps^.r` (3 + 4.6) gives 7 (truncated) while `d := rv` with `rv = 4.6` gives 4...
   rounds to 5? — an implicit REAL→DINT conversion of an expression and of a variable differ; may predate S18.
   g++ warns "inline variables are only available with -std=c++17" for `inline COUNTER GC{}` and
   `inline const bool __fb_init_segmentN` in a C++14 build.
10. **Done (#280), output identical.** One REF_TO output-capture check, typed reference kinds, one XWORD name
    list, one parameter respelling, one test-summary builder and a runner-line guard, 5 long comments shortened. Left:
    splitting `type-checker.ts`; the test JSON's differing copies (list-tests summary, two failure diagnostics
    without a position) kept as TC Toolkit reads them. **Code health (judgement calls).** A comment over 256 chars with rationale (`type-checker.ts` ~10129–10133);
    ~40 duplicated lines checking a REF_TO output binding (~18008–18052 vs ~19385–19440); `respellParameters`
    repeated inline in `library-methods.ts`; the test-report JSON shape built by hand 4 times in `cli.ts` (the
    copies already differ) and the runner's JSON cast unchecked; test statuses as bare strings, `"ref_to"` ×12, an
    XWORD name list ×6, a fault line scraped by regex; `type-checker.ts` at 22,862 lines.
11. **Done (#282).** G7: a METHOD named like its block is reported as written (`METHOD 'fb_c' of 'FB_C' …`); interface
    METHODs and lowered ACTIONs keep the upper-cased form. G9: the typed-`p^` re-check clones only the statement's own
    parts, not nested statements (3.9 s → 2.0 s at depth 30, 5.7 s → 2.3 s at depth 60); a small linear cost remains.
12. **`TO_UDINT(<pointer>)` fails g++ (found 2026-12-05 testing item 1; done in #268: the address as an integer).** `TO_UDINT(r)` with `r : REF_TO FB_Plain`, or
    `TO_UDINT(ADR(f))`, passes the check; g++: "invalid 'static_cast' from type 'strucpp::FB*' to type 'unsigned int'"
    (`iec_std_lib.hpp:1205`). Decide: convert the address (XAE x64 truncates to 32 bits?) or refuse in the checker.
13. **Done (#284), message only.** The --strict hint names `TO_<T>` when the source has no typed conversions
    (`__XWORD`): `LWORD_TO_UDINT(ADR(x))` now says "use TO_LWORD"; elementary sources keep `<S>_TO_<T>`.
14. **Done (#286).** `__XWORD ± integer` is typed `__XWORD` (it took the integer's type), so `d := xw + 1;` and
    `d := ADD(ADR(x), 1) + 1;` (DINT) are refused like a direct store and `u := ADD(ADR(x), 1) + 1;` (ULINT) is
    accepted; an address difference stays an offset. `TO_<T>`/`X_TO_Y` of an address into an integer narrower than
    64 bits, REAL or CHAR/WCHAR warns, an error under iec-3 and --strict (your call, 2026-12-05). EQ/NE/GT/GE/LT/LE
    with a pointer or address beside an address, pointer, integer or bit string are built as the operator (your
    call); EN/ENO, a third operand or REAL/STRING keep the refusal. `ADR(x) = p` with the ADR on the left failed
    g++ (fixed in `iec_ptr.hpp`).
15. **Done (#288).** A fault in SETUP or a TEST body is no longer lost when TEARDOWN faults too: TEARDOWN's fault
    is recorded beside it, and a failed assertion before a fault is kept in the JSON report. TEARDOWN after a
    failed SETUP runs once (it ran twice when it faulted).
16. **Done (#290).** A declaration renamed `NAME_` for a runtime clash takes more underscores when `NAME_` is
    taken: `Div` beside `Div_` gives `DIV__`; the same for an FB beside a TYPE, globals, and a global or PROGRAM
    `Div_` beside a FUNCTION `Div`. All failed g++ before.
17. **Done (#292).** A library FB's PROPERTY through a member a library base declares (`pf.P`, `THIS.pf.P` in
    `D EXTENDS LibBase`) builds: codegen now knows the types of a library base's members. The review found it also
    fixed `arr[1].P`, `pf.sub.Q`, `ptr^.P`, `SUPER^.pf.P` and a library base two levels up. `d.pf.P` in a test stays
    refused on purpose: a test reaches only the project's own internals, never a library's.
18. **Done (#294).** A CONFIGURATION `REFERENCE TO` global used through VAR_EXTERNAL builds and runs: its
    binding is read under the global's lock and the object it refers to is reached outside it. Calling it no longer
    crashes the compiler. Fixed beside it: `ADR(gr)` gave the reference's own address (a silent wrong value), and
    passing it to a VAR_IN_OUT or to string functions failed g++.
19. **Done (#296).** A library base METHOD is found by the checker (`libraryChainMethod`), its named arguments are checked, and a method hides a global of its name. **A library METHOD named like a global reference (found by item 5's re-review; predates S20).** With a library
    base declaring `METHOD GR : INT` and a global `gr : REFERENCE TO FPt`, `v := gr();` in the subclass is refused
    ("'gr' is a FUNCTION_BLOCK instance: its call has no value"); the same with an in-unit base compiles.
20. **Done (#298).** The fault names `GVL_A.gr` as written (a renamed member by its declared name, also through a method call); a plain global reference read now faults with its name and line, and several such uses that failed g++ build. Left: a library or test-file global is named upper-case. **The unbound-reference fault names the C++ name (found by item 5's review).** A named-list global reference
    faults as `GVL_A__GR`, not `GVL_A.gr`.
21. **Done (#300).** A REFERENCE TO declaration binds by `REF= x` and by `:= x` of a variable, both as `:= REF(x)`
    (user decision 2026-12-06: Beckhoff documents `REFERENCE TO INT REF= value` as `:= value`). `REF=` on anything
    else, a literal and an enumeration value are refused. Was: `pr : REFERENCE TO Counter REF= g;` a parse error.
22. **Done (#302).** Generated code targets C++17 (user decision 2026-12-06): `GENERATED_CXX_STD` sets the g++
    calls and the tests; codegen uses no C++17 feature beyond inline variables, so boards that compile at C++14 still
    build it with a warning, and the runtime headers stay C++14-clean. Was: g++ warned "inline variables are only
    available with -std=c++17"
23. **Other shared diagnostic texts (found by item 6).** `Cannot assign X to Y` (9 sites), `Argument '…' of '…'
    expects` (4), `Cannot compare X with Y` (3), the PRIVATE access texts (`type-checker.ts`, `analyzer.ts`),
    "Output argument '…' should be a variable" (`codegen.ts` ×2): check each for same rule vs distinct. A BOOL
    beside a date/time gets the plain text in `b / t` and the BOOL text in `t / b`. Fixed on
    `bugfix/s20-shared-diagnostic-texts`: four compare texts, the enum-ordering argument text and the PROTECTED
    other-instance text name their rule; BOOL/time gives one text in both orders; the plain assignability texts are
    one rule and parsed by the softening code, so unchanged. Acceptance unchanged. Merged (#378, `303fd77`).
24. **Selection matrix baseline (found by item 7; predates it).** `tests/cli/cli-s20-selection-matrix.test.ts`
    ratchets 132 violations per mode: a selection of ADRs only, or ADR beside an integer, is an `__XWORD` passed to
    a POINTER TO or REF_TO input (g++ "could not convert … to IEC_Ptr<int>"); ADRs of different types into a
    REF_TO depend on the order, and the accepted order `rd := SEL(g, ADR(x), ADR(i))` type-puns (`rd^` reads
    3342335 with `i := -1`). Fixed on `bugfix/s20-selection-matrix`: 132 → 0 in both modes; same-type address
    selections build into POINTER TO / REF_TO inputs; an integer beside an ADR, and mixed types into REF_TO, are
    refused in both orders. **Decided (user, 2026-12-07):** mixed-type ADRs into a POINTER TO input are accepted
    and build, as `FPD(ADR(i))` is (POINTER TO stays untyped for ADR). Merged (#380, `d336680`).
25. **An enum initial value on a shared declaration line (found by item 7's final check).** `e1 : TE := E2` on a
    line with other declarations does not read as E2 at run time. **Not a bug:** initial values are right; the
    probe had a variable `e2` beside the enumerator `E2`, and a bare `E2` means the enumerator in an initial value
    but the variable in a statement. **Decided (user, 2026-12-07):** keep those meanings and warn on such a clash
    (an error under iec-3/`--strict`), suggesting `TE#E2`. Also fixing: FUNCTION/METHOD locals' enum initial
    values are emitted unqualified (g++ fails or copies a variable); `TO_DINT(enumVar)` in arithmetic fails g++. Fixed on
    `bugfix/s20-enum-init-shared-line`: the warning fires where a clashing bare name is read; in an initial value it
    means the enumerator only for a variable of that enumeration (**user confirmed 2026-12-07**; keeps every running program unchanged; a PROGRAM's
    `m : INT := n + 1` beside an enumerator `N` gave 1 and now gives 4); FB members, FUNCTION/METHOD locals and an
    ADR initial value build. Left: a value of two enumerations, library enumerations, globals and inherited members
    do not warn; a CASE label naming such a variable fails g++ (it warns).
    Its first gate failed 5 tests: `e1 : E := B` beside `b : BOOL` now built `E(b)` and failed g++, and ARRAY, STRUCT
    and SEL/MUX/MAX/MIN/LIMIT initial values in a PROGRAM regressed the same way. Fixed (`39ac87c`): a bare name where
    an enumeration holding that value is expected is the enumerator (`enumeratorInitialNames`, shared by codegen and
    the check), in every POU kind (FB/FUNCTION/METHOD ones were already broken on development). Left: library types.
    Merged (#386, `11f93e1`).
26. **Pointer arithmetic and conversions (found by item 7; predate it).** `po := r + 0` (r REF_TO) passes and
    fails g++; `pi := pp^` (POINTER TO POINTER TO DINT into POINTER TO INT) gets no diagnostic; `ADR(x) + n`
    beside a pointer is refused "mixes __XWORD and POINTER TO DINT". Fixed on `bugfix/s20-pointer-arith-conversions`: REF_TO
    arithmetic is refused (one error); `pi := pp^` is judged like `pi := pd`; `ADR(x) ± n` beside a pointer in SEL/MUX
    builds. Left: `lw := p * 2`, `x := -r`, `b := r > r2` still reach g++. Merged (#382, `a9d9472`).
27. **Selection limits (found by item 7).** `SEL(g, pai, ADR(ai))^[1]` with an inline ARRAY is refused (the
    access check needs a named ARRAY type); `SEL(TRUE, FS(ADR(s2)), ADR(s))` with FS returning POINTER TO STRING
    is refused twice (a call's STRING pointee has no length). Fixed on `bugfix/s20-selection-limits`: both build and read
    the right values; mismatched shapes or lengths are one error. Left: `REF_TO ARRAY[..] OF T` does not parse.
    Merged (#384, `5baa4b9`).
28. **`THIS^` as an operand (found by item 8).** `REF(THIS^)` is a parse error; `o := ADR(THIS^)` into a
    `REF_TO FDer` output reads "Cannot assign __XWORD to FDer". Fixed on `bugfix/s20-this-deref-operand`: `REF(THIS^)` and
    `REF= THIS^` parse and build; ADR(THIS^)/ADR(fb) into a matching REF_TO build; bare THIS into a REF_TO is refused
    with a `REF(THIS^)` hint. Merged (#388, `8d576ad`).
29. **A REFERENCE TO output fails g++ (found by item 8's review; predates it).** A function or method `REFERENCE
    TO` output fails g++ even captured into its own type; it is accepted, against the severity rule. Fixed on
    `bugfix/s20-reference-outputs`: a FUNCTION/METHOD REFERENCE TO output's capture is an error and its declaration
    warns (CODESYS C0222). **Decided (user, 2026-12-07):** FB/PROGRAM REFERENCE TO outputs build and are not flagged.
30. **A REF_TO alias output is refused (found by item 8's review; predates it).** `o : RI` (`TYPE RI : REF_TO
    DINT`) captured into an `RI` is refused; `r := r2` between FB REF_TO aliases is refused too. Fixed on
    `bugfix/s20-reference-outputs`: alias outputs capture as their REF_TO; an alias and the REF_TO it names mix.
31. **Library FB method outputs are unchecked (found by item 8's re-review; predates it).** `f.M(o => rb)` on a
    library FB passes a mismatched REF_TO or POINTER TO output, which fails g++. Fixed on
    `bugfix/s20-reference-outputs`: checked like in-unit methods (when the archive records shapes); value outputs
    that failed g++ build with in-unit diagnostics. Items 29–31 merged (#394, `6e05be8`).
32. **An array assignment gets a scalar conversion hint (found by item 13's review; predates it).** Under --strict,
    `x := a` (`x : ARRAY[*] OF INT`, `a : ARRAY OF DINT`) hints `DINT_TO_INT`, and `x := DINT_TO_INT(a);` compiles;
    whether it runs right is untested. **Merged (#308, `eb2b5fb`):** `DINT_TO_INT(a)` of an ARRAY failed g++; it is refused
    in every mode, and the --strict hint names the per-element conversion.
33. **Done (#304).** **`xw - ADR(y)` is refused (found by item 14; predates it).** A difference of an `__XWORD` and an address is
    refused ("An address can only be offset by + or - an integer"), though `ADR(x) - ADR(y)` is accepted.
34. **Done (#304).** **`xw * 2`, `xw MOD 4` and `10 - xw` are typed INT (found by item 14's review; predates it).** Into a DINT they
    truncate silently; into a ULINT they are refused "Cannot assign INT to ULINT".
35. **Pointer comparisons beside a REAL or STRING (found by item 14's review; predates it).** `p = 1.5` fails g++,
    `p > 'abc'` builds and gives FALSE; `EQ(NULL, 0)` fails g++. **Merged (#316, `cc3688b`):** a pointer or an address
    compared with a REAL, STRING, CHAR, BOOL, date/time, STRUCT or FB is refused; NULL given to EQ..LE, MAX, MIN or LIMIT
    is refused; `p = b` of two variables warns (an error under iec-3 and --strict). Calls and SEL/MUX stay item 47.
36. **Library globals `Sqrt` and `Sqrt_` get one C++ name (found by item 16's review; predates it).** Under
    `--compile-lib` both emit `SQRT_`, so a program built against that library fails g++. **Merged (#318, `1ab6320`):**
    each global gets its own name (`SQRT_`, `SQRT__`), the manifest records it, and an archive with a renamed global is
    written as `formatVersion: 2` (your call 2026-12-06) so an older compiler refuses it. Two libraries can still collide (item 49).
37. **A property write through an inherited `REFERENCE TO` FB member (found by item 17's review; predates it).**
    `rf.P := 7` in a derived FB, `rf : REFERENCE TO LocFB` declared in the base, emits `RF.set_P(7)`: g++ "has no
    member named 'set_P'". An own or method-local reference works. Library or local base alike. **Merged (#310,
    `de7f55a`):** the reference is found through the EXTENDS chain, reads and writes alike.
38. **A library base member beside a same-named global (found by item 17's review; predates it).** With
    `VAR_GLOBAL pf : INT;` and `pf : LibFB` in a library base, `pf.P := 3` in a derived FB is refused ("A value of
    type 'INT' has no member 'P'"): the checker reads the global, the generated code the base member. **Merged (#312,
    `b552b7c`):** an FB scope looks up its bases' variables (not `VAR PRIVATE` ones) before the parent scope.
39. **Done (#306).** **A `REFERENCE TO` global bound to another shared global bypasses its lock (found by item 18's review).** In a
    threaded build, `gr REF= s` (both CONFIGURATION globals) reaches `s` without `s`'s lock, and `gr.q + gr.P`
    reads the binding twice, so a rebind by another task between them mixes targets. **Decided (user, 2026-12-06):** lock the target —
    each access through a shared reference takes the bound global's lock, reading the binding once per statement.
40. **Done (#306).** **An unbound `REFERENCE TO INT` global's fault names nothing (found by item 18's review; predates it).**
    `x := ri + 1` faults "Null reference dereference in REFERENCE TO" without the reference's name or the line.
41. **A PROPERTY getter calling a library base METHOD fails g++ (found by item 19's review; predates it).**
    `P := GR(k := 4)` in a getter: "passing 'const D' as 'this' argument discards qualifiers". An in-unit base runs.
    **Merged (#320, `674c511`):** the getter becomes a non-const member when a library base's method changes the instance.
42. **A value-less METHOD or an ACTION used as a value reaches g++ (found by item 19's review; predates it).**
    `v := gr(k := 2)`: "no match for 'operator=' … and 'void'". Library archives list ACTIONs as methods.
    **Merged (#322, `6cb8f1f`):** refused, "METHOD 'GR' returns no value: call it as a statement". Still missed: a library
    METHOD through an array element or a pointer (`arr[0].Bump(k := 1)`, `p^.Bump(…)`).
43. **A PRIVATE base METHOD called from a derived FB reaches g++ (found by item 19's review; predates it).** "is
    private within this context": the checker does no access check on methods. **Merged (#324, `71de000`):** refused in
    every mode (bare, `THIS.`, `SUPER.` calls; library PRIVATE/PROTECTED methods). Still missed: inside an FB-call
    argument, a PROPERTY setter's body, and a library PRIVATE method through an array.
44. **A user FUNCTION and a library base METHOD of one name (found by item 19's review; predates it).** With
    `FUNCTION GR(z)` and a library base `METHOD GR(k)`, the analyzer checks the call against the FUNCTION while the
    generated code calls the method: `GR(k := 5)` is refused, `GR(z := 5)` runs the method. **Merged (#326,
    `6701034`):** the checker now sees a library block's methods, so the call is checked against the method.
45. **`MOVE` of an ARRAY into a scalar fails g++ (found by item 32's work; predates it).** `i := MOVE(a)` with
    `a : ARRAY OF INT` and `i : INT` compiles in ST and fails the C++ build. **Merged (#328, `f3a4238`):** refused in
    every mode, both ways, as `i := a` is; a user FUNCTION MOVE is left alone.
46. **MIN, MAX and LIMIT of a ULINT beside a signed operand compare unsigned (found by item 34's review; predates
    it).** `MAX(u, l)` with `u : ULINT := 14` and `l : LINT := -5` gives -5, with only a narrowing warning.
    **Merged (#330, `ed17749`):** wider than first recorded (UDINT, ULINT and bit strings beside a signed operand).
    Values unchanged; a signed variable warns (an error under --strict), a negative constant beside ULINT or LWORD is
    refused. A test builds all 152 pairings and requires a diagnostic exactly where the value is wrong.
47. **A pointer from a call compared with a REAL still fails g++ (found by item 35's review; predates it).**
    `GetP(ADR(x)) = 1.5`, `f.GetP() = 1.5`, a property `f.PP = 1.5`, a SEL/MUX/LIMIT of REALs beside a pointer,
    `THIS = 1.5` and `p * 2 = 1.5` compile in ST and fail g++ ("no match for 'operator=='"). **Merged (#332,
    `b0c0aa8`):** all refused; the SEL/MUX/LIMIT-of-REALs form was already refused on development.
48. **`THIS.rf.P` through a `REFERENCE TO` FB member fails g++ (found by item 37's work; predates it).** Own or
    inherited reference alike, `THIS.rf.P := 4` calls `set_P` on the reference wrapper; `rf.P` without THIS builds.
    **Merged (#334, `aeab7a6`):** `THIS.rf.P` and `SUPER.rf.P` reach the bound FB, as `rf.P` does, for an in-unit or
    library base.
49. **Two libraries' globals can share one C++ name with no diagnostic (found by item 36's work).** Two independent
    libraries each declaring a global `SQRT` both emit `SQRT__`. **Merged (#336, `28a2e45`):** a program that needs
    both is refused, naming both globals and the C++ name; one that needs only one library's builds.
50. **`--test` spells a library global by its declared name (found by item 36's work).** `ctx.assert_eq(SQRT…)` in
    generated test code names the ST name, not the C++ one. **Merged (#338, `0d4554c`):** a TEST reads and writes a
    library global through the C++ name the program uses.
51. **Inherited-reference uses that still fail g++ (found by item 37's review; predate it).** A library private VAR
    `rp`, `rf.M(5)`, `rf(i:=21)`, a VAR_IN_OUT `TAKE(RF)`, `SUPER^.rf.P`, `CONCAT(rstr, …)`. **Merged (#340,
    `db3798f`):** each reaches the bound object, base in the unit or in a library (`SUPER^.rf.P` already did).
52. **Lock gaps left by item 39.** Local and FB-member references to a shared global, bit writes and reads, the
    initial binding, ADR / VAR_IN_OUT / `lr REF= gr`, and lost updates on `gr.a := gr.a + 1` across tasks.
    **Decided (user, 2026-12-06):** read-modify-write stays two locked steps, as for a plain shared global
    (`s.a := s.a + 1`); the fork's docs say so. Fix only the accesses that skip the lock. **Merged (#342,
    `331f1b0`):** local, member and input references, conditions, bits, the initial binding, ADR / VAR_IN_OUT /
    `REF=` all take the lock; two tasks under ThreadSanitizer show no race.
53. **A plain composite global indexed by another may deadlock in a threaded build (inferred by item 39's work).**
    `s.arr[s2.a]` in one task against `s2.arr[s.a]` in another. Reproduced (a hang, 3 of 3; TSan lock-order
    inversion). **Merged (#352, `1f78879`):** such an index is read before the target's lock.
54. **A subrange `REFERENCE TO` binds a converted temporary (found by item 39's review; predates it).** `y := rsr + 1`
    gives 1. Wider: `:= REF(sr)` and a VAR_INPUT `REFERENCE TO SRT` failed g++. **Merged (#346, `6186c14`):** the
    reference binds the variable itself, and a write through it is range-checked.
55. **A comparison of UDINT and DINT compares unsigned (found by item 46's work; predates it).** `ud > d` with
    `ud := 14`, `d := -5` gives FALSE, with no diagnostic. **Decided (user, 2026-12-06):** compare by value and
    warn (an error under --strict); a ULINT or LWORD beside a signed operand also gives the value, through a
    runtime helper, since no wider type exists. GT/GE/EQ/LE/LT/NE too. **Merged (#344, `b93d8ba`):** 960 pairings
    built and run give the true value; `EQ(UDINT#16#FFFFFFFF, -1)` is now FALSE (a release-note item).
56. **Test mode: non-public methods and program members (user report and call, 2026-12-06).** A TEST calling a
    same-project FB's PRIVATE or PROTECTED method passed the check and failed g++ ("is private within this context");
    `MAIN.m` in a TEST was refused ("declare a variable of type 'MAIN' first"). Decided (user, 2026-12-06): test mode
    allows both. `MAIN.x` names one program instance whose state carries across tests, as globals do (the fork's
    TESTING.md). A library FB's non-public methods stay refused, at analysis. **Merged (#314, `95fa9e7`); the toolkit
    pins it.**
57. **Test-mode gaps left by item 56 (found by its work; predate it).** A test can read a library FB's PRIVATE
    property (the library manifest does not record property visibility; fixing it changes the archive format). In a
    test, `p.g` (`p : MAIN`, `g` its VAR_EXTERNAL) and an unknown member (`a.zz`, `MAIN.fa.zz`) pass analysis and
    fail g++. A library private method on an array element (`arr[1].LPriv()`) is not refused at analysis. A
    test-only program instance gets a test variable's FB_init, not production's start-up segment.
    **Decided (user, 2026-12-07):** archives record each property's visibility as an optional field, with no
    format-version bump; an older archive without it reads as public, as today. **Merged (#350, `0bcef31`):**
    a library PRIVATE/PROTECTED property is refused in tests and production; `p.g`, unknown members and
    `arr[1].LPriv()` are refused before g++; the start-up difference was not real.
58. **`THIS` compared with anything fails g++ (found by item 47's work; predates it).** Codegen writes `THIS` as
    `(*this)`, so `THIS <> 0` and `THIS = p` fail ("no match for 'operator!='"). Item 47 refuses only `THIS` beside
    a REAL, STRING or BOOL. **Merged (#348, `2ba17a2`):** a bare `THIS` compared is `ADR(THIS)`.
59. **A VAR_IN_OUT of type `REFERENCE TO` given a reference fails g++ (found by item 52's work; predates it).**
    `f(io := gr)` for an FB and `Fn(v := lr)` for a function, where the argument is itself a `REFERENCE TO`. **Merged
    (#354, `8e43b4a`):** the parameter aliases the caller's reference; a POINTER/REF_TO argument or another
    FB/STRUCT type is refused; library METHOD reference in-outs, broken for every argument, work too.
60. **A library compiled on its own does not lock its local references to shared globals (item 52's limit).**
    Item 52 locks a local or member reference only in a unit with a `REF=`/`REF()` of a CONFIGURATION global; a
    library has none, so one of its FBs given a reference bound to a shared global reaches it unlocked.
    **Decided (user, 2026-12-07):** a library's references are always lock-capable (a reference not bound to a
    shared global carries no lock, so it costs a null check); non-threaded builds unchanged. **Merged (#356,
    `2dc47ae`):** a library compile always locks; TSan shows no race; bundled libraries unchanged.
61. **Subrange references item 54 left (found by item 54's work).** `REF_TO SRT` (`REF(sr)` has no matching
    overload, g++ fails); a `REFERENCE TO` an alias of a subrange (`TYPE SRA : SRT`) is still refused as "not
    supported yet"; subrange types from a library are not seen as subranges by the reference codegen. **Merged (#358,
    `1f5fd60`):** `REF_TO SRT`, a reference to an alias of a subrange, and library subranges.
62. **`THIS` and FB-instance operands item 58 left (found by item 58's work).** `xw := THIS` / `lw := THIS` (an
    `__XWORD` or LWORD target) still fail g++; under iec-3 (no `pointer_to`) a `THIS` comparison still fails g++,
    and comparing any FB instance (`o = 0`, `o = o2`) gets no type error and fails g++ in default mode too;
    MAX/MIN/LIMIT/SEL/MUX of `THIS` are not covered. Fixed on `bugfix/s20-this-instance-operands`: `xw := THIS` and
    MAX/MIN/LIMIT/SEL/MUX of `THIS` use its address; comparing FB instances or ARRAYs is refused (TwinCAT
    refuses it; the hint names `ADR`); iec-3 `THIS` comparisons are refused. **Merged (#360, `5e3af63`).**
63. **A test cannot name a global declared inside a CONFIGURATION (found by item 57's work).** "Undeclared variable
    'g'"; so the hint item 56 gives for `MAIN.g` (and item 57 for `p.g`), "a test names the global itself", does not
    help there. **Merged (#362, `7d209dd`):** a test reaches CONFIGURATION/RESOURCE globals (one
    instance, locked when threaded); a test writing a CONSTANT global is refused.
64. **A user FUNCTION as an index can still nest two globals' locks (found by item 53's work).** `s.arr[F()]`
    where F reads `s2` through a VAR_EXTERNAL takes S2's lock inside S's; item 53 hoists only indices that name the
    other global (or pass it as an argument). Needs analysis across functions. **Merged (#364,
    `bad5e77`):** calls in an index are followed; one reaching another shared global is
    read before the lock.
65. **`gs.r REF= g` fails g++ (found by item 59's work; predates it).** A `REF=` on a REFERENCE TO field of a
    composite CONFIGURATION global, bound to a shared global: `iec_bind_shared` is given an rvalue. Fixed on
    `bugfix/s20-shared-field-ref-bind`: the bind happens in place under the composite global's lock (`gs.r REF= lv`
    silently bound a copy too); item 67's warning was spurious for `gr`/`lr REF= g` and is dropped there. **Merged
    (#366, `54cb8ab`).**
66. **A VAR_IN_OUT `POINTER TO DINT` given a `REFERENCE TO DINT` copies the value (found by item 59's work).** It
    compiles and puts the target's value into the pointer; it should be refused. Fixed on
    `bugfix/s20-pointer-inout-ref-arg`: a reference, a non-address variable or a pointer of another pointee given to a
    POINTER TO / REF_TO in-out is refused, library METHOD/FUNCTION calls included. **Merged (#370, `fee2626`).**
67. **A possibly spurious "REF= … not serialized" warning (found by item 59's work; not confirmed).** In a two-task
    configuration, `gr REF= g` warns that the shared global's REF= is not serialized, though the code uses
    `iec_bind_shared`. Confirm against development first. Confirmed spurious; fixed with item 65. **Merged (#366).**
68. **A shared STRUCT global passed straight to an FB's `REFERENCE TO` input fails g++ (found by item 60's work;
    predates it).** `f(r := s)` emits `ref_bind(S->with_lock(... return (*__glk); ))`, an rvalue ("cannot bind
    non-const lvalue reference"); `lr REF= s; f(r := lr)` works. Fixed on `bugfix/s20-shared-struct-ref-input` (stacked on
    item 65): a shared global, its member or element, given to any REFERENCE TO input binds its storage with its
    lock; scalar globals and function/method inputs failed the same way and are fixed too. **Merged (#368,
    `6148df4`).**
69. **A program's store into a library subrange variable is not range-checked (found by item 61's work; predates
    it).** Direct or through a reference; stores inside the library block are checked. The archive records only the
    low bound (`subrangeLow`), so a check needs the upper bound too. Fixed on
    `bugfix/s20-library-subrange-store`: no archive field needed (the library header has carried `<T>_MAX` since
    long before `subrangeLow`); a program's stores into library subranges are checked like a local's. **Merged (#372,
    `50442b2`).**
70. **References item 61 left (found by its work).** `ARRAY OF REF_TO SRT` / `ARRAY OF REFERENCE TO SRT` do not hold
    the element raw (untested); a `REFERENCE TO`/`REF_TO` a plain alias (`TYPE MI : INT`) stays refused or fails g++,
    though the same `IEC_RAW` approach could serve it. Fixed on `bugfix/s20-ref-arrays-plain-alias`:
    reference arrays of a subrange hold the element raw; a reference to a numeric/bit/BOOL/time alias binds (an
    `IEC_RAW`-free view through the runtime's layout-checked `iec_var_at`); `r REF= q^` (q REF_TO SRT) fixed too. **Merged
    (#374, `a3436ba`).**
71. **Address and instance operands item 62 left (found by its work; predate it).** `SEL(c, ADR(x), ADR(x)) = ADR(x)`
    and `MAX(ADR(x), xw) = ADR(x)` (a selected address compared with an ADR) fail g++; `F(x := o)`, an FB instance
    given to an LWORD input, is not refused; `MAX(a1, …)` with an ARRAY argument is not checked. Fixed on
    `bugfix/s20-address-instance-operands`: selected addresses compare with an ADR; an FB instance into an
    elementary input, and ARRAY operands of standard functions, SEL/MUX and operators, are refused.
72. **Accesses through a reference field reach a shared global unlocked (found by item 65's work; predates it).**
    `gs.r := 7` writes g under gs's lock only; `x := gs.r` reads outside any lock; a local struct's `ls.r` likewise.
    Single-threaded values are right; under `STRUCPP_THREADED` a second task using g races. Needs member-chain
    reference accesses routed through `iec_ref_read`/`iec_ref_store` as item 52 did for locals.
    Fixed on `bugfix/s20-ref-member-locks` (with item 73): an access is split at its first REFERENCE TO member; the
    binding is read under the composite's lock, the target read/stored under its own; item 65's warning is dropped. Merged (#404, `4afdf28`).
73. **A target reached through a global's reference member (found by item 68's work; predates it).**
    `f(rd := g.r.a)` (`g.r` a REFERENCE TO) given to a REFERENCE TO input fails g++; `lr REF= g.r.a` builds but binds
    under g's lock, not the lock of the global the target lives in.
    Fixed on `bugfix/s20-ref-member-locks`: runtime `iec_ref_member` carries the target's lock; both build and bind
    under it. Merged (#404, `4afdf28`).
74. **User FUNCTION inputs have no general argument type check (found by item 71's work; predates it; FB and METHOD
    inputs have the same gaps).**
    `Fl(x := s)` (a STRUCT into an LWORD input), `Fc(x := i)` and `Fst(x := o)` (a mismatch at a STRUCT or FB input)
    reach g++ unrefused. Fixed on `bugfix/s20-function-input-types`: a STRUCT/UNION, FB instance or ARRAY into an input
    it has no conversion to, an unrelated FB or a scalar into an FB input, are one error in every mode on FUNCTION,
    FB, METHOD and library calls; a derived FB into a base input stays accepted. **Left:** an FB whose EXTENDS chain
    reaches a library block is never judged unrelated. Merged (#396, `48ca0e0`).
75. **SEL/MUX of a named ARRAY type beside an inline ARRAY of other bounds (found by item 71's work).** Not judged,
    because the named type's shape is not compared; fails g++. Fixed on `bugfix/s20-sel-named-array` (stacked on item 71):
    a named ARRAY type or alias is judged by its bounds and element type, as an inline ARRAY is. **Left:** a STRING
    element's length and a pointer element's target are not compared (inline ARRAYs too). Merged (#400, `165f19c`).
76. **Pointer and REF_TO operators item 26 left (found by its work; predate it).** `lw := p * 2` (a bare POINTER TO
    operand), `x := -r` and `b := r > r2` (REF_TO) pass the checker and fail g++. Fixed on `bugfix/s20-pointer-ref-operators` (stacked on item 26):
    `* / MOD **` and unary `- + NOT` on a POINTER TO, unary `- + NOT` on a REF_TO, and ordering a REF_TO against an
    address are one error each; item 47's e2e wrongly expected `p * 2 = 0` to build and is corrected. Merged (#402, `556835e`).
77. **Instance and reference operands item 28 left (found by its work; predate it).** An FB instance given to a
    REF_TO input (`t(rt := f)`) is accepted and fails g++ (`r := f` is refused); `rb = ADR(d)` (a base REF_TO
    against a derived address) fails g++; a METHOD call on a VAR_IN_OUT FB (`io.Add(1)`) fails g++. Fixed on
    `bugfix/s20-instance-ref-operands`: a value (instance, STRUCT, ARRAY, STRING, REAL, BOOL) into a REF_TO input is an
    error in every mode; `rb = ADR(d)` and `ADR(x) = r` now build, as `rb = REF(d)` did; the VAR_IN_OUT METHOD call
    acts on the caller's instance. **Reported again by the user 2026-12-07** (found while prototyping mocks): on
    development every METHOD/PROPERTY use through a VAR_IN_OUT FB fails g++ (`IEC_INOUT<FB_AXIS>` has no member
    `MOVE`); on this branch statement and expression calls, outputs, properties, a VAR_IN_OUT of a METHOD and a
    derived instance all compile. Gated right after item 28, ahead of 29–31. Merged (#390, `fd37884`).
78. **REF_TO comparisons of unrelated types (found by item 77's work; predate it).** `rb = ro`, `rd = rb`,
    `rd = ADR(f)`, `rb = ADR(i)`, `rb = pb`, `rb = REF(i)` have no type check and fail g++; `rb = SEL(c, ADR(d),
    ADR(d))` selects an integer and fails g++.
    Fixed on `bugfix/s20-ref-compare-types`: unrelated targets refused in `=`/`<>`/EQ/NE;
    related ones (same, or derived either way) now build; same-C++-storage pairs (DWORD/UDINT …) stay accepted, though
    `rdw := rud` is refused; the SEL case builds with item 71. **Decided (user, 2026-12-07):** same-storage pairs
    are refused too (`rdw = rud`, `rdw = REF(ud)`), as the assignment is; done on item 85's comparisons branch
    (`396c400`), which also refuses `raw := REF(au)` (REF_TO ARRAY OF WORD given ARRAY OF UINT). Item 78 merged (#406, `08b0dba`).

**Known gaps scheduled (user 2026-12-07: "Schedule the known gaps").** Left by items 25, 26/76, 69, 70, 74 and 75;
each is worked after its parent merges or on top of its branch. Re-probe each on the head first.

79. **Enumerator/variable clashes item 25 left.** A value of two enumerations, a library enumeration, a global
    variable and an inherited member get no clash warning; in an `EXTENDS` FB a base member named like an enumerator
    is the enumerator in a statement too; a CASE label naming such a variable (`CASE x OF E2:`) is accepted and
    fails g++. Fixed on `bugfix/s20-enum-clash-scope`: item 25's rule covers all five; a
    CASE label on an enumeration selector is the enumerator; a file-level VAR_GLOBAL so named stays refused (your
    call A). At an initial-value position expecting one of two enumerations that have the value, the warning names
    that one; item 25's "no warning for a value of two enumerations" test is dropped (item 79 warns there).
    **Left:** a CASE label naming any non-constant variable is accepted and fails g++; at a position expecting an
    inline enumeration the warning can name another enumerator than codegen uses. Merged (#408, `8f7dcb4`).
80. **Library subrange stores item 69 left.** An ARRAY field of a library STRUCT is not resolved (its stores are
    unchecked); a library subrange whose low bound is not an integer literal has no `subrangeLow` (unchecked); an
    in-range constant store still gets a runtime check.
    Fixed on `bugfix/s20-library-subrange-fields`: ARRAY fields are stepped into; a subrange with no `subrangeLow`
    (bounds of literals only, or past 2^53; bounds naming constants were already recorded) is checked against the
    `_MIN`/`_MAX` its header declares; an in-range constant skips the check. Merged (#410, `3f1a75f`).
81. **Reference to a STRING or enumeration alias (item 70 left).** A `REFERENCE TO`/`REF_TO` a STRING or enumeration
    alias stays refused; numeric/bit/BOOL/time aliases bind since item 70.
    Fixed on `bugfix/s20-ref-string-enum-alias`: STRING/WSTRING aliases bind via `iec_var_at`
    (now also alignment/layout-checked), enumeration aliases bind directly; an S18 test that pinned the refusal of
    REF= to a library STRING alias now expects it accepted. **Left:** CHAR/WCHAR and STRUCT aliases. Merged (#412,
    `0f77a52`).
82. **FB inputs whose EXTENDS chain reaches a library block (item 74 left).** Never judged unrelated, so an unrelated
    FB given to such an input still reaches g++.
    Fixed on `bugfix/s20-fb-input-library-base`: the chain is followed through library blocks of
    archives that record their base (no format change). **Left:** older-archive and native-source blocks. Merged (#414,
    `c12493a`).
83. **SEL/MUX ARRAY elements item 75 left.** A STRING element's length (`STRING(10)` beside `STRING(20)`) and a
    pointer element's target (`ARRAY OF POINTER TO INT` beside `… TO DINT`) are not compared; both fail g++, inline
    ARRAYs too. Fixed on `bugfix/s20-sel-array-elements`: an element is keyed by
    its name, reference levels and STRING length (none = 254); named pointer ARRAYs are judged too. Merged (#416,
    `1a368fc`).
84. **Address arithmetic message item 26/76 left.** The narrowing message for `TO_LWORD(r) + 4` stored into a
    narrower target; re-probe on the heads of items 26 and 76 and align it with their texts.
    Fixed on `bugfix/s20-address-arith-message`: integer targets were right; `p2 :=
    TO_LWORD(p) + 2` into a POINTER TO wrongly warned of narrowing to the pointee, and `r2 := TO_LWORD(r) + 4` was an
    error while `lw + 4` warns; both now match the plain-integer forms. **Left:** the POINTER TO input path. Merged (#418,
    `8f72c4a`).
85. **Leftovers of items 72–73 and 78 (found by their work; predate them).** A statement reaching one member
    reference twice (`gs.r := gs.r + 1`) reads its binding twice; a reference inside the target (`gs.ri.r2.x`) is
    reached under the first target's lock only; item 64's callee analysis misses a callee's struct local with a
    reference member; `THIS.r`/`SUPER.r` paths are unchanged. Comparisons and assignments that fail g++ unrefused: a
    subrange REF_TO against its base, named ARRAY targets of other bounds, REF of an interface variable, two-level
    references, a REF_TO an INT alias against REF_TO INT.
    Comparisons fixed on `bugfix/s20-ref-compare-rest` (ported onto development's split REF_TO store check; `ADR(THIS)`
    in a comparison is the instance's address): storage held alike (a subrange and its
    base, an alias) compares, the rest is refused; `ri := REF(s)` and `rai := REF(ai4)` (accepted, failed g++) are
    refused; REF_TOs of two interfaces compare instances. **Left:** `rf = ADR(itf)`, `ADR(itf) = ADR(it2)`, ARRAYs of
    subrange elements and library subrange targets. Comparisons merged (#422, `b2073d7`).
    Locks fixed on `bugfix/s20-ref-member-locks-rest`: a binding is read once per statement,
    nested references take each target's lock (also `lr.r2`), the callee analysis counts structs holding a reference,
    `THIS.r`/`SUPER.r` are locked. **Left:** `ADR(gs.r)` gives the wrapper's address; a call in an index prefix. Locks
    merged (#420, `3072266`).
86. **`CONCAT(ar[i]^, 'k')` over an `ARRAY OF REF_TO STRING(n)` fails g++ (found by item 81's work; predates it).**
    The literal is cast to a type that does not exist (`IEC___INLINE_ARRAY_STRING`).
    Fixed on `bugfix/s20-concat-ref-string-elem`: codegen's type fallback now follows subscripts (also FIND, WSTRING,
    POINTER TO, named and STRUCT field arrays, 2-D). Merged (#424, `40c41fb`).
87. **Library subranges item 80 left (found by its work; predate it).** A variable of a library subrange with no
    `subrangeLow` starts at 0, below its low bound (`LSRX C{};` with low 2): a silent wrong initial value. A library
    ARRAY alias of a subrange (`x : LARR; x[1] := v`) is not range-checked.
    Fixed on `bugfix/s20-library-subrange-init`: such subranges start at their low bound, local
    ones too (they also started at 0); the library compiler records `subrangeLow` for them; library ARRAY alias stores
    are checked. Merged (#426, `fa5f84a`).
88. **Typing through `ar[i]^` (found by item 86's work; predate it).** The checker's subscript step drops the
    element's REF_TO, so `ar[i]^ := 5` (an INT into a STRING element) passes and fails g++ (`n := ar[i]^` is
    refused); fixing it changes how every `ar[i]^` is checked. `ARRAY OF ARRAY OF REF_TO STRING` does not parse.
    Fixed on `bugfix/s20-ar-deref-typing` (`3b621b8`): the checker's dereference step types `ar[i]^` through the access
    chain (`reachedPointee`, `type-checker.ts`), for REF_TO/POINTER TO elements, 2-D, named ARRAY types, STRUCT member
    arrays and `pa^[i]^`; each gets the diagnostics of the plain `r^`. Newly refused (built before): a STRING into an INT
    element through a reference (`ai[i]^ := 'abc'`); newly warned by default: `IF ai[i]^ THEN`, narrowing stores.
    Corpus differ=0. The nested-array parse is item 94. **Left:** `^^` (also plain `rr^^`) stays untyped; `pa^` as a
    whole ARRAY. Merged (#428, `3ae32f0`).
89. **Subranges item 87 left (found by its work; predate it).** A subrange bounded by a CONSTANT past 2^53
    (`LINT(BIG..BIG + 10)`) does not build: `constexpr LINT_t X_MIN = BIG;` calls a non-constexpr conversion, and the
    local `_MIN` line is emitted before `BIG`. A local bound with a typed literal (`INT(INT#1 + 2..10)`) is not folded
    for STRUCT fields, globals and ARRAY elements, which start at 0.
    Fixed on `bugfix/s20-subrange-const-bounds`; merged (#430, `4328629`): `resolveArrayBounds` (`array-bounds.ts`) folds
    such bounds in BigInt to an exact literal, so `_MIN`/`_MAX`, start values of locals, STRUCT fields, globals, ARRAY
    elements, FB members and CONFIGURATION globals are exact (INT64's minimum as `(-9223372036854775807LL - 1)`); a
    named bound past 2^53 with no exact value in the base type is refused. Corpus differ=0. **Left (predate it):** a
    VAR_INST member of any subrange starts at 0 (`collectVarInstMembers`, `codegen.ts:4621`, no `scalarTypeInit`); a
    literal bound `LINT(-9223372036854775808..0)` emits `-9223372036854775808ULL`, a g++ narrowing error in braces.
90. **MOCK on an instance of a library FUNCTION_BLOCK fails g++ (user report 2026-12-07, found while prototyping
    mocks).** `MOCK m.t` on a `TON`/`CTU` (bundled `.stlib`) or a block from a user-compiled `.stlib` gives
    `'class strucpp::TON' has no member named '__mocked_'`; a project FB mocks fine. Library FB classes carry no mock
    hooks. Fixed on `bugfix/s20-mock-library-fb` (`5d0983f`): a `--test` build adds the hooks to each library FB's
    stored C++ as it is written out (`library-mock-hooks.ts`); without `--test` the output is byte-identical; an
    archive the hooks cannot be added to gives a test-file error naming the library. Also fixed: MOCK on a path
    through a PROGRAM-typed variable (`m.cell.axis.power`) was refused. Merged (#392, `38db1c6`).
91. **A user library declaring a block the bundled libraries also declare emits the class twice (found by item 90's
    work; predates it).** A user `.stlib` with `MC_Power` beside the bundled plcopen-softmotion `MC_Power` fails g++
    (redefinition). This bears on mock packs of motion blocks. **Decided (user, 2026-12-08):** the user's library
    wins — its declaration replaces the bundled one, with a warning naming both libraries. In progress on
    `bugfix/s20-library-block-override` (stacked on item 90). Found there: a plain build silently used the bundled
    block (the user's was ignored); 33 of the 76 built-in library POUs use another built-in POU, so a replacement
    must keep the replaced block's whole public interface when such a dependent is used. **Decided (user,
    2026-12-08):** two non-built-in libraries declaring one name (two user libraries, or one and OSCAT, e.g.
    `A_TRIG`) is an error naming both, in every build mode (today: first loaded wins silently, `--test` fails g++).
    **Decided (user, 2026-12-08):** with `library_namespaces` on, today's need-based rule stays (an error only when
    the program needs both), and `--test` builds follow it instead of emitting both. Fixed on
    `bugfix/s20-library-block-override` (`bbd3c0a`); the CLI error for an OSCAT clash says `--no-default-libs` leaves
    the bundled libraries out (no flag drops OSCAT alone, and none is to be added: user 2026-12-08; it declares 564 names). Merged (#398, `dde0463`).
92. **Two libraries declaring one POU name, each reached through its namespace (user 2026-12-08).** Measured on
    development `5c634c1` with two `--compile-lib` archives LA and LB that both declare `FB_X` and `F_X`, under
    `library_namespaces`: the program can use only one library's `X` at a time. `LA.FB_X` builds; `LB.FB_X` is refused
    ("'LB.FB_X' names the 'FB_X' of library LB, but library LA also declares 'FB_X' and its one is used; a name two
    libraries declare cannot be qualified"), because `NS.X` is rewritten to the bare `X` before analysis and every
    library's C++ shares namespace `strucpp`. Needing both (`LA.F_X(1)` beside `LB.G_B(1)`, `G_B` calling LB's
    own `F_X`) is "'F_X' is declared by the libraries 'LB' and 'LA', and this program needs each one's: they cannot
    share one C++ name". Nothing is miscompiled: when one is needed it is the right one. Unqualified `F_X` takes the
    first `-L` path's. **Decided (user, 2026-12-08):** two libraries declaring the same POU name, each used through
    its namespace, must build. Why: the TwinCAT library stub packs (R23) ship each TwinCAT library as a `.stlib` with
    real C++ definitions (empty bodies), and TwinCAT libraries declare the same names; a program qualifies them.
    Both libraries' C++ must then compile and link side by side, so each library's C++ goes in its own namespace (the
    manifest's C++ namespace, `--lib-namespace`), `NS.X` resolves to that library's declaration, and a library's own
    calls bind to its own. The rule holds for a library given as sources too. Settled by item 98 (user 2026-12-08): an
    unqualified `X` two libraries declare warns as ambiguous, naming the first `-L` path's library it takes. In progress on `feature/s20-two-library-same-name`:
    the second library's clashing POU is renamed `X__LB` in C++ only when both are needed (`clash-renames.ts`), so
    programs without a clash are byte-identical; FUNCTION, FB (methods, EXTENDS), STRUCT, enum and subrange, from
    `.stlib` or sources; merged (#432, `4be11a7`) after three reviewer passes (the first found a silent wrong value in a library
    compile, now refused). **Left:** a global or INTERFACE two libraries declare is still refused, as is
    one with its own `cppName` or beside a same-named standard function; a test file does not lower `NS.X`.
93. **ANY and ANY_* as a declared input type (user 2026-12-08).** On development `5c634c1`, `VAR_INPUT v : ANY;` in a
    user FUNCTION is "Undefined type 'ANY' in FUNCTION 'F_Any'"; `ANY_NUM` likewise. ANY/ANY_* exist only as
    constraints on the standard functions' parameters (`std-function-registry.ts`). TwinCAT library FUNCTIONs declare
    such inputs (the callee gets a descriptor: value pointer, size, type class, `__SYSTEM.AnyType`), so a stub `.stlib`
    (R23) keeping that signature cannot compile. **Decided (user, 2026-12-08):** the full descriptor — a body reads
    the value pointer, size and type class (`__SYSTEM.AnyType`), as in TwinCAT. A constant or expression passed to an
    ANY input is refused in every mode, as TwinCAT does (user 2026-12-08). Merged (#434, `ea3e5fe`) after five reviewer
    passes. **Left:** ANY on FUNCTION_BLOCK and METHOD inputs (item 95).
94. **Arrays of arrays (user 2026-12-08, found by item 88's work).** `ARRAY[0..2] OF ARRAY[0..1] OF INT` is a parse error
    ("Expected `Identifier`, found `ARRAY`"). IEC 61131-3 does not allow it (an element is a type name); TwinCAT and
    CODESYS accept it as an array of arrays, indexed `a[i][j]`. A named inner ARRAY type works today. Needs the parser's
    `arrayType`, the type model (`elementTypeName`, ~232 uses in `src/`), initializers and codegen; lowering to a
    synthesized named TYPE is one route (its naming in messages to be settled). Likely a dialect feature, refused
    under `--dialect iec-3`. Merged (#440, `4881fb4`) after seven reviewer passes: each inline inner ARRAY becomes a
    synthesized TYPE (all-literal ones shared; one naming a constant gets one per declaring POU, resolved in that POU's
    scope like a plain declaration); VAR_EXTERNAL matches its global by resolved shape; messages show the type as
    written; built-in `iec-3` refuses it. **Left:** an inner `ARRAY[*]` and an array of arrays in a test file's VAR
    are refused; a TYPE named with the compiler's `__INLINE_ARRAY_` prefix shows as an array in messages.
95. **ANY inputs on FUNCTION_BLOCKs and METHODs (user 2026-12-08, left by item 93).** Item 93 supports `ANY`/`ANY_*`
    only as a FUNCTION's VAR_INPUT; TwinCAT also allows it on FB and METHOD inputs, refused here because an FB keeps its
    inputs between calls (the descriptor's pointer must stay valid). Needed by the library stub packs. Merged (#442,
    `d491b1f`) after seven reviewer passes and three on the CASE-label scan: an FB keeps the descriptor in the instance
    (undefined once the caller's variable is gone, as in TwinCAT); FB, METHOD and INTERFACE METHOD inputs, library ones
    too (`anyInput`, formatVersion 3); a shared global passed in warns as `ADR` does; a REFERENCE TO is passed at its
    referent (also fixed for FUNCTIONs); `__SYSTEM.TYPE_CLASS` values are qualified-only; CASE label lists of any length
    parse. **Left:** a test file cannot pass a value to a generic input yet (refused with one message); messages about a
    library input spell the manifest's name; items 107–114 hold the older bugs the reviews found.
96. **A non-CONSTANT `VAR_EXTERNAL` bound to a `VAR_GLOBAL CONSTANT` is writable (found by item 93's second review,
    predates it).** `VAR_GLOBAL CONSTANT gc : INT := 5` with `VAR_EXTERNAL gc : INT` (no CONSTANT) in an FB: `gc := 3`
    is accepted and writes a `const inline` global (undefined behaviour in C++). IEC wants the external declared
    CONSTANT too. Also `ADR(kc)` of a constant is allowed, so `p^ := …` writes it. **User calls (2026-12-09):** a
    non-CONSTANT VAR_EXTERNAL of a constant global is an error in every mode, even when only read; `ADR` of a constant
    is an error in every mode. **Merged as fork #444 (`eb30d9f`) after six reviews:** both rulings, plus every write
    form (assignment, `=>`, FOR, MOVE, REF=, in-out, calls of a CONSTANT FB instance, a REF= rebinding a reference
    held in a constant) through member, array, STRUCT, dereference, THIS^/SUPER^ and test-file paths; a library
    constant is write-protected like a source one; a VAR_INPUT CONSTANT is constant only in its own instance or a
    PROGRAM. Its follow-ups are items 115–120.
97. **A library block's FB_init work never runs from a program (found by item 92's third review, predates it).** A
    program instance of a library FB skips that FB's FB_init: an FB_init setting `v := 7` gives 7 for a project FB and
    0 from a library, and a library `FB_Y` with a member `inst : FB_Q(s := 3)` gives 0 instead of 300. A silent wrong
    value. Cause: `FbInitPlan` indexes only the unit's own FBs (`fbIndex(ast)`, `fb-init.ts:503`), so
    `fbInitInstanceLines` (`codegen.ts:5944`) emits nothing for a library FB; the library defines
    `__fb_init_members()` but the program never calls it. `fb-init.ts:589` refuses only a library FB instance *with*
    init arguments. **Scheduled (user, 2026-12-08):** next, before item 94. Merged (#436, `bd678e4`) after seven reviewer
    passes and a gate that caught an unguarded archive field: library FB_init runs for program instances, members and
    library globals (`__FB_INIT_GLOBALS_<lib>`, libraries in dependency order); a program global whose creation reads a
    library global before its FB_init is refused, through `fbInitReads` the archive records per block and type.
    **Left:** reads through code an initial value calls are not followed; with `fb_init` off no FB_init runs, library
    ones included, without a warning.
98. **A bare name two libraries declare (user 2026-12-08, settles item 92's open question).** With two libraries
    declaring `X`, an unqualified `X` warns that it is ambiguous and takes the first `-L` path's library, and the
    warning names that library. Today it takes the first silently. Merged (#438, `84da6f9`) after three reviewer passes:
    every body is walked (actions, GET/SET each with its own VARs, initial values, type positions), and a source
    declaration, local, member (inherited ones included, library bases too) or enum value hides the name. **Left:**
    test-file warnings come only from the CLI; the walk is syntactic, so an unqualified library enum value is not seen; an
    ambiguous name as a STRING length or an outer ARRAY bound is not warned (found by item 94's review).
99. **Library global emission order (found by item 97's second review; predate it, fail with fb_init off too).** A
    library global whose block type is declared later is emitted before its class ("incomplete type"); a program
    global initialised from a library global gives "'LG1' was not declared"; libraries passed in reverse dependency
    order give "'FB_D' does not name a type". All fail g++, none is silent. The third case is fixed by item 97 (it emits libraries in
    dependency order), and with fb_init on item 97 refuses the second when the library global has FB_init work. **Merged as
    fork #446 (`52e851c`) after a review and a recheck:** a same-library dependency on a later chunk is left in place
    (the archive's order is the library's header order), except a FUNCTION a global's initial value calls (the
    review's blocker); a program global reading a library global that is emitted late, or naming a library block
    (`POINTER TO FB_Q`), is created after the library's chunks. Its follow-up is item 121.
100. **A library block member named like a renamed name is refused (found by item 98's work, predates it; item 92's
    rename).** lib_c and lib_d both declare a FUNCTION `G_S`; lib_d's `FB_Q_d` has `VAR_INPUT G_S`. A program calling
    the bare `G_S` and declaring a block `EXTENDS lib_d.FB_Q_d` is refused: "Library 'lib_d' has a member named 'G_S',
    like the 'G_S' of library 'lib_d' that is renamed beside another library's: not supported", though the program
    never uses lib_d's `G_S`. A false refusal; fails on `93fca9cc` too. **Merged as fork #448 (`58713fd`) after a
    review and a recheck:** the cause was lib_d's chunk for `FB_Q_d` depending on its library's FUNCTION `G_S`
    because its body reads its own input `G_S`. A chunk's dependencies now leave out a read of a variable or
    property the code declares and a call through a declared block instance; a call by any other local's name, a
    read of a METHOD name and a VAR_EXTERNAL stay (the reviews' blockers). Of the bundled archives only oscat-basic
    changes (40 of 564 chunks lose dependencies on their own locals). **Left:** needing both libraries' `G_S` beside
    lib_d's member `G_S` is still refused; names in an unlowered ACTION or a property's getter/setter VAR blocks are
    not walked (pre-existing); archives built earlier keep the extra dependencies until rebuilt.
101. **Done (#450, `d4550428`).** **A library base found by load order (found by item 98's third review, predates it).** lib_n3 is built against
    lib_n1 and declares `FB_D3 EXTENDS FB_K` (lib_n1's, with input `F_S`); lib_n2, loaded earlier, also declares
    `FB_K`. A program block `EXTENDS FB_D3` is type-checked against lib_n2's `FB_K`: `u(F_S := 3)` fails "FB_U has no
    input or output named F_S", while the generated C++ uses lib_n1's. A false refusal. Not started; queued after item 100.
102. **Done (#452, `92cd515d`).** **A library alias type's default is dropped (found by item 97's seventh review, predates it).** A library
    `TYPE TI : INT := lg.q; END_TYPE` gives a program `g : TI` no initial value (`inline TI G{};`); a library STRUCT
    field of type `TI` keeps it. To confirm with a constant default (a silent wrong value if so). Not started; queued
    after item 101.
103. **Done (#454, `e98e4b39`).** **A named `ARRAY[*]` type as an array element fails g++ (found by item 94's work, predates it).** With
    `TYPE T : ARRAY[*] OF INT; END_TYPE`, an `ARRAY[0..1] OF T` lowers the element to `IEC_INT`. Item 94 refuses the
    inline form `ARRAY[..] OF ARRAY[*] OF …`. Not started; queued after item 102.
104. **Done (#456, `9a48df98`).** **A library's named ARRAY TYPE is not known as an array (found by item 94's reviews, predates it).** With a
    library global of a named ARRAY TYPE, `y := gl[0]` with the wrong type and `gl := b` with other bounds are not
    flagged and fail g++; `REF(ss)` of an ARRAY OF a named ARRAY TYPE into a `REF_TO INT` likewise. Queued after 103.
105. **Done (#458, `97c3c14d`).** **Constants in plain ARRAY bounds resolved in the wrong scope (found by item 94's reviews, predate it).** Silent
    wrong values: a METHOD's own `CONSTANT N` is ignored for its `ARRAY[0..N]` (the FB's N is used); a constant whose
    value names another constant is read in the flat FB+METHOD scope; a library base FB's `VAR CONSTANT` is invisible
    in a derived FB, so a same-named global is used; a `VAR_EXTERNAL p : ARRAY[0..N]` takes a shadowing local N. Also:
    an INTERFACE/METHOD parameter whose shape differs by a local N is accepted, and `STRING(GM)` with
    `GM := SIZEOF(INT)` fails g++. Queued after item 104.
106. **Done (#461, `272838ee`).** **ARRAY gaps g++ catches first (found by item 94's reviews, predate it).** A two-dimensional outer ARRAY of an
    ARRAY element: the flat initializer is refused and the nested one fails g++; `a[0].x` and `a[0](1)` on an array
    element are not checked; a VAR_EXTERNAL's outer bounds are never compared with its global's; a global
    `ARRAY OF POINTER TO INT` is accepted against an external `ARRAY OF INT`. Queued after item 105.

## S18 — S17's follow-ups (user 2026-12-02)

**Status (paused 2026-12-02 by the user, after batch B):** A merged as #241, B as #242 (development `0ca7eec`).
Left: **C** (7 checks and messages), **D** (1, a METHOD with an inline ARRAY result), **E–G**, S18's own follow-ups
(user 2026-12-02: "add the follow ups to S18"), and **H** (derived types and `__QUERYINTERFACE`, user report
2026-12-02), listed below. Decision made on the way (2026-12-02): an untyped
constant ROL/ROR or shift in a comparison takes the other operand's width when it is wider than 16 bits. Resume with
C; re-probe E–G on the development head first (some may close as C/D land).

Scope: the "Found by …" and "Left by …" lists under S17 below, the `start_`/`METHOD start__` note and the #240
recheck findings. **Triaged 2026-12-02 on development `73aa0ec`** (each item probed in default, iec-3 and --strict,
with g++ where the check passed): of 47 items, **20 no longer reproduce**, 1 does not reproduce on a minimal case
(a library METHOD slot mixing a renamed and an unrenamed C++ name; needs a library that already fails g++ — parked),
and **26 are open**; the triage found 2 more (the last two under C), so **28 open**: A 8, B 12, C 7, D 1. The listed
items were all broken before S17.

Closed: index order `a[g] := FG()`, `b[fb.k] := fb.M()` and `p(q => D[g])` match the 2026-12-01 decision (call
first); subrange vs TIME/DATE, `STRING(N)` alias of a local constant, `(r := x)` on a REFERENCE field, `t AND 16#F0`
and BOOL + TIME are now errors; POINTER TO a STRING alias vs 0, in-out in a PROPERTY GET, library STRUCT field `TON`
through an inherited library member, `ADR(f.r)` of an FB_init-bound reference (body; the initial value now warns),
`sp.q^ + li`, INT in-out given a DINT (copy with a warning), `pd^ := ROL(1, 31)`, `ROL(1, 31)` into DWORD,
`(SHL(1, 40) OR 1) + d` into LINT, `LN.NEG` in a bound, `c2 : Cnt` under a base member `Cnt`, a VAR_OUTPUT ARRAY[*]
before the inputs, and a property setter or VAR_EXTERNAL store in FB_init (creation order) all run right. Also
rechecked from S17's "new gaps": `Y : LINT := SHL(1, 40) + 1`, `FO(TRUE)` and GT/EQ/MAX of INT with TIME are fixed.

- **A — silent wrong values:**
  - ROL/ROR of an untyped constant inside arithmetic or logic, or through a conversion or MOVE, still rotates as WORD
    (`lw := ROL(16#1, 40) + 1` 257; `d := ROL(1, 31) + 0` 32768; `ROR(1, 1) OR 0` into LWORD 0;
    `DWORD_TO_LWORD(ROL(1, 31))` and `MOVE(ROR(1, 1))` into DWORD 32768).
  - A negative untyped ROL/ROR input rotates as WORD (`ROL(-2, 1)` into DWORD 65533) — user's call U1.
  - An untyped constant shift into LREAL, or nested in a shift or a multiplication, stays 32-bit
    (`LREAL := SHL(1, 40) + 1` 1; `SHR(SHL(1, 40), 1) + 1` 1; `LINT := SHL(1, 30) * 4` 0).
  - `ADR(r)` in a body, of a global REFERENCE TO, is the reference object's address (`p^` reads garbage).
  - `ps^.r + li` (field of a dereferenced STRUCT pointer, plus a LINT) computes in the integer type: 7, not 7.5
    (a DINT operand and the plain `s.r + li` give 7.5).
  - An FB's VAR_EXTERNAL `start_` beside a member `start` renamed for `METHOD Start` reads the member (151, not 154).
  - An FB_init reading a global that a later-declared instance's FB_init stores sees the old value — user's call U2.
  - A global initial value reading what a PROGRAM instance member's FB_init stores (under a CONFIGURATION) keeps the
    old value with no diagnostic in default mode (#235 refuses the other impossible orders).
- **B — passes the check, then fails g++:**
  - A global FB instance `ge` (C++ `GE_`) with an FB_init.
  - A member renamed onto a METHOD's written name (`start`, `start_`, `METHOD Start`, `METHOD start__`).
  - An interface call to a METHOD the interface only inherits under its own name (`I_X EXTENDS I_B`, `I_B` has
    `METHOD I_X`, `i.I_X()`).
  - `k := MAX(plt + 1, plt) + 0 * pi^` (`IEC___XWORD`); it also stores an address into an INT with no diagnostic.
  - FOR with a TIME, DATE, LTIME or STRING end value (a warning only; Table 72).
  - SQRT of an integer variable — user's call U3.
  - SEL/MUX/LIMIT of STRINGs into an LREAL; `lt := s` (STRING into LTIME).
  - ABS of a BOOL (default and iec-3; --strict refuses).
  - SEL/MUX of a TIME with an LTIME.
  - An in-out bound to a dereference, `F_IO(pi^)`.
  - A VAR_INPUT ARRAY[*] given an array of another element type (DINT for INT) or rank (2-D for 1-D).
  - A FUNCTION with an input `p : ARRAY[..] OF P` and a local of type P (the FB, PROGRAM and STRUCT forms run).
- **C — false refusals and missing or wrong diagnostics:**
  - `GT(x, 5)` with a subrange `x` (named or inline) refused ("expects ANY_ELEMENTARY").
  - A METHOD call result into a VAR_INPUT ARRAY[*] refused ("cannot take a call result"); a FUNCTION result works.
  - `x : INT := f.r.v` as an FB member, `r` never bound: faults at start-up with no diagnostic.
  - The initial-value warning says "only an FB_init binds" when the FB_init binds nothing; the start-up fault text
    spells the path upper-case (`F.R`).
  - Assigning between two library STRUCTs related by EXTENDS: "Cannot assign LB to LS" does not name the relation
    (the local form does).
  - --strict refuses `(SHL(1, 4) OR 1) + d` as "Arithmetic on BOOL" (new; default and iec-3 give 17).
  - `t AND 16#F0` and `b + t` are refused as "Cannot assign BOOL to TIME" instead of naming the operand types (new).
- **D — unsupported forms:** a METHOD with an inline ARRAY result does not parse (the FUNCTION form does with
  `inline_array_result`).

S18's own follow-ups (found doing A and B, and S17 leftovers found going back over #237–#242; all already broken on
development, none a regression; added to S18 by the user 2026-12-02):
- **E — silent wrong values:**
  - A wide constant shift divided by a variable gives 0 (`R4 := SHL(1, 30) * 4 / li`).
  - An untyped constant shift into REAL (not LREAL) is not widened.
  - The FB_init order check misses a non-constant index (`arr[i]` stored, `arr[0]` read, or the reverse): a stale
    read with no warning.
- **F — passes the check, then fails g++:**
  - MAX/MIN of POINTER TO values (`P3 := MAX(P1, P2)`; `MAX(plt, plt)` and `SEL(TRUE, plt, plt) + 1` stored into an
    INT; `MAX(plt + 1, plt)` into an LWORD casts to `IEC___XWORD`; `MAX(p, p)` typed as the pointee).
  - `ADD(b, 1)` of a BOOL in default mode (`b + 1` and `MUL(b, i)` run).
  - `ROL(1, 20) + 0` as an enum value; a CASE label naming a VAR CONSTANT computed with `ROL`.
- **G — checks, messages and limits:**
  - The comparison-width decision does not reach the function forms (`EQ`, `GT`, …) or MAX/MIN/LIMIT/SEL/MUX operands.
  - A subrange operand is not widened in comparisons (`ROL(1, 20) = s` with `s : DINT (0..2000000)`).
  - `REF(r)` of a global REFERENCE TO in a body is refused ("Cannot assign REF_TO REFERENCE TO INT to REF_TO INT").
  - No REAL→DINT narrowing warning (or strict error) on `x := ps^.di + ps^.r`.
  - The FB_init order warning fires when an earlier instance's partial store already covers the read (v7), and a read
    through a pointer (only possibly stale) uses the same text as a certain stale read.
  - A positional argument to a library FUNCTION names the parameter in the archive's upper case (`'P'`).
  - #242's library-slot error spells names as #238's path does (`'i'`, `'START_'`).
  - A STRUCT EXTENDS a library STRUCT that has a field renamed in C++ is refused ("not supported yet").
  - The typed-`p^` re-check (#237) costs time with nesting depth (300 statements under 30 nested `IF plt^`:
    1.1 s → 3.4 s).
  - Notes, no change planned: a library interface reached twice stays refused (user 2026-12-02); libraries built
    since #238/#240 carry `cppName`/`returnArray` manifest fields older compilers ignore — say so in the release note;
    a library METHOD slot mixing a renamed and an unrenamed name stays parked (no minimal repro).
- **H — derived types and interface queries (user report 2026-12-02; probed on the 0ca7eec pin, toolkit 0.12.0):**
  - A derived FB instance passed to an FB_init `REFERENCE TO <base FB>` input passes the check and fails g++
    (`u : FB_User(m := motor)` with `FB_Motor EXTENDS FB_Base` → `FB_INIT(false, false, ref_bind(MOTOR))`: "cannot
    convert 'IEC_REFERENCE_TO<FB_MOTOR>' to 'IEC_REFERENCE_TO<FB_BASE>'"). The same FB type works.
  - The same binding is refused everywhere else ("REFERENCE TO FB_BASE cannot refer to a FB_MOTOR variable":
    `rb REF= motor`, an FB input `fi(r := motor)`). **TwinCAT allows it (user, 2026-12-02)**, so support a derived
    instance for a `REFERENCE TO <base>` in every form, not refuse it.
  - Interfaces: `ib := id` (derived → base) works and `id := ib` is refused, as in TwinCAT. TwinCAT converts base →
    derived only through `__QUERYINTERFACE`. Extending `__SYSTEM.IQueryInterface` is **opt-in per interface**: the
    user adds it only to interfaces they want to convert this way; others stay ordinary interfaces and nothing about
    them changes (user, 2026-12-02). The fork has none of it, and the declaration itself already fails the check:
    `INTERFACE I_Base EXTENDS __SYSTEM.IQueryInterface` → "Undefined type '__SYSTEM.IQUERYINTERFACE' in EXTENDS
    clause", so a project using the pattern cannot be checked at all. Also "Undeclared function '__QUERYINTERFACE'";
    `__QUERYPOINTER` likewise. To add, behind a dialect feature in the twincat3 profile: (1) `__SYSTEM.IQueryInterface`
    as a built-in base interface (accepted in EXTENDS; an FB implementing a descendant gets the query support);
    (2) `__QUERYINTERFACE(itfSource, itfDest) : BOOL` (call form confirmed by the user 2026-12-02:
    `__QUERYINTERFACE(iBase1, iSub1)`, base source first, derived destination second): sets `itfDest` and returns
    TRUE when the instance behind `itfSource` implements `itfDest`'s interface, else FALSE and sets `itfDest` to 0 even when it
    held a valid interface (Beckhoff's own example, `bResult2 = FALSE ... => iSub2 = 0`; not observed on a runtime —
    the user can run a probe on a PLC if wanted); (3) a **source** that does not extend `__SYSTEM.IQueryInterface` is
    refused by TwinCAT whatever the destination (`C0239: Interface I_Plain does not extend __System.IQueryInterface`)
    → an error in every mode; a **destination** that does not extend it builds on XAE although Beckhoff's page says both
    must → a warning by default, an error under --strict (user's XAE probe, 2026-12-02). Interfaces that never meet `__QUERYINTERFACE` are unaffected; (4) `__QUERYPOINTER(itfSource, pDest) : BOOL`, from the user's XAE probe
    (3.1.4026.28, UmRT, 2026-12-02): the source must extend `__SYSTEM.IQueryInterface` (same C0239); `pDest` must be
    a typed pointer — `PVOID` and a non-pointer are refused (`C0241: Second operand of __QueryInterface must be a
    pointer`, the text naming `__QueryInterface` for both operators); the pointee type is NOT checked (`POINTER TO`
    an unrelated FB, INT or a base FB all build with no warning). Online: success → TRUE and `pDest = ADR(fb)`, also
    through `POINTER TO <base FB>` (same address); a null source → FALSE and `pDest` set to 0 even when it held a
    valid address. Fork plan: C0239 and C0241 as errors in every mode (TwinCAT refuses them); a pointee type that is
    neither the instance's FB, nor a base of it, nor matches anything → a warning by default and an error under
    --strict (XAE accepts it, but it yields a wrongly typed pointer). TwinCAT's message names an internal
    `<interface>__Union` type; the fork names the interface as written.

**Decided (user, 2026-12-02): U1 (a), U2 (a), U3 (a)** — the recommended option each time.

**User's call:**
- **U1 — negative untyped ROL/ROR input** (Table 30 takes ANY_BIT). (a) two's complement in the target's width, like
  the 2026-11-30 decision, a warning by default and an error under iec-3/--strict; (b) an error in every mode; (c) keep
  WORD. Recommended: (a).
- **U2 — FB_init order** (FB_init is a vendor feature; IEC sets no order). (a) keep declaration order and warn when an
  FB_init reads a global a later instance's FB_init stores (an error under --strict); (b) reorder instances by
  dependency, as #235 does for initial values, refusing cycles; (c) keep and document. Recommended: (a).
- **U3 — numeric functions of an integer** (`SQRT(i)`; IEC types the input ANY_REAL). (a) accept by default,
  converting to LREAL, an error under iec-3/--strict; (b) an error in every mode. Recommended: (a), checked against a
  real XAE first.

Probes: session scratchpad `s18/p/` (runner `s18/run.mjs`, `s18/all.sh`), not durable.

## S19 — S18's follow-ups (user 2026-12-04)

**Status (2026-12-04):** planned to start once S18 (batch H) closes. Scope agreed with the user: the four items
below, all already broken on development before S18, found while fixing and reviewing S18. Re-probe each on the
development head after H merges before fixing it.

1. **A REF_TO target takes a raw value (g++ fails).** `q : REF_TO FB_Motor; q := motor;` and an output capture
   `u(o => q)` pass the check; C++ emits `Q = MOTOR;` / `Q = U.O;` (`IEC_REF_TO<FB>` from an `FB`, rejected by
   g++). The alias spelling has the same hole: `TYPE PR : REF_TO INT; p : PR; p := 5;` (`P = 5;`). One rule covers
   all three: a REF_TO variable takes `REF(...)`, another reference or 0, never a value, STRUCT or FB — direct
   store, output binding and alias target. (S18 review.)
2. **Library TYPE aliases of REFERENCE TO (refused).** A library `TYPE MR : REFERENCE TO INT` records no
   reference level in its manifest type entry, so a consumer's `r : MR` is not a reference: `r REF= i` fails with
   "REF= requires a REF_TO or REFERENCE TO target" and a `REFERENCE TO` input cannot take it. The local spelling
   works. The manifest needs the reference-to target (and the loader/codegen paths to use it). (G residual.)
3. **F's uncovered operand and constant forms (mixed: wrong result / g++ fails / no diagnostic).** `ADR(...)` and
   address arithmetic as operands of `ABS`/`MAX` are typed `__XWORD` and not caught; `SEL`/`MUX` of pointer types
   whose C++ types agree but IEC names differ beyond canonical aliases (`DWORD`/`UDINT`, pointer-to-array bounds,
   alias members); a CASE lowered to comparisons by a library-constant label still gets the constexpr refusal; a
   POU-local constant used in an inline enum is not followed; shift/rotate/bitwise function forms with a pointer
   operand are not covered by the address check.
4. **A plain variable named like a vendor operator (g++ fails).** `VAR __QUERYINTERFACE : INT;` suppresses the
   operator lowering, but the call still emits `::strucpp::__QUERYINTERFACE(A, B)` (no such runtime function).
   The same holds for `XSIZEOF` and `__ISVALIDREF`. A user FUNCTION/FB/METHOD of the name shadows correctly; a
   plain variable should give the ordinary "not a function" refusal instead of a call. (S18 review; pre-existing.)

## S17 — S16's follow-ups (planned 2026-11-29)

Triaged on development `c8b84eb` (after #222–#232): of the ~70 items under S16 batch G, 43 no longer reproduce, 26
are open and 5 are new. All were already broken on development; none is a regression.

**Decisions (user, 2026-11-29):** a library FUNCTION overloading a standard one (`ADD`, `LIMIT`) stays as today
(unqualified calls the standard function; `la.ADD` stays refused); a library constant wins in bounds over a
FUNCTION of the same name (`NEG`), two library constants of one name stay ambiguous; pointer arithmetic leaving its
object stays a documented limit. REAL into an integer still truncates (2026-11-29).

- **A — silent wrong values:** a store target's index with a by-reference in-out is read after the call
  (`a[i] := FR(io := i)`; by copy it is read first); an alias in-out of its own base is still copied in and out.
- **B — passes the check, then fails g++:** `p^` untyped in operands, arguments, comparisons and stores
  (`p^ = s`, `LEN(p^)`, `p^ := t`; `p^ := r` gives no narrowing warning); INT compared with TIME (`x > t`);
  `TYPE PA : POINTER TO LA` where LA is an ARRAY type with a default; a METHOD named like its own FB.
- **C — checks and messages:** a test-file call with an unknown named argument (FB and FUNCTION); `gv : INT :=
  ga.m` wrongly refused as reading before FB_init; `pp^ := ADR(y)` through a POINTER TO an alias refused; an
  unbound `gfb.r.v` gets no diagnostic and aborts at start-up; date/time ADD/SUB message says ANY_NUM; untyped
  SHL into WORD/BYTE warns where the typed form is silent; a library POINTER TO INT global seen as INT; `ud :
  UDINT := SHL(1, 31)` refused; the library constant `NEG` (decision above); a second error after a hidden `LC.N`
  with stripped values; the unbound ARRAY[*] output warning silent with `EN := TRUE` or a positional argument; an
  inherited member named like a type refused in the derived FB (then the `LT : LT` mangling check).
- **D — unsupported forms and library gaps:** STRUCT EXTENDS a library STRUCT; VAR_INPUT ARRAY[*] from a
  temporary; a long-date TYPE default as an ARRAY element or STRUCT field; a library interface reached twice;
  `FUNCTION F : ARRAY[..] OF T` does not parse; a consumer member named like a library's renamed C++ name.
- **Low priority:** the subrange check on an `ARRAY OF` subrange input runs on every call; a read-only recursive
  METHOD is snapshotted needlessly.

The probe for each item was in the triage table (session scratchpad `s17-triage.md`, not durable).

**Status (paused 2026-11-30 at the user's request):**
- **Merged 2026-11-30:** fork #233 (`c3a95d9`): A (index read before a call that binds the index root; an alias in-out
  given its base type bound by reference, pointer targets included) and part of B (date/time comparisons: 32-bit
  forms against numbers, bit strings, BOOL or another 32-bit kind are an error — they failed g++; L forms and 32-bit
  against a different L kind warn, error under iec-3/strict; `POINTER TO` an array type with a default). Fork #234
  (`cee09fc`, development head): all of C (test-file calls, FB_init callees, pointer aliases, never-bound references,
  Table 35 messages, constant shifts incl. 64-bit targets, library pointer globals, library constant over a FUNCTION,
  ARRAY[*] outputs, inherited members named like types, the pointer-arithmetic limit documented).
- `fix/s17-typed-deref` @ `9cbd5ca` (on `c8b84eb`, behind development), pushed work in progress for B's `p^` typing:
  only `declaredPointee` and the read-side typing in `inferVariableType`; unmeasured. Left: merge development, a type
  matrix of the `p^` forms on development and head, the C++ effect of `resolvedType`, stores into `p^`, `LEN(p^)` and
  other argument checks, the default-mode rule, corpus, tests; fold in GT/EQ/MAX of INT with TIME (still fail g++).
- Not started: B's METHOD named like its own FB (rename across the chain, overrides and interface methods, recorded in
  the manifest; a consumer FB implementing a library interface method of its own name probably needs an error), and
  all of D.
- Decided (user, 2026-11-30): `ROL`/`ROR` of an untyped constant rotate in the target's width (`ROL(16#1, 40)` into an
  LWORD gives 2^40, not 256 as today); to implement in a later S17 batch.
- New gaps found: `Y : LINT := SHL(1, 40) + 1` gives 1 (untyped constant arithmetic in DINT); a global initial value
  read through an unbound global `REFERENCE TO` (`gx : INT := r`) and `R1 : INT := f.r.v` pass and fail g++;
  `FO(TRUE)` binding a positional value to an ARRAY[*] output; GT/EQ/MAX of INT with TIME fail g++; the per-call
  subrange check on an `ARRAY OF` subrange input (low priority, not done).
- Found by the #233 review (also on development): an index the callee changes through VAR_EXTERNAL or a method
  (`a[g] := FG()`) is still read after the call; an FB call statement's output into an indexed target reads the index
  after the call while the FUNCTION form reads it before; a subrange compared with TIME/DATE/TOD/DT passes and fails
  g++; a POINTER TO a STRING alias compared with 0 fails g++; an in-out inside a PROPERTY GET fails g++; a STRING(N)
  alias with a local constant N fails g++.
- Found by S17 batch E (also on development): a global FB instance named like a runtime function (`ge`, emitted as
  `GE_`) with an FB_init fails g++ (the start-up call names `GE`). Left by #235: ROL/ROR nested inside arithmetic still
  rotates as WORD; negative untyped ROL/ROR inputs unchanged; a constant shift in arithmetic into an LREAL is still 32-bit.
- Found by the #236 review (also on development): `ADR(r)` in a body, of a global REFERENCE TO, takes the reference
  object's address instead of its target's (wrong value).
- Decided (user, 2026-12-01, PR #235): where development's evaluation order is the C++ compiler's choice — `a[FH()] := FG()`,
  `a[g] := FG()`, `b[fb.k] := fb.M()`, and an FB/PROGRAM call's output into an indexed target `p(q => D[g])` — keep
  development's value (the right side, or the call, first), made explicit in the C++. `a[i] := FR(io := i)` keeps
  reading the index first, as development does.
- Left by #236 (development failed g++ or faulted the same way): a library STRUCT field renamed in its library
  (`TON_`) reached through an inherited library member (`D EXTENDS LM`, `s.TON`) still fails g++; the FB_init-only
  warning says "only an FB_init binds" when the FB_init binds nothing else, and spells members upper-case ('f.R'); an FB
  member initial value read through an unbound reference (`x : INT := f.r.v` inside an FB) faults with no diagnostic
  (the new warnings cover globals and PROGRAMs only); `gp := ADR(r)` of a reference only an FB_init binds reads the
  reference object (F6 kind).
- Found by the #239, #236 and #238 reviews (also on development): `k := MAX(plt + 1, plt) + 0 * pi^` stores an address into
  an INT with no diagnostic; `GT(x_subrange, 5)` is refused ("expects ANY_ELEMENTARY, got __INLINE_SUBRANGE…") though valid;
  a call through an interface receiver to a METHOD that interface only inherits under its own name still fails g++; a
  library METHOD slot mixing a renamed C++ name with another library's unrenamed one has no forwarder (only with a
  library that already holds a block failing g++).
- Found by the #237 review (also on development): a dereferenced pointer to a STRUCT read by field (`ps^.r + li`
  gives 7, should be 7.5) and a STRUCT member that is a pointer (`sp.q^ + li`, 7 instead of 7.25) still compute in
  the integer type; #237 types only a pointer variable declared inline. Pointers in initial values not tested.
- Found by S17 batch B's matrix (also on development, the plain variable fails the same way): FOR with a TIME, DATE,
  STRING or LTIME end value; SQRT of an integer; SEL/MUX/LIMIT of STRINGs into an LREAL; `lt := s`; `t AND 16#F0`;
  ABS of a BOOL; BOOL + TIME; SEL/MUX of TIME with LTIME; an INT in-out bound to another type; an in-out bound to
  `pi^` (`F_IO(pi^)`) fails g++ while the plain form runs.
- Found by the #235 review (also on development or partial coverage): ROL not widened through `DWORD_TO_LWORD(ROL(1,31))`,
  `MOVE(ROR(1,1))` or `pd^ := ROL(1,31)`; `ROL(-2,1)` into DWORD still rotates as WORD; `(SHL(1,40) OR 1) + d` into LINT,
  `SHR(SHL(1,40),1)+1`, `LREAL := SHL(1,40)+1` and `LINT := SHL(1,30)*4` still in 32 bits; an FB_init reading what an
  earlier FB_init stores is still stale; a CONFIGURATION-instance writer is not ordered.
- Found by the #234 review (also on development): `ROL(1, 31)` into DWORD gives 32768; a qualified `LN.NEG` bound is
  "not a constant"; a struct initialiser `(r := x)` on a REFERENCE field aborts; `c2 : Cnt` in a derived FB whose base
  has a member `Cnt` fails g++; a positional call to a FUNCTION whose VAR_OUTPUT ARRAY[*] comes before its inputs
  fails g++; a property setter or VAR_EXTERNAL store in an FB_init body is not seen by the creation order.

## S16 — S15's follow-ups (collected 2026-11-25, not scheduled in detail)

Found while implementing and reviewing S15 and not fixed in the batch that found them. Items S15's later batches
fixed are left out; what #215–#221 left behind is all here (S15 closed 2026-11-28). What S16's own batches leave is folded into S16 as batches F and G (user, 2026-11-28). Same rules as S15.

**User decision (2026-11-25):** a variable named like a plain (non-interface) method of its own FB is **accepted and
renamed in the generated C++**, as interface methods already are (refused today).

**Batches (planned 2026-11-28, in this order; A, B and D run first, C and E when a slot frees):**
- **A — silent wrong values** (done 2026-11-28, fork #222): everything under "Accepted silently, or values that may be wrong" that runs wrong
  (interface writes through a pointer, defaults not applied, the LTIME TYPE-default product, subrange array stores and
  starts, the CONSTANT FB property getter, `r1 := ps^.p`, undefined enum values, `STRING(n)` in the debug table,
  `NOT` in test assertions, signed-with-bit-string in initial values, the by-copy copy-back timing, `MEMCPY(pf, ...)`).
- **B — passes the check, then fails g++** (done 2026-11-28, fork #223): the whole "Pass the check, then fail g++" group, the user decision
  (a variable named like its FB's method is renamed in C++), and the two library-chunk-order items.
- **C — missing checks and inconsistencies** (done 2026-11-29, fork #225): that group plus the smaller warnings (`b := 300` into BYTE, SEL
  constants, `(d ** 2) MOD`, `0 ** -1`, `5 - dt`, signed SHL/SHR, the two initializer-warning differences,
  SEL/MUX/MAX/LIMIT settling, the enum_dot_qualify message).
- **D — debug table, diagnostics and housekeeping** (done 2026-11-28, fork #224): the "Housekeeping" group (Table 35 citations, CLI test,
  coverage gate, skipped tests, extension test-file checks, the flaky test, IL columns, respelling, GVL debugger
  paths, retain hash order, `tm.ET`, qualified `EXTENDS lib.FB`).
- **E — not supported yet, and global creation order** (done 2026-11-29, fork #226): the "Not supported yet" group and the remaining #221
  creation-order gaps (write order through pointers/in-outs, calls in FB_init, FB_init reading a later segment,
  NULL ARRAY OF interface, `pp^ := ADR(g)`, REFERENCE TO members, the unbound ARRAY[*] output warning, TYPE-alias
  reference locals).

- **F — S16's own follow-ups, values and evaluation order (user, 2026-11-28: fold them into S16)** (done 2026-11-29, fork #227): right-to-left
  function arguments against ST order, a copy-back overwriting an assigned target, nested by-copy calls, TIME bound to a
  VAR_IN_OUT LTIME, the MEMCPY gaps (`MEMCPY(pf, ...)`, through POINTER TO FX, into a STRUCT holding an FB), defaults
  still not applied (ARRAY OF a library ARRAY type, FUNCTION/METHOD results of array-alias types), subrange array inputs
  and outputs, `(p := ADR(gi))` in a STRUCT initializer, sized-string debug leaves under STRUCPP_THREADED.
- **G — S16's own follow-ups, types, libraries and checks:** a library INTERFACE visible to consumers, library constants
  with values in the manifest, a library `REFERENCE TO ARRAY` alias, property fields through REFERENCE TO/interface
  properties, cyclic TYPE aliases and mutually containing STRUCTs, a member named like its own FB type, internal type
  names in messages, `p^.ET :=`, the test-file input checks, `IMPLEMENTS NS.I` and interface/STRUCT `EXTENDS NS.X`, `p^`
  typed in operands/arguments/comparisons, constant `5 / 0` and `5 MOD 0`, MAX/MIN/LIMIT of an enum, an alias in-out of
  its own base by reference, a VAR_INPUT ARRAY[*] from a temporary, the `A::GET` debug path, the extension strict
  setting, an atomic vitest globalSetup. From E (#226): a member-FB or method call inside FB_init still counts as storing every member; `pp^ := v` through a POINTER TO an alias of POINTER TO INT is mistyped; an FB input of a TYPE-alias REFERENCE given a variable, and `REF=` into an alias REFERENCE local, fail g++; pointer arithmetic leaving its object is assumed to stay inside it; a never-bound `gfb.r.v` faults at start-up; non-row date/time ADD/SUB give the generic ANY_NUM message. From #226's review (all also before): CASE ranges on enum values match only the low bound (`case XE::LA: // range to XE::LB`, a silent wrong value); a VAR_IN_OUT of an interface type is emitted as `I_X&`, so `A := fx` never sets the caller's interface; MEMCPY into a global and a method storing a member of a global instance are not creation-order writes; `r REF= t^` fails g++; `r := REF(g)` on a REFERENCE TO fails g++ instead of being refused. From F (#227): a FOR bound is evaluated on every iteration (check the IEC 7.3.3.4.2 rule before changing it); library FUNCTIONs and interface/library METHODs are assumed effect-free beyond their bindings; an indexed or bit-store target whose index reads the by-copy root still gets the copy-back after the statement. From #227's review (all also before): a library ARRAY type's own default is lost when it is a FUNCTION or METHOD result (`resultInit` reads only this compile's AST); the subrange check on an `ARRAY OF` subrange input costs O(n) on every call, even for an argument of the same type; a by-copy bit-store target (`w.3 := FW(x := w)`) loses the bit. From C (#225): REAL into an integer truncates (plain and `p^`) where REAL_TO_INT rounds (user 2026-11-29: leave as is, open until checked on a real XAE); `p^ := x` is still untyped; constant `5 / 0` and `5 MOD 0` get no compile-time diagnostic; two output-capture test titles still say "refuses"; TIME, STRING or DATE into a subrange target is accepted and fails g++; an FB output of TIME/DATE/TOD/DT captured into an L-type `p^` fails g++. From #226's recheck (all also before): a library FUNCTION named `ADD`, `SUB` or `MUL` is never used in place of the standard one; a library FUNCTION named like a runtime helper (`ADD_TIME`, `CONCAT_DATE_TOD`) fails g++ as an ambiguous declaration; LDATE/LTOD/LDT TYPE defaults into DATE/TOD/DT store the raw long value (from #225's second recheck); `VAR_TEMP s : REFERENCE TO INT := REF(p^)` fails g++; untyped constant `SHL(16#4000, 1)` into INT gives no warning. From #227's recheck: a METHOD writing its own VAR_INST, and a PROPERTY getter writing its own instance, count as effect-free; an indexed in-out argument before an effectful value argument is not ordered; a read-only recursive METHOD is taken as writing everything. From #228's review (all also before): a TIME passed to a subrange VAR_INPUT, and a subrange value into a TIME, fail g++; a method called through a REFERENCE TO property fails g++; a METHOD named like its own FB fails g++; a library FB with an interface VAR_IN_OUT fails g++ when called; a TYPE alias of POINTER TO a later type fails g++ (emission order); a REFERENCE TO message spells a struct field `S.r`. From G: a library TYPE named like a standard comparison function (LT, LE) is "Undefined type" for consumers. A library global named like a runtime function (`LN`) fails g++ in a consumer. Left by #230: a read-only recursive METHOD counts as writing everything (C++ only); an interface call with a library FB implementer does not use recorded effects. From #230's review: an untyped constant SHL into a bit string warns that it wraps where the typed form is silent; a by-reference in-out reads a store target's index after the call while a by-copy one reads it before (`a[i] := FR(io := i)`, also before); positional by-copy in-out arguments fail g++ (`FW(w)`, also before); a long-date TYPE default used as an ARRAY element or STRUCT field is refused in default mode (also before); a library POINTER TO INT global is seen as INT by consumers; `ud : UDINT := SHL(1, 31)` is refused. Left by #231: a library constant named like a bundled library's declaration (NEG) has no bare value; with stripped values and the feature off, a hidden `LC.N` bound's second error names `N`. Left by #232: a qualified call of a library FUNCTION that keeps its name (`la.ADD`, `la.LIMIT`) stays refused; a METHOD named like its own FB fails g++ (needs chain-wide method renaming); library interface diamonds are refused, not supported; a member named like a colliding type (`LT : LT`) may mangle differently between the two library compiles. The unbound ARRAY[*] output diagnostic is silent with any EN (even `EN := TRUE`), any positional argument, or a conditional RETURN after a certain store.

**Pass the check, then fail g++**
- a VAR_EXTERNAL named like a method fails when read (the method hides the global);
- a variable named like an inherited method compiles, but calling that method on the derived instance fails;
- a property of a VAR_GLOBAL CONSTANT FB emits `GCH.PI` (also before S15);
- `SUPER^(IN := IN, PT := PT)` inside an FB extending a library FB emits `TON::operator()(IN, PT)`;
- initializer elements are not type-checked in general: `(t := 'abc')` into a TIME (only LTIME was handled);
- inline `VAR_IN_OUT REFERENCE TO ARRAY[..]` (could follow #215's alias form);
- on both trees: `(r) = (q)` on a REF_TO STRUCT, `a[ADR(x)]`, two `ARRAY[*]` input forms;
- untested: an FB with a STRUCT `REFERENCE TO` in-out given a different STRUCT.
- late library chunks (library FBs and FB-holding STRUCTs) still follow library registration order: lib1 registered before lib0 gives "'F0' does not name a type"; a CONFIGURATION global of a user STRUCT holding a library FB-holding STRUCT fails g++ ("incomplete type") (both before #219);
- a user `ARRAY OF` or alias of a library FB (or of a library STRUCT holding an FB): "'LSF' was not declared"; a library subrange bounded by a library constant (`INT(0..LNN)`): "'LNN' was not declared" (both also before #219);
- a CONFIGURATION global whose initial value reads a list global holding an FB: named directly (`x := f.M()`) it fails g++ (configuration storage is emitted before the late globals); through code it would read the FB before it exists (found in #221);
- `p := THIS` into a POINTER TO the FB passes the check and fails g++;
- `s.NF(2)` on an inherited STRUCT member is not refused (a local STRUCT is) and fails g++;
- reading a property by its bare name inside its own or a derived FB (`q := pp.x`): "'PP' was not declared" (also before S15);

**Accepted silently, or values that may be wrong**
- a CONSTANT FB's interface-typed property getter can change the instance (`ch.PI.Bump()`, via the `const_cast` helper);
- `r1 := ps^.p` (pointer into INT) has no diagnostic;
- writes through a POINTER TO / REFERENCE TO an interface variable do not reach it (`pgi^ := fx` leaves `gi` NULL; found reviewing #221, also before S15);
- global creation order (#221): write order only sees stores by name (not through a pointer or a VAR_IN_OUT bound to the global); any call inside FB_init counts as storing every member, so a pure FUNCTION or a conversion there refuses readers; an FB_init that reads a global created in a later segment sees it before it exists (wrong before #221 too);
- global initial values (#221): a NULL ARRAY OF interface global still reaches every implementer; `pp^ := ADR(g)` and a REFERENCE TO member reached through a field still widen to every address taken; an unbound FUNCTION `VAR_OUTPUT ARRAY[*]` faults with a message naming VAR_IN_OUT;
- `e := E_Mode#IDLEX` (an undefined enum value) has no error (found reviewing #220; recheck after #219, which adds unknown-input checks for library blocks);
- ARRAY OF INT into ARRAY OF a subrange stores out-of-range values silently (a scalar store faults);
- an ARRAY of a subrange without its own default starts at 0, a scalar of it at its lower bound; 4-D arrays get no element default;
- defaults not applied (already before #219): elements of an ARRAY of an array TYPE with a default, nested partial initializers `[[1],[2,3]]`, ARRAY-alias types; a library alias default that is a function call is dropped; a library `TYPE ATT : TIME := KTC` (an LTIME constant) is not wrapped, so the consumer gets an unfixable warning;
- `TYPE LB : LTIME := (LTIME#1s + LTIME#500ms) * 2` gives -1294967296 (`iec_mul<DINT_t>`);
- `b := 300` into BYTE/WORD: the literal-fit warning covers integer targets only;
- `si := SEL(x, si, 300)` gives 44 with no warning (SEL is typed now, so the constant can be checked);
- `(d ** 2) MOD 3` into an LREAL keeps `iec_mod` on a double;
- a library FB with an inherited `ARRAY[*] OF STRING` in-out: only the FB's own manifest fields are read;
- a constant `0 ** -1` (like `5 / 0`) has no compile-time diagnostic; it faults at run time, at start-up in a `VAR CONSTANT` initializer;
- `5 - dt` is refused while `5 - ldt` only warns in default mode.
- partial initializers ignore the element default through an array-alias type (`aa : AAI := [2]`), nested (`[[1]]`), and in an assignment (`a := [1, 2]`);
- `-1` into ULINT/UDINT warns in an initializer but is an error in an assignment; under --strict `2.7` into INT is an error in an assignment but not flagged in an array initializer;
- a by-copy argument is copied back after the statement, so `o2 := SO(a => s3) + LEN(s3[0])` reads the old value (VAR_IN_OUT and, since #221, VAR_OUTPUT ARRAY[*]);
- `MEMCPY(pf, ...)` into a pointer faults at run time (both trees, found in #221);
- nested by-copy calls: in `BUMPS(q := a, k := BUMPS(q := a))` the outer copy-out overwrites the inner write (found reviewing #222, also before);
- from #222's recheck (all also before): function arguments are evaluated right to left by g++, so `ADD2(LEN(t), BUMPS(q := t))` gives 11 (ST: 1); a copy-back after the statement overwrites a target that the statement also assigns (`s[1] := CONCAT(s[0], ...SO(a := s)...)`); TIME bound to a VAR_IN_OUT LTIME fails g++ at the copy-back; MEMCPY through a `POINTER TO FX` destination or into a STRUCT holding an FB does not warn; elements of a library ARRAY type get no default;
- cyclic TYPE aliases (`Ty_A : Ty_B; Ty_B : Ty_A`) and mutually-containing STRUCTs get no diagnostic (found in S16 batch D);
- from #222: an ARRAY OF a library ARRAY type gets no element default; FUNCTION/METHOD results of array-alias types get none; array inputs/outputs of a subrange are not range-checked; `(p := ADR(gi))` inside a STRUCT initializer is not refused; sized-string debug leaves are untested under STRUCPP_THREADED; a pointer/reference to the interface variable itself (slot model) could be added as a feature;
- from #223: property field access through a REFERENCE TO or interface-typed property fails g++; a METHOD hiding an inherited variable shows as `INST.F.A::GET` in debug paths; a TYPE-alias DATE default keeps its raw value with a warning (dev behaviour, unlike the other forms which round); a VAR_INPUT ARRAY[*] given a call result or literal could be supported through a temporary; library constants carry no value in the manifest, so consumer bounds naming them are refused; a member named like its own FB type fails g++;
- from S16 batch C (#225): `p^` is still untyped in binary operands, call arguments and comparisons; constant `5 / 0` and `5 MOD 0` get no compile-time diagnostic; MAX/MIN/LIMIT of an enum is refused; an alias in-out of its own base is copied, not bound by reference; a library-defined `REFERENCE TO ARRAY` alias cannot be named by consumers;
- `li := MUX(2, 1, 2, -9223372036854775807)` returns 1: the C++ MUX takes the first input's type (found reviewing #225, also before);
- an INTERFACE declared in a library is not visible to a consumer ("Undefined type 'I_T'"; found in S16 batch B, also before);
- from S16 batch D (#224): `Cannot assign __INLINE_ARRAY_ST_POINT to St_Point` shows an internal type name; `p^.ET := ...` (an FB output written through a pointer) is not refused; in test files a TIME into an INT input and an unknown named input are not flagged; `IMPLEMENTS NS.I` and interface/STRUCT `EXTENDS NS.X` are not parsed qualified; the extension has no strict setting; vitest's globalSetup rewrites `dist/` non-atomically, so two runs in one worktree must not overlap;
- the FB_init store guard does not recognise REFERENCE locals declared through a TYPE alias;
- decide whether writing an unbound FUNCTION `VAR_OUTPUT ARRAY[*]` should warn at compile time (it faults at run time, naming VAR_OUTPUT since #221);
- in a test assertion, `NOT` of a promoted BYTE/WORD expression (`ASSERT_EQ(NOT (b AND 16#0F), 255)`) complements at int width (stored into a BYTE first it is right);
- signed SHL/SHR stay a default-mode vendor extension with no warning (SHR arithmetic); only ROL/ROR warn;
- AND/OR/XOR of a signed integer with a bit string in a global/CONFIGURATION initial value is not typed by the rule.

**Missing checks and inconsistencies**
- `w ** 2` on a WORD is accepted while `EXPT(w, 2)` is refused; EXPT's IN2 is registered ANY_REAL (the standard: ANY_NUM);
- a plain `p^` (no alias) is untyped in the checker; typing it needs its own corpus pass;
- a TYPE alias of `REFERENCE TO ARRAY[..]` is not parsed;
- an alias in-out bound to its own base type warns "passed by copy-in / copy-out";
- `ADR(FP()^)` is refused (cleanly);
- `ADVANCE_TIME(E#a)` beside a test variable `e` resolves to the variable and is not checked.
- LTIME into TIME through a FUNCTION/METHOD output capture, a member FB call (`a.b.inst(o => v)`) or an FB_init argument is still an error (an FB output capture warns and converts since #219);
- SEL/MUX/MAX/LIMIT inputs are never settled for a name that is both a user enum value and a library global (`SEL(TRUE, GS, GF) = GF` is refused although only the enum reading is valid);
- under iec-3 the enum_dot_qualify message prints the names upper-cased (`ECOL.GREEN`) and drops the namespace.

**Not supported yet (refused cleanly)**
- ADD/SUB/DIV of two date/time values through the functions (rest of Table 35);
- the `NS.E#Member` literal form (`NS.E.Member` works);
- a test variable hiding a list global (`GVL.x` with a test VAR `x`);
- a test-file program instance with an initial value (`p : PExt := (...)`) is not wired to CONFIGURATION globals.

**Housekeeping**
- code and messages cite "Table 30" for date/time arithmetic; in Ed. 3 that is Table 35;
- no CLI test for `--lib-st-namespace`;
- the coverage gate (`test:coverage`) not run on the S15 branches; the suite's 7 skipped tests not identified;
- the vscode-extension server calls `analyzeTestFile` without the source AST or the strict flag;
- `cli-union.test.ts` failed once under load ("Unexpected end of JSON input").
- debug table and diagnostics (#220): IL column for codegen warnings (only analysis diagnostics move to operands); IL binary-operator errors land on the `LD` line; unquoted names (`Cannot assign X to Y`, cycle paths) are not respelled; qualified GVL debugger paths use the internal `GVL_A__X`; the retain hash depends on the order of additional sources; `tm.ET :=` on a TON-derived instance gives two errors; qualified `EXTENDS lib.FB` does not parse; a by-copy ARRAY argument is copied back after the statement, so a read in the same statement sees the old value (#221).

## S15 — S13's follow-ups (planned 2026-11-25)

The open "Found in / Found reviewing" entries below, regrouped into seven batches. Every item is first reproduced on
`development` (`54a617d`); one that no longer reproduces is pinned with a test. Same rules as S13: one PR per batch
(split if large), review, fixes, one recheck; errors in default mode only where the code is invalid AND failed g++ or
ran wrong, otherwise a warning by default and an error under iec-3/`--strict`.

**User decisions (2026-11-25):**
- an untyped literal that does not fit its target (`s := 200` into a SINT) **warns by default**; `--strict`/iec-3 keep
  today's warning (the card said "as today"); hex/binary/octal literals whose bit pattern fits the width
  (`16#FFFF` into INT) keep development's behaviour;
- LTIME into TIME in STRUCT/array initializer fields and FUNCTION/FB inputs **warns by default, error under
  `--strict`/iec-3** (a body and a VAR initial value stay as they are);
- **namespace-qualified library calls** (`plib.F_R(...)`) are supported as a dialect feature, on in `twincat3`, off by
  default and under iec-3;
- an inline **`REFERENCE TO ARRAY[..] OF T`** (and `REFERENCE TO POINTER TO T` if TwinCAT accepts it) is supported
  wherever an alias works.

**Batches, in order:**
- **A — silent wrong values** (done 2026-11-25, fork #215; `**` is real in real contexts, IEC Table 71 note b / Table 29 note f): enum with explicit values defaults to 0; outputs copied with EN = FALSE; non-atomic bit
  store to a VAR_EXTERNAL under threads; constant `**` above DINT divides as integers; `d ** 20 * 4 + 1` wraps at DINT;
  `TIME_TO_DATE` / `LTIME_TO_DATE` units; a library METHOD call inside arithmetic evaluated out of order;
  `ARRAY[*] OF STRING` in-out loses the callee's write; a 254-character output not written into STRING(80); an output
  capture into a property does not call the setter; `VAR_IN_OUT REFERENCE TO T` aborts; `ps^ + 'x'` concatenates;
  `si + 3` typed INT; the `s := 200` warning (decision).
- **B — pointers, references and aliases that pass the check and fail g++** (done 2026-11-25, fork #217; integers into a REF_TO are errors, 0/NULL builds as NULL): the #206/#208/#209/#210/#213 pointer
  items (POINTER TO aliases with ADR/MOD/`__NEW`/REF=, REFERENCE TO alias bindings, `POINTER TO POINTER` input,
  STRUCT pointer members from ADR of another type or a pointer variable, `lw = ADR(x)`, `LWORD_TO_DWORD(ADR(x))`,
  POINTER TO ARRAY as an integer input, ADR into a REF_TO input, `p := 5`, `ul := p`, `ps^ = 1`, `ps > 0`, `p^ := 65`,
  MEMCPY of pointers, pointer FOR loops g++ refuses) and inline `REFERENCE TO ARRAY` (decision).
- **C — OOP, interfaces, properties and call results** (done 2026-11-25, fork #216; also the 39 OSCAT library-STRUCT results from E): the batch-6 OOP items, the #199 and #201 items, call results
  (`FP()^.x`, `F().M();`, selectors after `THIS^.M()`), argument types in member-chain method calls, `j.PJ.M()`,
  `h.P^`, `s.f.M()` with a library STRUCT and FB, a parameter named like its STRUCT type, user alias in-outs of an
  interface METHOD.
- **D — standard functions, strings and test files** (done 2026-11-25, fork #218; integer NOT is now the bitwise complement, signed ROL/ROR rotate as the bit string with a warning, signed-with-bit-string takes the wider type / the bit string at equal width): functional AND/OR/XOR on signed integers with a literal,
  `EXPT(w + 1, 2)`, nested generics (`static_cast<IEC_ANY>`), MUX with an enum selector, `LDATE_TO_LINT`, STRING(10)
  into a STRING VAR_EXTERNAL, `1 + ldt`, `DIV(ltime, n)`, integer `**` with negative exponents and into bit strings,
  `**` in STRUCT defaults, `UDINT := 2 ** 3` under `--strict`, a bare FUNCTION call in a global initial value, and the
  test-file items (`ADVANCE_TIME` type, `GVL.x`, `MOD(a + 1, 5)`, `ASSERT_EQ` on WSTRING/CHAR, a PROGRAM with
  VAR_EXTERNAL, a FUNCTION writing a CONFIGURATION global).
- **E — libraries and missing checks** (done 2026-11-25, fork #219; one rule for names that are both a user enum value and a library global, library type defaults and shapes, library types emitted first in dependency order, `library_namespaces`): a library STRUCT FUNCTION result into the same STRUCT (39 OSCAT calls), a
  library STRUCT-alias result, library enum literals, `DAY_OF_WEEK(IN := …)`, unknown named FB inputs
  (`CTU(RESET := …)`), argument checks on conversions and std functions (`DT_TO_TOD(vd)`), alias-typed argument values,
  scalar library in/outs under `--strict`, wrong-size arrays and `ARRAY OF DINT` into `ARRAY OF INT`, `--strict` BYTE
  arithmetic through a dereference, Table 31 in STRUCT defaults, LTIME→TIME in fields and inputs (decision), the
  `#207` library STRING/array items, a FB EXTENDS TON with an LTIME PT, namespace-qualified library calls (decision).
- **F — debug table, diagnostics and tooling** (done 2026-11-25, fork #220; inherited and redeclared FB members and GVL globals now in the debug table and retain blob; names in messages as declared): debug-table gaps (incomplete entries, opaque library STRUCT arrays and
  enum/array aliases, inherited library FB members, skipped warnings per instance), an IL↔ST line map for diagnostics
  inside IL, names upper-cased in messages, TEST name escapes, literal underscores in test files and their cost,
  `1_000.5`, the packaging item, and `analyze()`'s extra compile for the race warning.
- **G — global initial values** (done 2026-11-28, fork #221; one creation order across list, CONFIGURATION and PROGRAM instances, per-segment FB_init, VAR_INPUT ARRAY[*] stores refused): CONFIGURATION globals traced, a NULL interface global refused as a self-read, the
  coarse pointer analysis made finer, FUNCTION `VAR_OUTPUT ARRAY[*]`.

## Batch 1 — wrong results (done 2026-11-24, fork #202–#205)

Arithmetic and types:
- [x] (fork #204, 2026-11-24) DINT/LINT overflow is C++ undefined behaviour in: unary minus of the minimum, `ADD`/`SUB`/`MUL`/`ABS`
      called as functions (`iec_std_lib.hpp` ~1480–1510), `ABS(min)`, INT variable + LINT literal, untyped
      `2147483647 + 1` into a DINT initial value or STRUCT default, `LINT#2 ** 63`.
- [x] (fork #203, 2026-11-24) Narrow (INT/SINT) intermediates whose operand type is not resolved (some `SUPER.x`, globals reached as
      `B.value`, method results) keep the plain operator and wrap at the narrow width (compute-wide is partial).
- [x] (fork #203, 2026-11-24) Mixed-sign AND/OR/XOR uses C++ promotion in VAR_GLOBAL initial values (also CONFIGURATION/RESOURCE)
      and STRUCT-instance overrides (`x : St := (f := …)`): `DINT#-7 OR UDINT#4000000000` gives 4294967289.
- [x] (fork #203, 2026-11-24) `DWORD/86400 + 3` is typed INT (mixed DWORD/untyped arithmetic too narrow); a POINTER operand of `+`/`-`
      is typed as its target.
- [x] (fork #204, 2026-11-24) `LINT := 2147483647 + 1` is folded in 32 bits; `UDINT := 4294967295 + 1` is refused as INT.
- [x] (fork #204, 2026-11-24) `LTIME / LTIME` emits plain C++ `/`: division by LTIME 0 is undefined behaviour.

Dates and times (32-bit):
- [x] (fork #205, 2026-11-24: every route agrees; integer→DATE floors negative inputs; L types keep pre-1970) Dates before 1970 wrap; the same day gives different DATE values by route (`CONCAT_DATE(1969,12,31)` vs
      `D#1970-01-01 - T#1d` / `STRING_TO_DATE`). Restore the pre-1970 test coverage removed with the 32-bit change.
- [x] (fork #205, 2026-11-24: warning by default, error under iec-3/--strict) Digits below the unit in DT/TOD literals are dropped silently.

Strings and arrays:
- [x] (fork #202, 2026-11-24: warning added, C++ literal cut; values were already consistent) A literal with an embedded `$00` is cut at the NUL (`'a' = 'a$00b'` is TRUE).
- [x] (fork #202, 2026-11-24) `UPPER_BOUND(a1, 2)` on a 1-D array returns dimension 1 (`iec_array.hpp:161-162` ignores the argument);
      a 2-D array with DIM other than 1/2 at run time returns dimension 2's bounds.

Other:
- [x] (fork #202, 2026-11-24; also `M := x` exited the method early and a bare RETURN returned `*this`) A METHOD/FUNCTION returning an interface with no result assigned on a path falls off the end of the C++
      function (UBSan: no return); it should return NULL.
- [x] (fork #202, 2026-11-24; also function outputs and bit stores to a scalar VAR_EXTERNAL were lost) `ENO => gok` with `gok` a scalar VAR_EXTERNAL under a CONFIGURATION emits `GOK->read(…)`.

## Batch 2 — library manifest: lengths and kinds (done 2026-11-24, fork #206–#207)

The archive manifest loses information, which causes several findings in the other batches:
- [x] (fork #206, 2026-11-24) STRING(n) lengths are not recorded for library FB inputs and STRUCT fields (`STRING(n)`/`STRING(254)` become
      bare STRING, so an 80-character profile reads them as 80), library globals, PROPERTY types, FB members (the
      debug table shows 254), `ARRAY[*] OF STRING` parameters (read as 254 in a consumer), and `POINTER TO` /
      `REF_TO STRING(n)` parameters (a `POINTER TO STRING(20)` output into LWORD fails g++).
- [x] (fork #206, 2026-11-24) `REFERENCE TO ARRAY` and `REFERENCE TO POINTER` parameters are recorded by bare type name.
- [x] (fork #206, 2026-11-24) Archives built before release N keep refusing ADR into pointer inputs until rebuilt.
- [x] (fork #207, 2026-11-24) string-80 debug table: arrays of STRUCT with string fields warn once per element per field; the "not
      debuggable" advice tells the user to redeclare a library variable.
- [x] (fork #207, 2026-11-24) string-80: the `isPlainString` copy also applies to user POU STRING parameters with the feature off
      (helps, but untested and undocumented).

## Batch 3 — accepted, then g++ fails (done 2026-11-24, fork #208–#210)

Library calls:
- [x] (fork #210, 2026-11-24) A library FUNCTION output bound positionally (`F_One(x, lw1)`).
- [x] (fork #210, 2026-11-24) A library FUNCTION call leaving an inline-array output unbound (`IEC___INLINE_ARRAY_INT` not declared).
- [x] (fork #210, 2026-11-24) `ARRAY OF POINTER` output bound to LWORD (no diagnostic).
- [x] (fork #210, 2026-11-24) Unmarked archive: a pointer output into LWORD gives a false "Cannot assign INT to ULINT" or fails g++.
- [x] (fork #210, 2026-11-24) `REFERENCE TO STRING(n)` bound to a library STRING in-out; a library METHOD `VAR_IN_OUT ARRAY[*] OF STRING`
      even with equal lengths.

Strings:
- [x] (fork #209, 2026-11-24) `MAX(s, 'b')` with a STRING variable and a literal; `p^ = 'b'` with `POINTER TO CHAR`.
- [x] (fork #209, 2026-11-24) `LEFT(s, ADR(x))` / `INSERT(…, ADR(x))` (no diagnostic; `iec-std-functions.stlib` has no shapes).
- [x] (fork #209, 2026-11-24) Typed literals `STRING#'abc'` / `WSTRING#"abc"` do not parse.

REAL MOD and other forms:
- [x] (fork #208, 2026-11-24) REAL MOD is still accepted through a pointer declared with a named type (`TYPE PR : POINTER TO REAL`), a
      dereference inside a larger operand (`(p^ + 1.0) MOD 2`), a METHOD/PROPERTY REAL result, and STRUCT
      defaults / VAR_GLOBAL CONSTANT folding. **Decided (user, 2026-11-24): `MOD(a, b)` on REAL/LREAL is
      refused like the operator, in every mode.**
- [x] (fork #208, 2026-11-24) `__DELETE(p)` with `p : REF_TO INT` passes `--check`.
- [x] (fork #208, 2026-11-24) STRUCT field initial values get no standard-function argument-count check (`LIMIT(1,2)`).
- [x] (fork #208, 2026-11-24) Test files: `UPPER_BOUND(a, r)` with `r` a REAL (truncated) or STRING (g++ fails); `ABS(EN := TRUE,
      IN := -3)` keeps EN in the C++; `((p1)) = (p2)` of two STRUCTs.

## Batch 4 — missing diagnostics, wrong refusals, tooling (done 2026-11-24, fork #211–#213)

Type checks:
- [x] (fork #213, 2026-11-24) Library FUNCTION arguments are not type-checked unless the function has a REFERENCE TO input
      (`CHECK_PARITY(w, 'abc')` passes).
      **Decided (user, 2026-11-24):** argument narrowing on non-BOOL inputs (DINT into an INT input) warns by default
      like assignment, error under `--strict` (measured: 0 new warnings on the corpus, OSCAT and library consumers).
- [x] (fork #213, 2026-11-24) BOOL-input warning missing for interface calls (`it.M(i)`), `SUPER.M(q := i)`, `p^(b := i)`, `s.f(b := i)`,
      `arr[0](b := i)`, TIME/DATE arguments (silent while `x := t` is an error), `EN := i` on a library FB;
      BOOL aliases are inconsistent (`FA(i)` with a `TB : BOOL` alias warns, `tb := i` is silent, `--strict` silent on both).
- [x] (fork #213, 2026-11-24) `DATE * n`, unary minus on DATE/TOD/DT and `LTIME * LTIME` are accepted.
- [x] (fork #213, 2026-11-24) `UPPER_BOUND` with one argument, of a literal or of a POINTER global compiles in default mode; a named
      constant DIM below 1 (`VAR CONSTANT KZ := 0`) is not refused.

ADR, REF and pointers:
- [x] (fork #213, 2026-11-24) ADR into an ARRAY or STRUCT value input; a narrow alias defined in a library (`TYPE TDw2 : DWORD`);
      a namespace-qualified library call (`lib.F_R`) skips the REF_TO check; `REF` of an INT member of a library
      STRUCT into `REF_TO DINT` (a project FUNCTION refuses it); library FB `REF_TO STRING` inputs may hit the
      same false refusal as N1.
- [x] (fork #213, 2026-11-24) Misaligned global/test-file pointer initial values; an integer or pointer difference stored into a
      POINTER TO; no misalignment check for POINTER TO ARRAY/STRUCT targets; POINTER TO BYTE arithmetic warns INT→BYTE.

Global initial values (iec-3 / `--strict`):
- [x] (fork #211, 2026-11-24) `ADR(p^)` / `ADR(pa^[1])` read `p` but are accepted; a method call on a non-CONSTANT FB global
      (`x : INT := f.M()`) is accepted; an index inside `ADR()`/`REF()` (`ADR(arr[g])`) is not checked.
- [x] (fork #211, 2026-11-24) `UPPER_BOUND(DIM := d, ARR := arr)` (named, reverse order) is refused; other standard functions with
      reordered named arguments in a global initial value too.
- [x] (fork #211, 2026-11-24) Redundant "no CONSTANT" error on a duplicate RESOURCE global.
- [x] (fork #213, 2026-11-24) **Decided (user, 2026-11-24):** a POINTER TO/REF_TO assigned to a narrower integer (`n := p` into DWORD/INT)
      gets a warning by default and an error under iec-3/`--strict` (OSCAT `_BUFFER_CLEAR`/`_BUFFER_INIT` warn only).
- [x] (fork #211, 2026-11-24) **Decided (user, 2026-11-24): allow** `UPPER_BOUND`/`LOWER_BOUND` of a FIXED array in a global initial value
      under `--strict`/iec-3 (a compile-time constant); `ARRAY[*]` and a non-constant DIM stay refused.

Wrong refusals:
- [x] (fork #211, 2026-11-24) `VAR_EXTERNAL CONSTANT` without an initializer is refused in every mode.
- [x] (fork #211, 2026-11-24) `VAR x : TIME := LTIME#3ms` is refused while the same assignment in a body is accepted.
- [x] (fork #211, 2026-11-24) **Decided (user, 2026-11-24): refuse in every mode** `VAR_GLOBAL v : ARRAY[*] OF INT` (and VAR/VAR_TEMP/STRUCT
      fields): ARRAY[*] needs a fixed size outside VAR_IN_OUT. Also an FB `VAR_INPUT` ARRAY[*] (user, 2026-11-24),
      though it built and ran: Ed. 3 6.5.3 allows ARRAY[*] only in FUNCTION/METHOD parameters and FB VAR_IN_OUT.

Warnings:
- [x] (fork #212, 2026-11-24) Too-long string literal warning (B10) not given for METHOD calls, FB via array element/STRUCT member, FB
      instance initialisers, assignments to a field/element/dereference, PROPERTY bodies.
- [x] (fork #212, 2026-11-24) iec-3 FOR-variable warning misses writes through pointer/reference/VAR_IN_OUT and output captures
      (`f(q => i)`), and names the variable upper-cased.
- [x] (fork #212, 2026-11-24) iec-3 TRUNC warning fires for an FB inheriting TRUNC from a library base FB, and for an FB instance named
      TRUNC (`TRUNC(a := 1.5)` is an FB call).
- [x] (fork #212, 2026-11-24) iec-3 C5 (reserved names): test-file messages use upper-cased names with no locator; IL labels/JMP targets
      are not checked; the locator takes the first match.
- [x] (fork #212, 2026-11-24) S7: `E.M` in an array/STRUCT literal used as a TYPE default is refused only when a variable uses the type;
      `E.M` refusals are in pass 3, so a type error hides them; UNION `=` is reported as "two STRUCT values";
      a test file's `((p1)) = p2` of two STRUCTs is not refused under iec-3.
- [x] (fork #212, 2026-11-24) `--compile-lib` and `--test` print no source warnings (FB_init/FB_exit warnings missing there).
- [x] (fork #212, 2026-11-24) Diagnostics after an IL POU are shifted by the IL→ST line changes.
- [x] (fork #212, 2026-11-24) `analyzeTestFile()` without a dialect argument uses the default feature set.

Tooling and tests:
- [x] (fork #212, 2026-11-24) Tests leave `/tmp/strucpp-*` directories behind (about 6200, 9.3 GB, once filled the disk); `strucpp --test`
      leaves `/tmp/strucpp-test-*` when a test fails. Remove temp dirs in `afterAll`.
- [x] (fork #212, 2026-11-24) `cpp-compile` `with_lock` test failed once under load and passed on rerun (possible flake).
- [x] (fork #212, 2026-11-24) Language server: a pointer used as a FOR control variable is not flagged.

## Batch 5 — further findings (added 2026-11-23; done 2026-11-23, fork #190–#197)

Reported against releases L and N. Quick ones first:
- [x] **Start-up cost** (fork #190, 2026-11-23; cold check 837 → 571 ms): the test parser (`testParser`, `src/frontend/parser.ts`) is constructed at module load next to
      the main parser, and each construction runs the parser library's self-analysis — most of a cold compile's CPU.
      Build it lazily, on first use under `--test`. Keep the CLI's order (load modules, read the primary input once to
      EOF, then discover libraries and compile). Optionally check whether `skipValidations: true` is safe in production.
- [x] **DT/TOD/DATE minus a typed literal** (fork #191, 2026-11-23) is typed DT/TOD (`d1 - DT#2000-01-01-00:00:00`, `TOD#12:00:01 - TOD#12:00:00`),
      while variable minus variable is TIME. IEC Table 30: the result is TIME in every form.
- [x] **Test mode docs** (fork #192, 2026-11-23): `TEST "name"` (double quotes) is accepted since N, but TESTING.md still says it is refused.
- [x] **Test mode install** (fork #193, 2026-11-23): `iec_test.hpp` is not installed with the runtime headers (only in `src/runtime/test`), so a
      test build from an installed release needs an extra `-I`.
- [x] **Test mode** (fork #195, 2026-11-23; it was a parse error, now works in FOR/WHILE/REPEAT/IF/CASE): `ADVANCE_TIME(...)` inside a FOR loop does not advance time per pass (unrolled scans work). Make it
      work in loops, or refuse it there with a clear message.

Check against the standard first:
- [x] **Underscores in literals** (fork #196, 2026-11-23) (decided 2026-11-23: refuse under iec-3 and `--strict`; vendor profiles unchanged):
      IEC Table 5 allows `_` only between two digits. Accepted today: `T#_1s`, `T#1__000ms`, `T#1_ms`, `T#_s`, `T#1._5s`,
      `1__0`, `10_`, `STRING[1__0]`, `CHAR#16#_41`, `CHAR#6_5_` (integer, real, duration and typed literals, STRING lengths).
- [x] **Long conversion names** (fork #194, 2026-11-23; also fixed ~120 typed `<x>_TO_<long>` names that failed g++): `TO_TIME_OF_DAY`, `TO_LTIME_OF_DAY`, `TO_LDATE_AND_TIME` are undeclared while `TO_TOD`,
      `TO_LTOD` and the long `<type>_TO_<type>` names work. Check the standard's conversion table, then accept the long
      spellings of `TO_<type>` for every date and time type as aliases.
- [x] **Member access on a call result** (fork #197, 2026-11-23: feature `call_result_access`, off by default and under iec-3; whether the bundled vendor profiles turn it on is open): `x := f.M(1).nCode;` (a STRUCT result) is a parse error. Decide by the Ed. 3
      grammar; if refused under iec-3, say "assign the result to a variable first" instead of a bare parse error;
      decide separately whether vendor profiles accept it.

Gaps found while reviewing the four fixes above (not yet scheduled; fold into batch 1 or 2 when reached):
- [x] (fork #205, 2026-11-24) **Date/time arithmetic:** `DT + DT`, `TOD + TOD`, `TIME - DT` and `DT * 2` are accepted; IEC Table 30 allows none
      of them. IEC_COMPLIANCE.md also says `DT * number` gives TIME, which is wrong.
- [ ] **TEST names:** escapes (`$'`, `$"`, `$N`) in a TEST name are not decoded; the extension's
      `vscode-extension/server/src/cursor-context.ts` (~line 162) matches single-quoted names only.
- [ ] **Literal underscores in test files:** a misplaced underscore in a STRING length or ARRAY bound declared in a
      test file is not caught (other test-file literals are); `--strict` does not reach test files at all.
- [ ] **Literal underscore check cost:** under iec-3/`--strict` each source is tokenized a second time (~10% on a
      40k-line file); `parse()` could hand back its tokens.
- [ ] **Untyped reals with underscores** (`1_000.5`) do not lex in any mode, though Ed. 3 allows them.
- [ ] **Test files:** the `ADVANCE_TIME` argument is not type-checked (`ADVANCE_TIME(TRUE)` fails only in g++); a
      list-qualified global (`GVL.x`) is undeclared anywhere in a test file.
- [ ] **Call results, not handled:** `^` after a call (`FP()^.x`), a call-result method call as a statement
      (`F().M();`), selectors after `THIS^.M()`; argument *types* in method calls through a member chain are unchecked
      (`fb.M('str')` into an INT input), for variable and call-result receivers alike.
- [ ] **Interfaces and OOP, found in batch 6:** `itf = fbInstance` passes the check, fails in g++; a method VAR_INST FB used as a
      dotted-call receiver (`cnt.Bump()`) fails in g++; a variable or
      VAR_EXTERNAL named like a method of the same FB (`level` / `METHOD Level`) passes the check, fails in g++; a test
      cannot hold a PROGRAM with VAR_EXTERNAL (no default constructor); a FUNCTION writing a CONFIGURATION global through
      VAR_EXTERNAL fails in g++; skipped-debug-table warnings repeat per instance path (25 for one array of FBs holding
      two interfaces) — group them per declaration.
- [ ] **Found reviewing #199:** a method result through a *scalar* variable (`one.State()`) is untyped, so a wrong
      assignment there is not reported; an inherited method with a VAR_OUTPUT on an interface that EXTENDS another fails
      in g++ (`iy.M(8)`); `TYPE T_P : POINTER TO INT` then `tp := ADR(v)` fails in g++; in a method returning
      `POINTER TO S_R`, `PS := ADR(s)` is refused.
- [ ] **Found reviewing #201:** a bit read on a property (`fb.P.4`) emits `FB.P` and fails in g++; a bit read of a
      VAR_GLOBAL CONSTANT in a STRUCT default (`f1 : BOOL := GC.3`) fails in g++.
- [ ] **Found in batch 1 (#202):** an enum with explicit values (`(E1 := 5, …)`) defaults to 0, not its first value;
      with EN = FALSE an FB call's outputs are still copied to their `=>` targets; a bit store to a scalar VAR_EXTERNAL
      is read-then-write (two locks) under STRUCPP_THREADED, so concurrent bit sets can lose a bit — use `with_lock`;
      a named-constant DIM in UPPER/LOWER_BOUND is checked only at run time; `LDATE_TO_LINT(LDATE#…)` fails in g++;
      a STRING(10) written to a STRING VAR_EXTERNAL fails in g++; `j.PJ.M()` through an interface-typed property fails
      in g++.
- [ ] **Found reviewing #204:** a constant `**` above DINT is folded as an integer, so `lr : LREAL := 2 ** 40 / 3` now
      divides as integers (366503875925) while `2 ** 20 / 3` stays real — make it consistent; in `l : LINT := d ** 20 * 4 + 1`
      the power is wide but `*`/`+` wrap at DINT; under --strict `UDINT := 2 ** 3` is refused while `1 + 1` is accepted;
      `**` into a WORD/DWORD/LWORD target keeps `pow` (inexact/UB); `**` in a STRUCT default inside DINT emits invalid C++;
      integer `**` with a negative constant exponent into an integer still uses `pow`; `DIV(ltime, n)` is unchecked.
- [ ] **Found reviewing #205:** `TIME_TO_DATE(T#2d3s)` treats ms as seconds (172803000) and `LTIME_TO_DATE` gives
      non-day values; `1 + ldt` (number on the left of `+` with an L form) is typed INT; a Table 30 error can hide later
      feature-gate errors (first error phase only).
- [ ] **Found in #203:** functional AND/OR/XOR on a signed integer with a literal fails in g++ (also before #203);
      `EXPT(w + 1, 2)` on a WORD is refused with "expects ANY_REAL"; an untyped constant beside a signed/unsigned
      integer still takes the wider type (`si + 3` is INT); a pointer variable's own expression type is its target type.
- [ ] **Found in #206:** through a type alias, `REFERENCE TO` an ARRAY or POINTER alias fails g++ (`ref_bind` no match;
      ADR into a POINTER alias, also a library `PINT : POINTER TO INT` parameter; `rp^` refused); inline
      `REFERENCE TO ARRAY[..] OF T` does not parse; a library-alias `REFERENCE TO TS REF= s` / `REF_TO TS := REF(s)`
      fails g++ where a local alias is refused cleanly; ADR into a `POINTER TO POINTER` input is accepted and segfaults;
      a parameter named like its STRUCT type gives `MYS_` (g++ fails); a library STRUCT-alias result is not assignable
      to its base STRUCT; library enum literals are unusable from a consumer; `VAR_IN_OUT REFERENCE TO T` aborts at run
      time; inherited library FB members are missing from the debug table silently; a METHOD `ARRAY[*]` in/out fails
      g++; a 254-character output captured into STRING(80) is silently not written; development-built archives keep
      the old failures until rebuilt.
- [ ] **Found in #207:** a library FUNCTION/METHOD with an explicit `STRING(254)` in-out given `STRING(80)` fails g++
      (also before); an old default-mode archive's `STRING(20)` in-out given `STRING(20)` fails g++ (length unknown);
      `ARRAY[*] OF STRING` in-out bound to `ARRAY OF STRING(80)` loses the callee's write; a plain STRING STRUCT member
      passed to a `STRING(254)` in-out still warns and copies; `incomplete` debug entries are not collapsed; library
      STRUCT array fields (`__INLINE_ARRAY_BYTE`) and library enum/array aliases stay opaque to the debug table; FUNCTION
      return types record no STRING(n) length; a user alias in-out of an interface METHOD fails g++.
- [ ] **Found in #208:** `TYPE PI : POINTER TO INT; q := ADR(i)` and `MOD(q^, 5)` / `MOD(pi^, 5)` fail g++; nested generic
      calls (`MAX(SEL(b, i, j), 3)`) emit `static_cast<IEC_ANY>` and fail g++; `__NEW` into a non-pointer, into a STRUCT
      `POINTER TO INT` field, or `__NEW(INT, 4)` into a `POINTER TO ARRAY` alias fail g++; REF= through a REFERENCE TO a
      pointer alias fails g++; test-file integer `MOD(a + 1, 5)` fails g++; `strucpp --test` leaves `strucpp-test-*`
      temp dirs on every run; a feature-gate error is hidden when a MOD error is present.
- [ ] **Found in #209:** a POINTER TO/REF_TO stored by assignment into a narrow integer (`n := p`) truncates the
      address on 64-bit hosts; bundled OSCAT `_BUFFER_CLEAR`/`_BUFFER_INIT` rely on it (`temp := pt`) — **needs a user
      decision**; a POINTER TO ARRAY as an integer input fails g++; through a dereferenced `POINTER TO STRING`,
      `ps^ + b` / `ps^ = 1` are not refused (fail g++) and `ps^ + 'x'` builds as concatenation; `ps > 0` fails g++;
      `p^ := 65` into a dereferenced CHAR is accepted; test-file `ASSERT_EQ` on WSTRING or CHAR fails g++;
      `MEMCPY(q, p, 2)` with POINTER TO INT fails g++; MUX with an enum selector fails g++.
- [ ] **Found in #210:** under `--strict`/iec-3 scalar library in/outs are not checked (array ones are); `p := 5` (non-zero
      integer assigned to a pointer) is accepted, and integer function results/conversions into pointer inputs are not
      refused; a library METHOD call inside arithmetic emits plain C++ `+` (`fb.MA(x) + x[1] * 10` gives 1, not 51);
      `s.f.M(...)` with a library STRUCT and FB fails g++; a library ARRAY TYPE records no shape and a library REF_TO alias
      no target; a library STRUCT FUNCTION result into the same STRUCT is refused (39 OSCAT calls); `DAY_OF_WEEK(IN := …)`
      refused; `lw = ADR(x)` fails g++; `ul := p` refused as INT; `ARRAY OF MyI` into `ARRAY OF INT` in/out fails g++; a
      local scalar WORD in/out bound to UINT warns then fails g++; archives older than #210 keep `ArrayView&` METHOD
      prototypes.
- [ ] **Found in #212:** a diagnostic inside an IL body points at generated ST lines (needs an IL↔ST line map);
      POINTER TO FOR loops g++ refuses (`TO 10`, `BY n`) only warn; `FOR p := ADR(x) TO e` (e : PINT) gets a false
      "PINT is not compatible with INT" warning; the FB_exit warning (and likely other AST-name messages) upper-cases
      names; the FOR-variable warning ignores references taken in another POU and the order of REF/ADR assignments.
- [ ] **Found in #213:** `s := 200` (untyped literal that does not fit) gets no default warning; `q.p := ADR(udi)` and
      `q.p := pd` into a STRUCT pointer member fail g++; a wrong-size array into a fixed-size array input fails g++ and
      `ARRAY OF DINT` into `ARRAY OF INT` builds silently; `--strict` misses BYTE arithmetic through a dereference;
      `lw = ADR(x)`, `LWORD_TO_DWORD(ADR(x))` fail g++; namespace-qualified library calls (`plib.F_R`) unsupported;
      argument values of alias type are not checked; conversions/std functions are not argument-checked
      (`DT_TO_TOD(vd)` fails g++); an unknown named FB input (`CTU(RESET := …)`) is not diagnosed; ADR into a REF_TO
      input fails g++; an FB that EXTENDS TON with an LTIME PT fails g++.
- [ ] **Found in #211:** a bare user FUNCTION call in a global initial value fails g++ (prototypes after globals);
      CONFIGURATION globals' initial values are not traced; the pointer analysis is coarse (one unplaceable pointer store
      makes every dereference during global creation read every address-taken global, which can refuse a valid program);
      an interface global that is NULL at creation is refused as a self-read; FUNCTION `VAR_OUTPUT ARRAY[*]` fails g++
      when bound; LTIME→TIME accepted in STRUCT/array initializer fields and FUNCTION/FB inputs; the Table 31 check
      misses STRUCT field defaults; `h.P^` on a POINTER TO property fails g++; an output capture into a property does
      not call the setter.
- [ ] **Packaging:** a stale `vscode-extension/runtime/test/` folder can end up in a VSIX; the `testParser` export was
      removed by #190 (worth a changelog line).

## Batch 6 — OOP through interfaces (added 2026-11-23; done 2026-11-24, fork #198–#201)

Reproduced on `development` `e179e2c`:
- [x] **Result type through an indexed interface element** (fork #199, 2026-11-23): with `arr : ARRAY[1..1] OF I_S` and `METHOD State : E_St`,
      `e := arr[1].State();` fails with "Cannot assign E_ST to E_ST" (as a CASE selector too); a comparison or a scalar
      interface variable works.
- [x] **Interface-typed variables in a POU's VAR crash** (fork #198, 2026-11-23; also fixed a run-time crash after `gIf := fbInst`): a scalar or `ARRAY OF` interface in a PROGRAM's or
      FUNCTION_BLOCK's VAR crashes `debug-table-gen` ("reading 'definition'") once there is a CONFIGURATION. Compile it
      (Ed. 3 allows it); at least an error, never a crash.
- [x] **Global named like a method** (fork #200, 2026-11-23; also the "'X' was not declared" form on a test's SETUP variable, and a method local over a VAR_EXTERNAL with a renamed C++ name): inside an FB implementing `I_Station.Reset`, reading a located global `Reset`
      fails in g++ ("invalid use of non-static member function RESET"). Qualify the global's C++ name.
- [x] **Chained method call with an unbound VAR_OUTPUT** (fork #199, 2026-11-23): `fb.Me().M(5)` / `FF().Me().M(6)` pass the check, g++ fails
      (`__output_tmp` missing; `methodCallOwnerType` in codegen.ts has no MethodCallExpression receiver case). Taken with
      the first item.
- [x] **NOT over an AND of comparisons** (fork #201, 2026-11-24; also fixed: `NOT (w.3)` and `NOT (w.3 AND …)` were always TRUE — a bit read is now a BOOL, so `SHL(w.3, 2)` is FALSE, not 4): `NOT ((a >= DINT#6) AND (b >= DINT#6))` passes the check and fails in g++
      ("no matching function for call to NOT(int)"); the AND of two comparisons is emitted as an int.

## Planned features (decided, not bugs)

- **Lifecycle methods for dynamic instances** (user, 2026-11-15, after release N): `__NEW` runs FB_init (base
  first) and `__DELETE` runs FB_exit (derived first, members after their holder). FB_exit at program stop for
  static instances stays open: it needs a stop hook in whatever runs the generated program.
- **S12 iec-4** (waits for the Edition 4 text), including C6; **S8** is on hold until iec-4.
