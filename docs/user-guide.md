# TC Toolkit user guide

The detailed guide to every feature of TC Toolkit, the VS Code extension for Beckhoff TwinCAT 3 PLC
projects. The [README](../README.md) gives the short overview, install steps and licence; the
[CHANGELOG](../CHANGELOG.md) lists what changed in each release.

## Contents

- [Two-pane editor](#two-pane-editor)
- [TC Toolkit sidebar and start page](#tc-toolkit-sidebar-and-start-page)
- [Create a new TwinCAT project](#create-a-new-twincat-project)
- [PLC Objects explorer](#plc-objects-explorer)
- [PLC Libraries explorer](#plc-libraries-explorer)
- [Update Library Definitions](#update-library-definitions)
- [Structured Text language support](#structured-text-language-support)
- [Generate ST](#generate-st)
- [Build project](#build-project) and its [C++ output](#c-output-optional)
- [Build and activate through XAE](#build-and-activate-through-xae)
- [Online monitoring](#online-monitoring-live-values-write-plc-watch), including the
  [TwinCAT 3.1.4026 user-mode runtime](#twincat-314026-user-mode-runtime)
- [Unit tests](#unit-tests) and their [library stubs](#library-stubs)
- [Compare TwinCAT XML as ST](#compare-twincat-xml-as-st)
- [For AI coding assistants](#for-ai-coding-assistants)
- [AI agents (MCP server)](#ai-agents-mcp-server): [connect](#connect-an-agent),
  [what an agent can do](#what-an-agent-can-do) and [cannot do](#what-an-agent-cannot-do),
  [library tools](#library-tools),
  [safety](#safety), [remote windows](#remote-windows), [troubleshooting](#troubleshooting-the-connection)
- [Settings](#settings)
- [How library symbols are resolved](#how-library-symbols-are-resolved)
- [Known limitations](#known-limitations)

## Two-pane editor

Opens `.TcPOU` / `.TcGVL` / `.TcDUT` / `.TcIO` with the Declaration (variables) on top and the
Implementation below, separated by a resizable splitter. No raw XML.

![The two-pane editor on FB_Cylinder: the header with the object's path, type tag and member list, the Declaration pane on top and the Implementation below](images/two-pane-editor.png)


The editor's header is one slim row in your theme's colours. On the left, after the TC Toolkit mark (hover
for the version), where the object lives: the PLC
project, the folders inside it and the object's name (hover for the full path), then a small type tag (POU,
GVL, DUT, IO, …) and the list of the object's methods, properties and actions. On the right, quiet status
items: the PLC state (*PLC Run*, *PLC Stop*, …) and *Online* while online, *Building…* (or *XAE build…*)
while a build runs, *Manual Sync* while Auto Sync is off, and the sync state (*Synced*, *Unsaved Changes*).
In a narrow editor the status items shrink to coloured dots (hover for the text) before the object's name
is cut. Then a **Build** button (the hammer: one click checks the project with the IEC 61131-3 compiler) and
**Actions ▾**, the menu with everything else (in a very narrow editor it folds to **⋯ ▾**):
**Generate ST** (with *Choose projects…* when the workspace has several PLC projects), **Build** with its
options (*Generate C++*, *Build with g++*, and the XAE entries on Windows), **Start PLC** / **Stop PLC**
(only while online) and **Auto Sync** (on: every edit is written to the file as you type; off: edits wait
for Ctrl+S). A disabled entry says why on its second line; the menu's foot shows the extension's version.
The menu works from the keyboard (Enter, Space or the arrow keys open it; the arrows, Home and End move;
Escape closes it).

The editor tab's title bar has buttons for **Build through XAE**, **Build and Activate**, **Show Activation Targets** (those three on Windows only) and **Go Online** / **Go Offline** (one button that follows the online state).
The same buttons sit in the **PLC Objects** view's title bar while the workspace has a PLC project, and as
tiles on the start page, so they are at hand with no file open.

**When a file changes on disk under your unsaved edits** (Auto Sync off; changed by another tool, a git
checkout or a coding agent), your edits are kept, never dropped or overwritten. If the change left the parts
you edited alone, they simply stay pending on the new file. If it touched them, the status reads *Changed on
Disk: Unsaved Changes Kept* and a notification offers **Keep My Edits** (they stay pending on the new file;
saving writes them over the parts they touch), **Compare** (the file on disk next to the file with your
edits) and **Discard My Edits**. An edit whose method, property or action was renamed or deleted has no place
to go: Compare shows its text on its own, and it stays until you discard it. Saving while the file is in this
state asks first.

## TC Toolkit sidebar and start page

The extension has its own icon in the Activity Bar. It opens the **TC Toolkit** sidebar, which holds three
views: **Start**, **PLC Objects** and **PLC Libraries**. (Objects and Libraries used to live in
the Explorer; you can still drag them back there.)

**Start** offers *Create New Project…*, *Open Existing Project…* and *Open Start Page*, plus links to this
user guide (*Getting started*), the roadmap, the release notes, the issue tracker and the settings. **Open Start Page** opens a full
page in an editor tab with:

- **Create new project** — choose TwinCAT 3.1.4024 or 3.1.4026, a name and a location, then *Create*.
- **Open existing project** — a solution (`.sln`) or a folder, and the most recent TwinCAT solutions
  you opened or created here. Two are listed; when more are remembered (up to ten), a **Show all** tile
  expands the list. `tcToolkit.startPage.recentProjectsShown` changes how many are listed.
- **Project actions** — *Generate ST*, *Update Library Definitions* and *Build project* (see
  [Build project](#build-project)), then *Build through XAE*, *Build and Activate through XAE…* and
  *Show Activation Targets* (on Windows, where XAE can run) and *Go Online…*, which becomes *Go Offline*
  while you are online.
- **Unit tests** — *Run all tests* (with the last run's counts), *Open Test Explorer* and *Refresh tests* (see
  [Unit tests](#unit-tests)).
- **Git diffs as ST** — *Enable ST diffs in Git*, *Disable ST diffs in Git* and *Refresh ST changes* (see
  [Compare TwinCAT XML as ST](#compare-twincat-xml-as-st)); the same choice is the `tcToolkit.git.stDiff` setting.
- **Help and links**, and **Settings** — which also shows where the XAE Shell of each TwinCAT version
  was found (see [Settings](#settings)), with *Change…* and *Detect again*, and the same for **g++**
  (optional, used only by *Build with g++*): the path set in `tcToolkit.compiler.gppPath`, or — while it
  is empty — the g++ a build would use, or *not found*; a set path that does not work, or a g++ older
  than 7, is marked with a warning. Its *Change…* opens the setting in your User settings; *Detect again* runs *Detect g++*.

Every one of these is also a Command Palette command under **TC Toolkit:** (*TC Toolkit: Create New
Project…*, *TC Toolkit: Open Start Page*, *TC Toolkit: Generate ST*, …). The page works offline and follows
your colour theme.

## Create a new TwinCAT project

*TC Toolkit: Create New Project…* writes a new, empty TwinCAT solution to `<location>/<Name>/`, from a
template TwinCAT XAE itself produced: the solution and the system project are named `<Name>`, the PLC
project `<Name>_PLC`, and it contains `MAIN`, the `PlcTask` that calls it, and an empty global variable
list `GVL_Main`. Every project identity (GUID) is generated fresh, so two projects made this way never
clash. The name must be a valid identifier (letters, digits, underscores). It creates a new solution
only: a folder that already holds a TwinCAT solution is refused. When it is done you choose whether to
open it in this window, in a new window, or add it to the workspace. No TwinCAT installation is
needed to create one; you need TwinCAT XAE to build and run it.

## PLC Objects explorer

Browse POUs, interfaces, GVLs, DUTs and their methods, properties, actions and virtual folders.
Create and delete files, folders, methods, properties and actions — the nearest `.plcproj` is kept in
sync automatically. A project's generated `.st` files and its sidecar unit tests (`*.test.st`, see
[Unit tests](#unit-tests)) are listed too; they open as Structured Text and take no TwinCAT command.

![PLC Objects: the sample project's folders, with FB_Cylinder open to show its properties and methods](images/plc-objects.png)

The tree follows you: while the PLC Objects view is showing, switching editors reveals and highlights the matching item; when you open the view later, it goes to the file you are in.
Its title bar has the editor tab's buttons — Build through XAE, Build and Activate, Go Online / Go Offline
and Show Activation Targets — while the workspace has a PLC project (VS Code shows a view's title buttons
when the pointer is over the view or it has focus).

**See the real TwinCAT hierarchy.** When the opened folder contains TwinCAT solutions, the explorer
shows the solution first and every PLC project belonging to it underneath:

```text
TcToolkitSample             Solution (.sln)
└─ TcToolkitSample_PLC      PLC project (.plcproj)
   ├─ GVLs
   ├─ POUs
   └─ DUTs
```

A solution can contain any number of PLC projects, and a workspace can contain several solutions.
Same-named solutions are given the shortest parent-folder suffix needed to distinguish them, while
PLC-project names are compared only with siblings in their own solution. A `.plcproj` not referenced
by a solution remains available as a top-level project. If there is no TwinCAT solution, the explorer
keeps the existing project/folder view. Go to Definition and Find References expand this complete
chain and highlight the exact method, property, accessor, action or transition that was opened.

**Every kind carries its own icon**, so the tree is readable at a glance: function blocks, programs
and functions are told apart rather than sharing one file icon, a DUT shows whether it is a
structure, an enumeration, a union or an alias, and methods, properties, property accessors, actions
and transitions each have their own glyph. Hover a row to see its kind spelled out.

**Reorganise by drag & drop.** Drag a method, property or action into one of its POU's virtual
folders — or onto the file node to move it back to the root. The edit is a single `FolderPath`
attribute on the member's tag, and folder tags are placed exactly where TwinCAT expects them, so
XAE loads the result cleanly. Drag files or whole folders into other folders and the `.plcproj`
is re-synced automatically. Incompatible drops simply do nothing: a component never leaves its
file, a folder cannot be dropped into its own subtree, and a name collision at the destination is
refused rather than overwritten.

**Duplicate by copy/paste.** Right-click → **Copy** / **Paste**, or **Ctrl+C** / **Ctrl+V** while
the view is focused. Where a drag *moves*, a paste *duplicates* — so a copied method may be pasted
into **another** function block (interface members only into interfaces), pasting onto a component
drops the copy beside it in the same virtual folder, and a name clash prompts with a ready
`Name_Copy` suggestion. Pasting a copied *file* always asks for the new object's name, then rewrites
everything that carries its identity — the root name, the declaration header, the `LineIds`, and
every internal Id GUID — so the duplicate never collides with its source in TwinCAT.

**Insert your own objects into the code.** Right-click a POU, interface, GVL, DUT or one of its
members → **Insert at Cursor** to drop its bare name into the pane you were last editing, or
**Insert Definition at Cursor** (POUs and members) to get a ready-to-fill call with the object's
real parameter list, laid out and typed exactly like the Libraries view does it:

```
fbGripper(
    bExecute := ,  // BOOL
    nId      := ,  // UDINT
    bDone    => ,  // BOOL
);
```

A function block inserts a derived **instance** name (`FB_Gripper` → `fbGripper`), because ST calls
an instance and never the type — replace it with your own. Functions and programs insert under their
own name, and a method or action inserts bare, since the instance to call it on is whatever you
already have.

**Rename anything, reference-aware.** Right-click → **Rename**, or **F2** while the view is focused.
Files, methods, properties, actions, transitions, disk folders and virtual folders can all be
renamed in place — the XML identity (tag name, declaration header, `LineIds`) and the `.plcproj`
follow automatically, and internal Ids are kept so TwinCAT sees a rename, not a new object. If the
symbol is referenced in code, a dialog offers the choice: **rename only**, or **rename and update
every reference** across the project — call sites, instance declarations and qualified uses alike,
**including the references that live outside the code**: symbol paths in visualizations
(`.TcVIS`/`.TcVMO`), dynamic-text entries in text lists (`.TcTLO`/`.TcGTLO`), and the POU a task
calls (`.TcTTO`) — so the project keeps building. Updates are applied conservatively: a path is only
rewritten when it provably resolves to the renamed symbol through the project's types, a task's POU
call is only rewritten when it names that exact object (never a library POU like
`VisuElems.Visu_Prg`), and any occurrence that cannot be matched exactly is skipped and reported
rather than guessed at. Renaming a method or property of an interface (or one that implements it) also
renames it in the interface and in every other function block that implements it, so the project
still builds; a method that only shares the name is left alone. A rename is one undoable step:
**TC Toolkit: Undo Last Rename** (Command Palette) puts back every file it changed, the file name and
the `.plcproj` entry included.

## PLC Libraries explorer

Lists every library referenced by the project's `.plcproj` **by the namespace you actually type in
code**. That matters, because the three names a library carries often differ — TwinCAT's recipe
library is `RecipeManagement` in the project file, `Recipe Management` by title, but
`Recipe_Management` in ST — so the namespace is the row label and the title, version and company are
the description.

Expand a library and its types are grouped by kind — **Function Blocks**, **Functions**,
**Interfaces**, **Structures**, **Enumerations**, **GVLs**, **Data Types** — each with a count, since
a library can carry hundreds of types. Expand a type to see its fields and its **methods**, each with
its signature; expand a method to see its parameters. Grouping is read from the library's own data
rather than guessed from name prefixes, so a type is filed by what it *is* — `E_DriveDynamicParameter`
is not an enumeration, whatever its name suggests.

Right-click a row for:

- **Insert at Cursor** — drops the namespace (or the qualified type name, or a method name) into the
  pane you were last editing and opens the suggest list.
- **Insert Definition at Cursor** — for a function block, function or method, inserts a ready-to-fill
  call with its whole parameter list laid out and typed (inputs bind with `:=`, outputs with `=>`):
  ```
  Tc2_Standard.TON(
      IN := ,  // BOOL
      PT := ,  // TIME
      Q  => ,  // BOOL
      ET =>   // TIME
  );
  ```
- **Copy Namespace** / **Copy Qualified Name**.
- **Change Library Version…** (on a library) — use another installed version, or `*` for the latest one. Only the
  version in the project's `.plcproj` changes (a pinned library's `*` is written `newest`, as XAE does), also where the project overrides a placeholder's version. Reload the project in XAE if it is open there.

After a library is added or its version changed, the message offers **Update Library Definitions**, since the
definitions on this machine may no longer match. *Don't show again* turns the offer off; the setting
`tcToolkit.libraries.suggestUpdateDefinitions` turns it back on.

**A library with no local data** (a fresh clone has no `_Libraries` folder or `.tmc`) shows the
definitions from its unit-test stub pack, when there is one (see [Library stubs](#library-stubs)): its
row says **stub**, and its tooltip says where the definitions come from. There is one stub per library, for one
version of it: a row that says **stub for 3.3.75.0** means the stub describes that version while your project uses
another one, or the latest installed. (A pack made from the public documentation alone does not say its version.)
They are declarations without any code, and may leave out an input or output whose type the pack lacks.
`tcToolkit.tests.libraryStubs` set to `off` turns this off too.

**A library known only in part** (the `.tmc` from a build lists just the types your project uses) gets what is
missing from its stub pack: its row says **part stub**, each added type says **stub**, and a type that only gained
rows says **part stub**, with **stub** on each added row. A stub never replaces a definition that is known. After
[Update Library Definitions](#update-library-definitions), the types and parameters are XAE's own, and the stub adds
only what XAE's export leaves out: struct fields, enum values, methods and properties. Your local definitions show at
once; the stubs follow when they are downloaded.

The view re-indexes itself when the `.plcproj` changes, so a library added in TwinCAT appears without
a reload.

### Add a library reference

**Add Library Reference…** in the Libraries view title menu (also in the Command Palette) lists the
libraries installed on this machine and writes the chosen one into a project's `.plcproj` — the two
reference forms XAE writes: a `PlaceholderReference` that resolves to the latest installed version,
or a `LibraryReference` pinned to one exact version. Libraries the project already references are not offered.

1. **The library.** The list is grouped by vendor, Beckhoff's first and the compiler's own system libraries
   last. Each library is one row: its name, its installed version or versions (newest first) and a short
   description. Type to filter by any of these.
2. **The version.** `*` uses the latest installed version when the project is built; or pick one installed
   version to pin it.
3. **The namespace,** filled in from the library and editable. Some, mostly system libraries, declare none, and you type it.

Installed libraries come from XAE's installed-libraries (Managed Libraries) folder, plus every folder in
`tcToolkit.libraries.repositoryFolders`. When `tcToolkit.libraries.managedLibrariesPath` is empty on
Windows, every existing folder among the ProgramData default, its 3.1 variant,
`%TwinCAT3Dir%\Components\Plc\Managed Libraries`, the `Lib` repository folder and a bounded search under
`%ProgramData%\Beckhoff\TwinCAT` is used (a machine with 4024 and 4026 has both stores, and a project may
use libraries from either). If none exists — or the configured folder cannot be read — the command says
XAE's installed-libraries folder could not be found, lists the paths it used or tried, and points at
`tcToolkit.libraries.managedLibrariesPath`. On other platforms the store must be configured. A configured
folder that holds no archives says so. A library's details come from the `projectinfo` file XAE keeps beside
it; an archive without one (copied into a folder of your own) may show less. If TwinCAT XAE is open, reload the project there to see the
new reference. Adding a reference never installs a library.

The same operation is available to an AI agent as `add_library_reference` (see
[Library tools](#library-tools)).

### Install a library

**Install Library…** in the Libraries view title menu (also in the Command Palette) offers the stub-pack
libraries this machine does not have installed yet and installs the chosen one with Beckhoff's package
manager, `tcpkg`. It lists the same pack catalogue as [Library tools](#library-tools), hides the libraries
the installed-library store already holds, and shows each one's category. When the pack's docs name the
package that installs a library, that package is used. When they do not, the command searches your feeds
with the read-only, non-elevated `tcpkg list <library> --as-json` and offers the matches; only when the
search finds nothing does it show that command and ask for the package name.

It checks that TwinCAT XAE is closed first (and keeps asking with **Retry** / **Cancel** while it is
open), then shows a modal with the exact command: nothing runs without **Run**. The terminal runs a
non-elevated PowerShell that starts `tcpkg` elevated in its own visible console — accept the Windows admin
prompt — so its output and outcome stay in front of you. Your credentials and package feeds are never asked
for or stored: `tcpkg` uses your own setup, and a missing feed is reported with `tcpkg`'s own message. `-y`
is passed by default (it suppresses `tcpkg`'s own confirmation, because the modal already asked); change it
in `tcToolkit.libraries.tcpkgInstallArgs` if your `tcpkg` version needs something else. For a TF product
package the picker row and the confirmation say engineering installs need no licence, while running the
product on a target may need one.

When `tcpkg` exits, the installed-library store is read again. If the library is now there, a notification
offers **Add Reference…** (the command above). If it is not, the exit code is shown and you can try
**Add Library Reference…** after XAE has refreshed. Engineering installs work without a licence; running
the product on a target may need one. `tcpkg` is a Windows tool; elsewhere the command says so and
changes nothing.

## Update Library Definitions

> ### ⚠️ Requires a TwinCAT XAE installation
>
> It drives your installed TwinCAT once to export data that exists nowhere else on disk. On a
> machine without TwinCAT the command says so and changes nothing — the editor, the explorers, the
> language support and *Build Project* keep working offline.

The toolbar button at the top of the Libraries view enriches what the toolkit knows about your
libraries: **function parameter and return signatures, the inputs/outputs of function blocks your
project has not used yet, and global constants** — none of which can be read from the library files
themselves. Only TwinCAT can export them, so this one command drives your installed TwinCAT once to
dump them into a `library-signatures.xml` in the workspace, which the extension then indexes offline.

It asks **which XAE Shell to use, 32-bit or 64-bit**, every time. That is not a formality: a library's
signatures can differ between the two — visualisation libraries especially — so pick the one your
project is built with. If you always use the same one, set `tcToolkit.libraryDefinitions.shell` and the
prompt goes away. If a shell is installed somewhere unusual, put its path in `tcToolkit.xaeShell.path4026`
(64-bit) or `tcToolkit.xaeShell.path4024` (32-bit): a configured path that exists is the one that is driven.

![The Settings editor filtered to xaeShell.path: the XAE Shell paths for TwinCAT 3.1.4024 (32-bit) and 3.1.4026 (64-bit), with example values](images/settings-xae.png)

If your project pins a library version that the chosen shell does not have installed, the closest
installed version of the same major release is used instead, rather than dropping the library.

It drives its **own** shell instance and leaves any you already have open alone, including their
unsaved work. It briefly opens a TwinCAT window while it runs (about a minute).

## Structured Text language support

![Completion after GVL_Hmi. lists the global list's members with their types](images/completion.png)


- **Code completion** is context-aware: it offers only what is legal at the caret, so `x : ▮` gets
  types and library namespaces (not `END_IF`), `x := ▮` gets values, and a call's parentheses get its
  parameters first. It covers local and method variables, POU members, GVL globals, DUT struct fields,
  enum members, dotted member access (`fb.member`, including through `REFERENCE TO` / `POINTER TO`),
  named parameters (including `FB_init` arguments at a declaration), struct fields inside a structured
  initializer, standard types and keywords, the standard function/FB library (`TON`, `ADR`,
  `INT_TO_BYTE`, …), snippets for common constructs (`IF`, `CASE`, `FOR`, …) — and the symbols of the
  project's referenced libraries, behind their namespace (`Tc2_Standard.▮`) and without it (`FB_Iot` offers
  `FB_IotFunctions_Message`): types where a type belongs, functions and enums in code, below your own names.
  Only the libraries in the project's `.plcproj` count; one this machine has no definitions for is completed
  from its [stub pack](#library-stubs).
- **Diagnostics** know the same library names, so a type or function of a referenced library is not reported as
  undeclared, also when only its stub pack describes it. They catch unbalanced blocks (`IF`/`END_IF`, `CASE`, `FOR`, `WHILE`, `REPEAT`),
  undeclared identifiers, and type errors: member access against a resolved type (`fb.NoSuchField`),
  named call arguments (`fb(badParam := …)`) and clear assignment mismatches (`anInt := aStruct`).
  They understand pragmas (`{attribute …}`, `{region}`), direct I/O addresses (`AT %I*`), typed and
  time literals, `AND_THEN` / `REF=`, inheritance (`EXTENDS` / `IMPLEMENTS`), the standard library and
  your referenced libraries. **Conservative by design**: anything that cannot be fully resolved is
  never flagged, so you do not get a wall of false errors. Each check can be turned off — see
  [Settings](#settings).
- **Go to Definition** works across components and files, jumping into the right file and pane and
  highlighting the symbol — including named parameters at call sites and FB-instance initializers.
- **Find References** always populates the dedicated **PLC References** panel with the complete
  result set — every occurrence across files and components, grouped by file and component — and also
  shows the in-view occurrences in Monaco's inline peek. Named arguments resolve to the right owner,
  including `FB_init` inputs written at an FB's declaration site (`inst : FB_T(p := v)`). Matching is
  case-insensitive, as ST itself is.
- **Pragmas** are understood as the metadata they are, in all five categories TwinCAT documents —
  attributes, messages, conditional compilation, regions and warning suppression — and each is
  highlighted for what it is. Typing `{` offers the pragma heads, and `{attribute '▮'}` offers **78
  attribute names** — the ones
  Beckhoff documents plus the ones that only occur in the wild (`object_name`, `TcGenerated`, …).
  Unknown names are never flagged: TwinCAT supports user-defined attributes, and one you invented is
  highlighted exactly like a built-in. **Hovering a pragma** explains its category, shows its syntax and
  links its Beckhoff Infosys page where there is one.
- **Folding follows ST's structure**, not indentation. `{region "…"}` … `{endregion}` collapses (nested
  regions included), as do `VAR`…`END_VAR` and every other declaration section, `IF`, `CASE`, `FOR`,
  `WHILE`, `REPEAT`, `STRUCT`, `UNION` and `TYPE` — in the declaration pane as well as the
  implementation, so a 200-line `VAR` block folds to its heading. Nothing folds where ST has no block,
  so an attribute pragma or an oddly indented line never grows a fold arrow of its own, and a stray
  `{endregion}` is ignored rather than cutting a fold short.

## Generate ST

Export the PLC projects to clean, compiler-friendly `.st` files (the editor's **Actions** menu,
*TC Toolkit: Generate ST*, or the start page; with several PLC projects you pick which). Each project's
files are written inside that project's own folder, under `<PLC project>/ST_Files/`, mirroring the
project's layout. A folder of TwinCAT files without a `.plcproj` is exported to `ST_Files/` at the top
of the workspace. The generated files show up in the **PLC Objects** tree under each project's
`ST_Files` folder right after a run; click one to open it as text. That folder is output, not project
content: the create, delete, rename and paste commands of the PLC Objects view do not apply there, and its `.st` files are
never read back as sources.

## Build project

*TC Toolkit: Build Project* (also on the start page as the *Build project* tile, and as **Build** in the editor's
**Actions** menu, which compiles the project the open file belongs to) checks a PLC project with **an external IEC 61131-3
compiler** — a full compiler front end, so it catches what the built-in diagnostics deliberately leave
alone. With several PLC projects you pick which one. By default it only checks: nothing is generated, and
nothing is written into your project (the compiler reads temporary copies, deleted when the run ends).
It can also write the project as C++ and compile that with g++ — both off by default, see
[C++ output](#c-output-optional) below.

- What is checked is what you see: unsaved edits, and Manual Sync edits not yet written, are included.
- Errors and warnings appear in the **Problems** panel on the object's file, with the component, pane and
  line in the message, and as squiggles in the editor panes. A problem's code is a link that opens that
  component and pane on the right line; *Show Problems* on the summary notification opens the Problems panel.
- The status bar shows the last run's error and warning counts. Editing a component clears its results
  (they described the old text); the next run replaces them all.
- A run can be cancelled, and is stopped after two minutes.
- The project's **compiler defines** (the *Compiler defines* field of the PLC project's Compile settings,
  `NAME` or `NAME := 'value'`, comma-separated) are passed on, so `{IF defined(NAME)}` and
  `{IF hasvalue(NAME, 'value')}` blocks are checked the way they build — for the *Debug* configuration
  on *TwinCAT RT (x64)* when the `.plcproj` gives defines per configuration. Values are passed exactly, numbers
  included, and a define never becomes a variable, so a global constant of the same name still compiles. An
  object's own compiler defines (set in that object's properties) apply inside that object only, on top of
  the project's. An entry that cannot be used is listed in the *TC Toolkit Compile* output.

**The compiler ships with the extension** — there is nothing to build or download. It runs as a
separate process under **Node.js 22 or newer**, which the command finds by itself: `node` on your
`PATH`, then (on Windows) the usual install locations — the Node.js installer, nvm-windows, Volta and
fnm — and last VS Code's own runtime, when that is Node.js 22 or newer (recent VS Code versions are). If
none is found, the command says what it tried and how to fix it: install Node.js 22 or newer from
nodejs.org, or set `tcToolkit.compiler.nodePath` to a Node.js 22+ executable.

The IEC standard function blocks and functions (`TON`, `R_TRIG`, `CTU`, `LIMIT` …) are known to it.
**Library calls** (Tc2_System, Tc2_Utilities, Tc3_… and third-party libraries) are checked from what your
own machine already has: the signatures written by *TC Toolkit: Update Library Definitions*, the project's
`.tmc`, and the library archives the project references. For each run the extension writes declarations
of the library functions, function blocks, types and constants the project uses — their interfaces only:
no library code and no library documentation — into the run's temporary folder, and deletes them with it;
nothing is stored or sent anywhere. Library calls are then checked like your own (argument and parameter
names, types). Where a library symbol has no usable declaration (no signatures yet, a type the compiler
does not support), an "undeclared" error about that symbol is not shown; the summary says how many were
left out. Without the signatures only types are checked, and the summary suggests running *Update Library
Definitions*. The built-in diagnostics remain the conservative check. To use a different build of the compiler, point
`tcToolkit.compiler.path` at its command-line file (`.cjs`). The compiler is free software under the GNU
GPL v3; its licence, source link and third-party notices are in `resources/compiler/` and
[`THIRD-PARTY-NOTICES.md`](../THIRD-PARTY-NOTICES.md).

### C++ output (optional)

Build Project can also turn the PLC project into C++. Both steps are **off by default**; turn them on
under **Build** in the editor's **Actions** menu, with the small arrow on the start page's
*Build project* tile, or in the settings:

- **Generate C++** (`tcToolkit.compiler.generateCpp`) — when the check finds **no errors**, the project
  is written as C++ into a `CPP_Files` folder next to its `.plcproj` (beside `ST_Files`):
  `<project>.cpp` and `<project>.hpp`, one pair per PLC project. A check with errors writes nothing.
  A project that uses **library** blocks or functions (for example from the Beckhoff libraries) is
  generated too, but the library's own code is not available: its function blocks and functions are in
  the C++ as declarations with **empty bodies**, so neither the C++ nor the g++ check covers them. The
  summary says so and names the libraries (as the `.plcproj` references them, e.g. `Tc2_Standard`), the
  *TC Toolkit Compile* output lists the library blocks used, and a comment at the top of the generated
  files names them. A library symbol with no usable declaration at all (see *Update Library Definitions*
  above; or one that needs a type the compiler does not support, such as `LTIME`) stops the generation:
  the summary and the *TC Toolkit Compile* output name it and its library.
  The summary and the status bar say what was written; **Open C++** opens the file.
- **Build with g++** (`tcToolkit.compiler.buildWithGpp`) — also compiles that `.cpp` with g++, as a
  check that the generated code builds (`CPP_Files/<project>.o`; nothing is linked or run). g++'s errors
  appear in the **Problems** panel on the generated files (source *TC Toolkit g++*), and its full output
  in the *TC Toolkit Compile* output. Turning this on turns *Generate C++* on too; turning *Generate C++*
  off turns it off.

**g++ is optional** — nothing else needs it. It must be **g++ 7 or later**: the generated C++ is C++17
(it is built with `-std=c++17`). On Windows, install MinGW-w64 — for example MSYS2's UCRT64
(`pacman -S mingw-w64-ucrt-x86_64-gcc`), or a WinLibs/w64devkit build; the old `C:\MinGW` (mingw.org,
g++ 6.3) is too old. It is found by itself: `g++` on your `PATH`, then on Windows MSYS2 — wherever its installer put it
(read from the Windows list of installed programs), or in `C:\msys64`, `D:\msys64`, `C:\tools\msys64`
(Chocolatey), `%USERPROFILE%\msys64` or Scoop's folder; its UCRT64, MINGW64 and CLANG64 environments
first — then the usual install folders (`C:\MinGW`, WinLibs, w64devkit, Chocolatey's mingw), and last
MSYS2's own `usr\bin` g++; when several are found, the first one that is 7 or later is used. If MSYS2 is
installed but none of its environments has g++, *Detect g++* and the start page say so: "MSYS2 is installed
at C:\msys64 but has no g++: in the MSYS2 UCRT64 shell run pacman -S mingw-w64-ucrt-x86_64-gcc". A g++ older than 7 is not run: the summary says
"g++ 6.3.0 is too old: the generated C++ needs g++ 7 or later." and offers the setting (and, while the
setting is empty, *Detect g++*). Set `tcToolkit.compiler.gppPath` to use another one; **TC Toolkit: Detect g++**
looks again, but never replaces a value you set: if the setting names an old g++, clear it (or set the new path)
after installing a newer one — *Detect g++* then names the newer g++ it finds. Turning *Build with g++* on fills
an empty setting only with a g++ 7 or later, so a newer g++ installed later is found by itself.
The start page's Settings card shows which g++ that is.
If *Build with g++* is on and no g++ is found, the C++ is still written and the summary offers the
setting (and, while the setting is empty, *Detect g++*). The setting may name `g++.exe` itself, its
folder, or a command on your `PATH`; a path pasted with quotes is fine. The compiler's C++ runtime headers that the build needs ship with the extension.

![The Settings editor filtered to gppPath: the g++ for Build with g++ set to an example MSYS2 path, and the g++ for the tests left empty](images/settings-gpp.png)

**IntelliSense on the generated C++.** With Microsoft's **C/C++** extension installed, TC Toolkit tells it
how to read the files in `CPP_Files`: the compiler's runtime headers that ship with the extension and the
`CPP_Files` folder are on the include path, the language is C++17, and the g++ above is the compiler (not one
older than 7: then the C/C++ extension keeps its own default compiler) — so the
generated `.hpp` no longer shows "cannot open source file iec_types.hpp". The C/C++ extension only uses
a provider that is **selected** for the folder; it picks TC Toolkit by itself only when the folder has no
`.vscode/c_cpp_properties.json`, no `C_Cpp.default.*` setting is set, and no other provider (CMake Tools,
Makefile Tools, …) is installed. Otherwise, after C++ is generated or a `CPP_Files` file is opened, TC
Toolkit asks once per workspace folder: *IntelliSense for the generated C++ needs TC Toolkit as the C/C++
configuration provider.* **Use TC Toolkit** sets `C_Cpp.default.configurationProvider` for that folder
(in its `.vscode/settings.json`); **Not now** asks again in a later session; **Don't ask again** stops it.
A `c_cpp_properties.json` that names another provider wins over that setting, so TC Toolkit then does not
touch the file and offers to open it instead — also when only one of its other configurations names another
provider, because the configuration picked in the C/C++ status bar is the one that counts and TC Toolkit
cannot see which one that is.

To select it by hand: run **C/C++: Change Configuration Provider…** and pick *TC Toolkit*, or set
`"C_Cpp.default.configurationProvider": "a-abushaqra.twincat-plc-toolkit"` in the workspace settings —
or, if the folder has a `.vscode/c_cpp_properties.json`, put `"configurationProvider":
"a-abushaqra.twincat-plc-toolkit"` (or `"TC Toolkit"`) into the configuration that is active in the C/C++
status bar (by default the one named `Win32` on Windows, else the last). The id must match exactly — the
C/C++ extension finds no provider for a value in another case or with spaces around it. Then run
**C/C++: Reset IntelliSense Database** if the old errors stay. Each time the C/C++ extension asks TC
Toolkit for a file, a line is written to the **TC Toolkit C/C++** output channel (and nothing else is: the
channel appears only once the C/C++ extension has asked) — no channel or no line there means the provider is
not selected. Without the C/C++ extension nothing changes.

`CPP_Files` is output, like `ST_Files`: it is shown read-only in the PLC Objects tree and is never read
back as a source. The extension only ever replaces or deletes files there that **it** wrote and that
nobody changed since (it keeps a small record, `.tc-toolkit-generated.json`, in the folder); a file of
the same name you made or edited is left alone, and the summary says so. Renaming the `.plcproj` removes
the old project's files; a Git checkout that only changes their line endings does not count as an edit. It also writes a `.gitignore` there listing its own files so they are not committed by accident; you may delete it (it is then not written again), and a `.gitignore` of your own there is never touched.

## Build and activate through XAE

On Windows with **TwinCAT XAE** installed, the Build group of the editor's **Actions** menu also offers
**Build through XAE** and **Build and Activate through XAE…**; the start page has them as tiles under
*Build project*, and the editor tab and the PLC Objects view have them as title-bar buttons (also in the Command
Palette as *TC Toolkit: Build through XAE (requires TwinCAT)* and *Build and Activate through XAE…
(requires TwinCAT)*). They drive XAE's own Automation Interface from PowerShell, so the real solution is
built with XAE's compiler and the project's real libraries.

- **Headless by default.** The XAE Shell runs hidden with its UI suppressed. Tick **Show the XAE window**
  in the editor's Actions menu (Build group) (setting `tcToolkit.xaeBuild.showWindow`) to watch the shell for the whole build. The
  **TC Toolkit XAE Build** output channel says which mode was asked for and which actually ran (read back
  from the shell: `SuppressUI` and `MainWindow.Visible`).
- **Errors** go to the Problems panel (source *TC Toolkit XAE build*) and the editor panes. Where XAE's
  error list does not say exactly where an error is, the entry ends with *(location approximate)*; the
  full output is in the channel.
- **Activation always asks.** *Build and Activate through XAE…* lists this machine's runtimes (the
  real-time one and any user-mode runtimes; *TC Toolkit: Show Activation Targets* prints the same list),
  you pick one, and a confirmation names it every time — the running PLC on that target stops and
  TwinCAT restarts there. Nothing runs before you confirm. Only runtimes of this machine can be chosen.
- **The PLC starts by itself.** Every activation also installs each PLC project on the target as a
  **boot project with autostart**, so the PLC loads its program and starts on activation and after every
  restart of the runtime — no log-in from XAE needed. The output channel names each boot project and the
  PLC's state after the restart. If a boot project cannot be installed, the activation is still reported,
  with a warning that the PLC has no program and must be started from XAE. The project's own
  *Autostart Boot Project* setting is not changed on disk.
- **The XAE window is always shown during activation**, even in headless mode: activation can raise a
  licence (for example a trial licence) or full-download dialog, and that must be answered in the
  window. TC Toolkit never answers it for you.
- **Cancel** closes the solution without saving and quits only the XAE Shell this build started; it is
  refused while the target is being activated (stopping then could leave the runtime in CONFIG). A
  build stops after `tcToolkit.xaeBuild.timeoutMinutes`; a headless build that shows no progress for
  `tcToolkit.xaeBuild.stallMinutes` offers to re-run with the window shown.
- **TwinCAT's ADS DLL.** The RUN check after activation and the AmsNetId check of a user-mode runtime read
  ADS through `TcAdsDll.dll`. If it is not found, the result says so and offers **Open Setting** for
  `tcToolkit.adsDll.nativeDllFolder` (see *ADS DLL paths* under Settings).

Not done: remote targets, building a single PLC project of a multi-project solution, and writing routes. The solution and `.tsproj` are never saved by these commands.

## Online monitoring (live values, write, PLC Watch)

Connect to a running PLC over ADS and see its variables' values in the editor, watch chosen variables,
and, when you allow it, write a value. It uses the ADS router of the TwinCAT installation on this PC, so
the PLC is reached exactly as XAE reaches it.

![MAIN online: PLC Run and Online in the header, and live values next to the variables in both panes (simulated PLC)](images/online.png)


**Going online.** *TC Toolkit: Go Online…* (Command Palette, or the plug button on the **PLC Watch**
view) asks for the target: **Local runtime** (the PLC on this PC), a target used before, or an AMS Net ID
you type (`5.12.34.56.1.1`, optionally `:851`). The ADS port defaults to 851, the first PLC runtime
(`tcToolkit.online.adsPort`). Going online can be cancelled from its notification; *Go Offline* (or
the status-bar item's menu) closes the connection. The status bar shows the target, the PLC state, the
code check and whether forces are active.

**Routes are set up in XAE, never here.** To reach a PLC on another machine, add the route in XAE as you
would for XAE itself: *SYSTEM → Routes → Add Route* (or *Choose Target System → Search (Ethernet)*),
find the PLC, and add the route (it is created on both sides). Then pick *Enter AMS Net ID…* and type
the PLC's AMS Net ID. TC Toolkit never creates routes and stores no credentials.

**Live values.** While online, the panes show each variable's value next to it: at the end of the line
in the declaration pane, right after the variable in the implementation pane. They refresh every 500 ms
(`tcToolkit.online.inlinePollInterval`) while the editor is visible. Dimmed values mean the PLC is not in
Run, or the connection is being restored. What can be shown:
- PROGRAM variables, global variables (`GVL.x`), members reached through them (`GVL.fbStation.nState`),
  and array elements with a constant index (`aValues[3]`). Structures, FB instances and whole arrays
  show no inline value; add them to the Watch view instead.
- A FUNCTION_BLOCK's variables through one of its instances on the PLC. If it has several, the first is
  used and you are told; *TC Toolkit: Select FB Instance for Online Values…* changes it.
- Not: method and function locals, `VAR_TEMP` and `VAR_IN_OUT` variables (they have no ADS symbol; XAE
  needs a breakpoint for them too), and properties. Every name is checked against the PLC's own symbol
  table first; a variable the PLC does not know shows nothing. A variable whose type on the PLC differs
  from its declaration shows *type differs* instead of a value.

**PLC Watch.** By default the view has its own tab in the bottom panel, next to the Terminal; set
`tcToolkit.online.watchLocation` to `sidebar` to show it in the TC Toolkit sidebar under PLC Objects instead.
It comes to the front when you add a variable. Right-click a variable in the editor → **Add to PLC Watch**, or use the **+** on the view
and type an ADS path (`MAIN.fbStation.nState`). Each watched variable is one ADS notification on change
(`tcToolkit.online.watchCycleTime`, 200 ms); structures and FB instances expand into their members
without costing more. At most `tcToolkit.online.maxNotifications` (100) are active; past that, entries
show *notification limit reached* and you are told once (Beckhoff recommends at most 550 per device).
The list is kept per workspace.

**Start / Stop PLC.** While online, the editor's **Actions** menu has a **Start PLC** / **Stop PLC** entry
(and the header shows the PLC state), and the same toggle sits next to Go Online / Go Offline in the **PLC Watch** title bar (also *TC
Toolkit: Start PLC…* / *Stop PLC…* in the Command Palette). It follows the PLC state the status bar shows:
**Stop** while the PLC is in Run, **Start** while it is in Stop. In any other state (Config, Error, not
read yet, the connection being restored) and while a start or stop is running, it is disabled and says
why (in the menu entry's second line, and in the title-bar button's tooltip). Each click asks first — *Stop the PLC on Local runtime (localhost:851)?* or *Start the
PLC on …?*, one confirm button — and is logged to the **TC Toolkit Online** channel with the target and the
outcome; a failure shows the ADS error. This is ADS WriteControl Run/Stop on the PLC's port, the same as
XAE's start and stop buttons; it does not depend on `tcToolkit.online.allowWrites`.

**Writing values — off by default.** A write sets a value once; the PLC program may overwrite it in its
next cycle. It is **not a force**: TC Toolkit cannot force (forces are set in XAE). To write:
1. turn on `tcToolkit.online.allowWrites` in your **user** settings (a workspace's settings cannot turn it on);
2. after going online, enable writes for that online session (asked the first time, or *TC Toolkit:
   Enable Writes for This Online Session*); going offline turns them off again;
3. right-click the variable → **Write Value…** (or the pencil in the Watch view), type the value, and
   confirm the dialog, which names the target (with its AMS address), the variable, the current and the
   new value and the PLC state. *Write Value…* is offered only in editors of the PLC project the PLC
   runs. If you go online to another target while a write's dialogs are open, that write is refused.

Every write, and every refused or cancelled one, is logged to the **TC Toolkit Online** output channel.
Writes are refused while any TwinCAT editor has unsaved edits, while the code check below does not
pass, when the variable's type differs, and for anything but a single value.

**The code check — what it can and cannot see.** Before showing values and allowing writes, TC Toolkit
compares (1) the project name the PLC reports with your PLC projects (a different name hides the values),
(2) the variables of your project's last build (its `.tmc`) with the
variables on the PLC, and (3) whether a source file changed after that build (the newest of the `.tmc` and
`_CompileInfo\*.compileinfo`, which XAE writes on every build; the `.tmc` alone is rewritten only when a variable changes). Writes need all three.
It **cannot** tell that only code inside a POU changed and was built but not downloaded — XAE compares
an internal compile id that is not available over ADS. Download from XAE before writing.

**Forces indicator.** If forces are active on the target (set from XAE), the status bar says *Forces
active*. Runtimes before TwinCAT 3.1.4026.21 do not report forces; the tooltip then says so.

**Connection modes.** By default TC Toolkit connects through the AMS router on this PC (TwinCAT XAE or
XAR installed). On a PC **without** TwinCAT, set `tcToolkit.online.connectionMode` to `direct` and fill
in the three `tcToolkit.online.direct.*` settings; the PLC then needs a static route to this PC's AMS Net
ID (created in XAE or on the PLC). Direct mode is never used unless you choose it. Do not use it from a
PC that also runs XAE against the same PLC: the PLC accepts one ADS connection per client address, so it
can drop XAE's connection. Reaching a router other than this PC's (`tcToolkit.online.routerAddress`,
for example from Remote-SSH or WSL) is untested.

### TwinCAT 3.1.4026 user-mode runtime

The router of a 4026 **user-mode** runtime (the default on
Windows 11 with Hyper-V or virtualization-based security on) refuses the TCP connection the ADS library
TC Toolkit uses. On Windows, TC Toolkit then switches by itself to TwinCAT's own ADS DLL
(`TwinCAT.Ads.dll`, installed with XAE or XAR), through a hidden Windows PowerShell helper, and says so in
the *TC Toolkit Online* output channel. Everything above works the same way through it; Watch entries
are polled rather than pushed by the PLC. Notes:
- In user mode the PLC runs under the **runtime's own AMS Net ID**, not the router's. *Local runtime*
  therefore first looks up the user-mode runtime on this PC (it reads the runtime's configuration
  and checks that the runtime is running; this takes a second or two and shows a progress
  notification) and goes online to that runtime's AMS Net ID, naming it in the *TC Toolkit Online*
  channel. With several runtimes (or a possible kernel-mode runtime next to it) it asks which one.
  When no running runtime's Net ID can be confirmed it uses the router as before, and if that fails
  the message says why; then use *Enter AMS Net ID…* with the Net ID printed in the runtime's console
  window (`AmsNetId: …`), for example `10.0.0.4.1.1`.
- If the helper cannot start (no `TwinCAT.Ads.dll` found) or cannot reach the PLC either, the message
  names both failures. A DLL that was not found names its setting (`tcToolkit.adsDll.dotNetLibrary` for
  `TwinCAT.Ads.dll`, `tcToolkit.adsDll.nativeDllFolder` for `TcAdsDll.dll`), with **Open Setting**; see
  *ADS DLL paths* under Settings. Other workarounds: run the PLC in a kernel-mode runtime (the library documents
  `tcpkg config set -n xarMode -v KM`, with Hyper-V and Memory Integrity off; not confirmed by
  Beckhoff), or monitor a PLC on another machine.

## For AI coding assistants

[`templates/twincat-project-CLAUDE.md`](../templates/twincat-project-CLAUDE.md) is a portable field guide
to the TwinCAT file formats — the XML anatomy, the rule that edits must preserve everything outside the
CDATA blocks, how to tell the object kinds apart, and the Structured Text facts that most often catch
tools out (ST is case-insensitive; a method's `VAR` block is private to it; `inst : FB_T(p := v)` and
`inst : FB_T := (p := v)` bind to *different* things).

**Copy it into your own TwinCAT project as that project's `CLAUDE.md`.** Claude Code then knows what it
is looking at from the first file it opens, instead of re-deriving the format — or guessing it wrong.

`templates/` also carries a **headless build harness** to copy alongside it: `build_plc_project.ps1`
builds a solution through the Automation Interface (no IDE window, no `devenv` CLI), picks the XAE Shell
that matches the project's saved TwinCAT version, and reports pass/fail as an exit code — plus a
double-click `.bat` wrapper, a full argument reference in `build_plc_project.md`, and COM-free unit tests
for the version logic. There is no unit-test framework for Structured Text, so a compile *is* the test.

With the [MCP server](#ai-agents-mcp-server) connected, an agent can put both into your project itself
(its `install_agent_guide` and `install_build_script` tools); the server also offers the agent the same
guide as a resource.

---

## AI agents (MCP server)

TC Toolkit ships an MCP server, `tc-toolkit`, that lets a coding agent — Claude Code, Cursor, Windsurf,
Claude Desktop, Codex, or VS Code's own agent mode (Copilot) — read, check and change PLC objects
**through the toolkit's own engine** instead of hand-editing the XML. Every change goes through the same
code as the editor and the PLC Objects explorer: only the edited CDATA block changes, GUIDs and `LineIds`
stay as TwinCAT wrote them, and a created or deleted object is registered in, or removed from, the
`.plcproj` in the same step. The server runs on your machine, offline; it is started by the agent's client,
whether or not VS Code is open.

### Connect an agent

Run **Connect AI Agent…** — the sparkle button in the **PLC Objects** view's title bar, the tile in the Start
Page's **AI agents** card, or **TC Toolkit: Connect AI Agent…** in the Command Palette — pick one or more clients, and confirm the dialog
that lists each file and whether the entry is added or updated. TC Toolkit adds a `tc-toolkit` entry to
each client's MCP configuration and leaves the other servers there alone; if a `tc-toolkit` entry is
already there, only its command and arguments are updated and anything you added to it is kept. What it
wrote is listed in the **TC Toolkit AI Agents** output channel (*Show Details*), and *Open File* opens the
file. **Restart the client** (or its MCP servers) to load the entry.

| Client | File written | Which folder the server works on |
|--------|--------------|----------------------------------|
| Claude Code (user) | `~/.claude.json` | the folder Claude Code runs in |
| Claude Code (this project) | `.mcp.json` in the workspace folder | the folder Claude Code runs in |
| Cursor | `~/.cursor/mcp.json` | the folder Cursor opened |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` | the folder Windsurf names to it |
| Claude Desktop | `claude_desktop_config.json` in Claude's app-data folder | the workspace folder you pick (the entry names it) |
| Codex | `~/.codex/config.toml` (or under `CODEX_HOME`) | the folder Codex runs in |

- **Copilot (VS Code's agent mode)** needs no entry: where your VS Code supports MCP server providers
  (1.101 or newer), the server is offered as **TC Toolkit** for the first workspace folder.
- The file keeps its permissions, a configuration that is a symbolic link stays one, and a new file is
  readable by you only. A file TC Toolkit cannot read safely (JSON with comments, for example, or a Codex
  TOML shape it cannot change line by line) is not touched: the message offers **Copy Entry** so you can
  paste it yourself.
- *Claude Code (this project)* and *Claude Desktop* need an open workspace folder. Note that a project
  `.mcp.json` names paths on your machine.
- The server works on one **project root**: the folder named in the entry (`--root`), else the folder the
  client runs in, else the first folder the client names to it — but only when a TwinCAT project is found
  there, never your home folder or a drive root. With none, every tool says so (see
  [Troubleshooting](#troubleshooting-the-connection)). Nothing outside the root is read or written: an
  object a `.plcproj` names outside it is left out, and the tool says how many were.

The entries all start `~/.tc-toolkit/mcp/launch.js`, a small launcher that TC Toolkit writes together with
`config.json` each time it starts and whenever you change a `tcToolkit.*` setting. The launcher starts the
server of the TC Toolkit version you have installed **now**, so an update needs no new entry (see
[what `~/.tc-toolkit` holds](#what-tc-toolkit-holds-and-protecting-it)).

### What an agent can do

The server tells the agent its rules when it connects, and serves the project guide (the TwinCAT file
formats, the edit rules and the Structured Text facts that most often trip tools up) and the build guide as
resources. Its tools:

| Group | Tools | What they do |
|-------|-------|--------------|
| Read and navigate | `list_projects`, `list_objects`, `read_object`, `find_symbol`, `references`, `hover` | List the PLC projects and their object trees; read a component's declaration and implementation with the editor's pane line numbers; find where a project symbol is declared and every use of it. |
| Check | `diagnostics`, `compile` | The language checks the editor shows (advisory; without the library stubs, so a library this machine has no data for is reported as unknown here), and the bundled compiler's full language check of a project — the same check as **Build Project**, without C++ or g++. Both check the files **as saved on disk**. |
| Tests | `write_test`, `list_tests`, `run_tests` | Create or replace a sidecar `*.test.st` file, list a project's test cases, or compile the project and run them with g++. `write_test`/`list_tests` never add anything to the `.plcproj`; `run_tests` is **off unless you allow it** (below). |
| Review diffs | `list_st_changes`, `st_diff` | The repository's changed TwinCAT objects, and one object's Structured Text on two sides (HEAD/a revision/the index vs the working tree), with XML metadata stripped — the same view as **Compare with Git (ST)**. Read-only. |
| Write | `write_object`, `create_object`, `create_member`, `create_folder`, `delete` | Replace a declaration or implementation; create function blocks, programs, functions, interfaces, GVLs and structures, methods, properties (Get and/or Set) and actions, physical and virtual folders; delete any of them. |
| Build | `xae_build` | Build the solution in the XAE Shell, headless — **off unless you allow it** (below). |
| Set up | `create_project`, `install_agent_guide`, `install_build_script` | Create a new solution with one PLC project from the same templates as *Create New Project*; copy the project guide into your project as `CLAUDE.md` or `AGENTS.md`, and the headless build script into `Scripts/`. None of them overwrites a file. |

Clients that show MCP prompts also get two: **review-plc-change** (checks, then compile, then a summary)
and **add-function-block** (a guided create).

A write is refused, with the reason, when the file changed since the agent read it (`write_object` needs
the version `read_object` printed), when a name is not a valid identifier or is a keyword or elementary
type name, when an object or member of that name exists, and when the code could not be stored in the
file. Each write says what it changed, and `write_object` returns the file's language checks.

### What an agent cannot do

- **Rename.** A rename is never a find-and-replace — it reaches visualizations, task configurations and
  other projects — and the server has no rename tool yet. Rename in VS Code (PLC Objects → *Rename*), or
  tell the agent to leave it to you.
- **Activate a configuration, go online, write values or start/stop a PLC.** The agent never touches a
  running machine; `xae_build` only builds.
- **Generate C++ or build with g++** — `compile` is the language check only.
- **Edit anything but Structured Text objects**: no visualizations, task configurations, `.tsproj` or
  I/O, no library references, and no implementation in a language other than Structured Text. The
  `.plcproj` changes only as a side effect of a create or delete.
- **Move or copy objects** — create and delete only.

### Library tools

The server has six library tools: five read the public [library stub packs](#library-stubs) the unit tests also
use, so an agent can look up a vendor library while it writes PLC code, and one adds an installed library to a
project. None of them needs a project open except `add_library_reference`; `suggest_libraries` only reads the
project when there is one, to mark which libraries your `.plcproj` already references.

The packs are downloaded on demand into the same cache (`~/.tc-toolkit/library-stubs`) and checked against the
index's SHA-256 when they are downloaded. A pack's `<Lib>.docs.json` supplies the one-line library description, the
public page and each symbol's folder, kind, owner, summary and link. For a pack that has docs, only that small file
is fetched to search, so a lookup does not download every `.stlib`; a pack without docs (an older pack, or a cache
from before the docs existed) has its `.stlib` downloaded when it is searched instead. Packs published before the
docs existed still work: names, folders, kinds and declarations then come from the `.stlib`'s manifest and shipped
Structured Text, and the answer says descriptions and links are not available.

| Tool | What it answers |
|------|-----------------|
| `list_libraries` | The libraries, filtered by category or keyword, each with a one-line description and its dependencies. |
| `find_library_symbol` | Which library declares a block, type, interface or global, and in which folder (DUT, GVL, ITF or POU). |
| `get_library` | A library's description and its contents, grouped by folder. |
| `get_library_symbol` | One symbol's full declaration (inputs, outputs, types and defaults), the library version it describes where the stub pack says, and a link to the vendor's public documentation. |
| `suggest_libraries` | Libraries ranked for a task such as "read a drive parameter over SoE", each marked as already referenced by your `.plcproj`, installed and still to add in XAE's Library Manager, or not installed (the installed state is unknown where the store cannot be read). A not-installed library's line also carries the `tcpkg install` command (or the `tcpkg list` term when its package is unknown) when `tcpkg` is located; otherwise a note says to set `tcToolkit.libraries.tcpkgPath`. |
| `add_library_reference` | Adds an installed library to a project's `.plcproj` — an unpinned reference, or one pinned to an installed version — with the namespace. Installed libraries only; it never installs anything and never runs `tcpkg`. |

Every answer about a library's contents says it comes from a stub: the declaration only, with no behaviour.

When `suggest_libraries` names a library that is not installed, it prints the `tcpkg` command that would
install it when `tcpkg` is located (otherwise a note says to set `tcToolkit.libraries.tcpkgPath`); an agent
must show you that command and never run it — only **Install Library…** runs `tcpkg`, after your
confirmation.

The stub-pack tools follow the same settings as unit tests: `tcToolkit.tests.libraryStubs` (`download` by default;
`off` uses only what is already cached) and `tcToolkit.tests.libraryStubsFolder` (a folder of `.stlib` files).
`add_library_reference` and `suggest_libraries` read the installed-library settings instead:
`tcToolkit.libraries.managedLibrariesPath` and `tcToolkit.libraries.repositoryFolders`.
`suggest_libraries` also reads `tcToolkit.libraries.tcpkgPath` and `tcToolkit.libraries.tcpkgInstallArgs`
for the install command it prints (it never runs it). The stub-pack tools are
read-only, and the only file they write is the pack cache; `add_library_reference` writes the `.plcproj` reference
and refuses while that file has unsaved edits in the editor. Offline, the cached index and packs are used with a note.

### Safety

**Your unsaved edits are never overwritten.** Each VS Code window lists the files you have unsaved
changes or unsynced pending edits in (in `~/.tc-toolkit/mcp/unsaved-edits/`, at once and every 30 seconds),
and every write tool refuses a listed file — or a folder holding one — names the window, and tells the
agent to ask you to save or discard first. A closed window's list goes with it; a crashed window's stops
counting once its process is gone (within two minutes at the latest). `diagnostics`, `compile` and
`xae_build` check the files as saved on disk; `compile` and `xae_build` name the files whose unsaved edits
they did not see.

**When a file changes on disk under your pending edits** (another program, a `git checkout`, or an agent
the list does not reach — see [remote windows](#remote-windows)), the editor keeps your edits and tells
you: *"… changed on disk since your unsaved edits were made. Your edits are kept; nothing was
overwritten."* Choose **Keep My Edits** (they stay pending over the new text; a save writes them over the
blocks they touch and keeps the other changes on disk), **Compare** (a diff of the file on disk against
the file with your edits), or **Discard My Edits** (asked once more). Saving while the conflict is open
asks first (**Save My Edits** / **Compare**). An edit whose method, property or action is gone from the file
is never dropped silently: Compare shows its text, and it stays until you discard it. A file open with no
unsaved edits simply shows the new text.

**Deletes are permanent.** The agent's `delete` removes files and folders outright, not to the trash (the
PLC Objects explorer's *Delete* still uses the trash). Recovery is through version control, so keep the
project in Git (or another VCS) and commit before letting an agent restructure it. `delete` never removes a
`.plcproj`, a folder holding one, or the project root.

**Test runs by an agent are off by default.** `list_tests` returns the compiler's JSON listing of the sidecar
`*.test.st` cases (it analyses the project but builds and runs nothing; without a usable compiler it scans the
files and says why). `run_tests` ends with the compiler's JSON report for each project. `run_tests` compiles the project and builds and runs the generated C++ with g++ on your machine, so it is
refused unless you turn on `tcToolkit.mcp.allowTestRun` in your **user** settings (*Settings → AI Agents*);
a workspace's settings cannot turn it on, and `config.json` makes the server's environment unable to.

**Rename is not available** (see above): an agent that renames by editing text breaks references the
toolkit's rename would have followed.

**XAE builds by an agent are off by default.** Turn on `tcToolkit.mcp.allowXaeBuild` in your **user**
settings to allow them (*Settings → AI Agents*); a workspace's settings cannot turn it on, and neither can
an environment variable once TC Toolkit has written `config.json` — though an agent able to edit its own
client configuration can still get around it (see below). Even when it is on:

- the build runs only on Windows with TwinCAT XAE (elsewhere `xae_build` is not offered), builds the whole
  solution, and never activates;
- **Each build is confirmed by you, in this order** (while `tcToolkit.mcp.confirmXaeBuild` is on, the default):
  1. **A VS Code window.** The question is a modal dialog, **Build** / Cancel ("An AI agent asks to build … with
     the XAE Shell."), in a trusted VS Code window that has the solution's folder open (TC Toolkit starts by itself in
     any folder that contains a `.plcproj`; in other folders, once you open the TC Toolkit sidebar or a PLC file). If several windows qualify,
     the one you used last is asked. Cancel or closing the dialog refuses the build; no answer within 10
     minutes refuses it too. A window that does not respond within 15 seconds, or that is closed before
     answering, is given up on: the client's form is used instead where it has one, otherwise nothing is built.
  2. **The client's form.** With no such window, where the agent's client can ask you (MCP elicitation), it
     shows a one-field form, **Build now**, and the build starts only when you tick it and accept.
  3. **No question.** Where neither can ask, the build runs without a question: a tool description cannot make
     an agent wait for you.
  If you are never asked (the build runs unasked, or comes back *not confirmed* because your client shows no
  usable form), either open the project's folder in VS Code (and trust it), or turn off
  `tcToolkit.mcp.confirmXaeBuild` in your **user** settings to skip the question. Like the gate, a workspace's
  settings cannot turn it off, and an environment variable can only turn it back on;
- an agent's build and a *Build* or *Build and Activate through XAE* from VS Code never run on the same
  solution at once: the second is refused and told who is building (`An XAE build of … is already running,
  started by …`);
- the configuration and platform default to `tcToolkit.xaeBuild.configuration` and `.platform`, and
  `tcToolkit.xaeBuild.timeoutMinutes` ends a run that takes too long. It does not check or substitute
  the XAE Shell version first (if the project's shell is missing, the build fails and says what is
  installed), and since nobody can answer the headless stall offer, a stalled build waits for the timeout.

#### What `~/.tc-toolkit` holds, and protecting it

`~/.tc-toolkit/mcp/` holds:

- `launch.js` — the launcher every client entry runs;
- `config.json` — which TC Toolkit install to run, its version, the window that wrote it, the
  `tcToolkit.*` settings you set that the server uses (compiler, XAE build, the XAE gate from your user
  settings only), and the diagnostics switches;
- `unsaved-edits/` — one file per open VS Code window listing its unsaved files;
- `xae-locks/` — one file per solution while an XAE build runs.

Treat the folder like your agents' own configuration files: whatever install `config.json` names is the
program every connected agent runs, and the unsaved-edit list and the locks are what keep an agent off your
work. Keep it writable by you only, and do not sync or share it between machines. When the recorded install
has been replaced by an update, the launcher uses the newest copy of the same or a newer version from the
same editor and says so; another editor's copy only with a warning; never an older version.

The same goes for the clients' configuration files: **an agent that can edit its own MCP entry (for example a
project `.mcp.json`) can change how the server is started.** An entry that sets the `TC_TOOLKIT_MCP_DIR`
environment variable points the server at another folder than `~/.tc-toolkit/mcp`, where it sees neither
your settings, nor the unsaved-edit list, nor a running XAE build — and with no `config.json` there, the
environment decides the XAE permission. That variable is for testing only; review changes to these files as
you would any other change the agent makes.

### Settings the server uses

The server reads the settings of the last VS Code window that started or changed a setting, through
`config.json`; every `compile` and `xae_build` result lists each setting it used, its value and where it came
from. A setting you never set in VS Code can come from the server's environment instead — a variable named
after it, such as `TC_TOOLKIT_COMPILER_NODE_PATH` for `tcToolkit.compiler.nodePath`, set in the client's
entry — except the XAE permission, which only VS Code's user setting can give once `config.json` exists (if
that file is damaged, XAE builds stay off). `compile` needs Node.js 22 or newer, found as for *Build
Project*; the server itself needs Node.js 18 or newer (else VS Code's own runtime is used).

### Remote windows

In a remote window (WSL, SSH, a dev container) the extension runs on the remote machine, with its own home
folder:

- Connect refuses the desktop clients (Cursor, Windsurf, Claude Desktop) there — their configuration would
  land on the remote machine. Run the command from a local window for them.
- The **unsaved-edit protection does not reach a server on your own machine**: it cannot see the remote
  window's list. A server started inside the same remote (an agent run in its terminal, or Copilot) does.
  Save before letting a local agent write to a remote project.
- The **build confirmation dialog does not reach a server on your own machine** either (the window and the
  server must share a machine's home folder): the client's own form is used where it has one.

### Troubleshooting the connection

The launcher and the server write their messages to the client's MCP log (stderr), each starting
`[tc-toolkit]`:

| Message | What to do |
|---------|------------|
| `cannot read …/config.json …` | TC Toolkit has not run on this machine yet: start VS Code with TC Toolkit once (open a TwinCAT project folder), then restart the client's MCP server. |
| `… is not a TC Toolkit config of format …` | Same: starting VS Code with TC Toolkit rewrites it. |
| `the TC Toolkit install recorded in … is gone … no copy of the same or a newer version was found` | TC Toolkit was uninstalled or downgraded. Start VS Code with TC Toolkit once, then restart the server. |
| `… is gone …; using … from the same extensions folder.` | Only a note: an update replaced the recorded install. Starting VS Code once records the new one. |
| `WARNING: … USING ANOTHER EDITOR'S COPY: …` | The server runs from another editor's TC Toolkit. Start the editor you use with TC Toolkit once. |
| `this runtime is Node …; the TC Toolkit MCP server needs Node 18 or newer` | Run **Connect AI Agent…** again (it picks a usable runtime), or point the entry at a newer `node`. |
| A tool answers `No project root. Start the server with --root <dir> …` | The client's folder holds no TwinCAT project within reach. Start the client in the project folder, or add `--root <folder>` to the entry's arguments. |
| A write answers `… (unsaved changes, in the VS Code window of …)` | Save or discard your edits in that window, then let the agent try again. |
| `xae_build` answers `XAE builds are off …` | Expected: turn on `tcToolkit.mcp.allowXaeBuild` in your user settings if you want agents to build. |
| `xae_build` answers `… not confirmed …`, `… declined …` or `… dismissed the confirmation …` | The message says what your client answered. If you were asked, tick **Build now** and accept. If you were never asked, your client cannot show the form: turn off `tcToolkit.mcp.confirmXaeBuild` in your user settings (the agent may then build without asking each time). |
| Copilot does not list **TC Toolkit** | Your VS Code is older than 1.101 (it has no MCP server providers). |

After changing the entry, restart the client's MCP server. A compiler or XAE build setting changed in VS Code
reaches the server at its next `compile` or `xae_build`; a changed `tcToolkit.diagnostics.*` switch, when the
server next starts.

---

## Unit tests

Put tests in sidecar files named `*.test.st` next to the project (for example a `Tests/` folder). They are
never added to the `.plcproj`, so TwinCAT and XAE never compile them. A file holds optional `SETUP` and
`TEARDOWN` blocks and one or more `TEST 'name' … END_TEST` blocks using the assertions and test statements
listed below. TEST/SETUP/TEARDOWN may read and write the internal `VAR`/`VAR_TEMP` of the project's own
POUs, as TwinCAT allows; library internals stay hidden.

A test file for a counter FB, for example `Tests/FB_Counter.test.st`:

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

`TEST` takes a quoted name (single or double quotes; `$` escapes as in any ST string), `SETUP` runs
before each test and `TEARDOWN` after it, and an assertion message is optional and must be a
single-quoted string: `ASSERT_EQ(c.Count, 1, 'one step')`. Give every test a distinct name (the report
matches tests by name).

**Assertions.** Each takes an optional message as a last, single-quoted argument. A failure reports both values.

| Assertion | Passes when |
|---|---|
| `ASSERT_TRUE(cond)` | `cond` is TRUE |
| `ASSERT_FALSE(cond)` | `cond` is FALSE |
| `ASSERT_EQ(actual, expected)` | the two are equal |
| `ASSERT_NEQ(actual, other)` | the two differ |
| `ASSERT_GT(a, b)` / `ASSERT_GE(a, b)` | `a > b` / `a >= b` |
| `ASSERT_LT(a, b)` / `ASSERT_LE(a, b)` | `a < b` / `a <= b` |
| `ASSERT_NEAR(actual, expected, tolerance)` | the two differ by at most `tolerance` (use it for REAL and LREAL) |

**Test statements.** Use them inside a `TEST`:

| Statement | What it does |
|---|---|
| `ADVANCE_TIME(T#150MS);` | Moves the test's clock forward, so timers such as `TON` see the time pass on their next call. |
| `MOCK fb;` | Replaces the FB instance `fb` (a path such as `station.cylinder` works too) with a mock: calling it no longer runs its body, and the calls are counted. |
| `MOCK_FUNCTION F_Name RETURNS value;` | Makes calls of the function `F_Name` return `value` instead of running it. |
| `MOCK_VERIFY_CALLED(fb);` | Fails unless the mocked `fb` was called at least once. |
| `MOCK_VERIFY_CALL_COUNT(fb, n);` | Fails unless the mocked `fb` was called exactly `n` times. |

```st
TEST 'the timer fires after its preset'
    VAR t : TON; END_VAR
    t(IN := TRUE, PT := T#100MS);
    ASSERT_FALSE(t.Q);
    ADVANCE_TIME(T#150MS);
    t(IN := TRUE, PT := T#100MS);
    ASSERT_TRUE(t.Q, 'Q after the preset');
END_TEST

TEST 'a mocked function returns the given value'
    MOCK_FUNCTION F_Scale RETURNS 0.25;
    ASSERT_NEAR(F_Scale(5.0, 0.0, 10.0), 0.25, 0.0001);
END_TEST
```

![Test Explorer after a run: 18 of 18 passed, with one test file opened to its TEST cases](images/test-explorer.png)

The Test Explorer lists each file and its TEST cases. Running them exports the project's objects to a
temporary folder, compiles them with the compiler bundled in the extension (Node.js 22+ is required) and
builds the generated C++ with g++. Set `tcToolkit.tests.gppPath` if g++ is not on `PATH`, and
`tcToolkit.tests.timeoutMs` (default 30000) or `tcToolkit.tests.enabled` as needed. A failing assertion jumps
to its line in the test file; compiler messages appear in the **TC Toolkit Tests** output. **TC Toolkit: Run All
Unit Tests** runs every project's tests, and **Run Unit Test File** (editor title and context menus of a
`*.test.st` file) runs one file.

### Library stubs

Code that uses a vendor library block (`AXIS_REF`, `MC_Power`, `F_GetSystemTime` …) only compiles in a test run
when that library's declarations are present, and on a PC without TwinCAT they are not. **Stub packs** fill that
gap: a pack declares one library's types, function blocks, functions and interfaces, named as the library
names them, with empty bodies. A stub block does nothing and keeps its outputs' initial values; a
stub function returns its type's default value. So you can test your own logic around library calls, but not what
the library itself would do.

How a test run uses them:

- It looks at the libraries the `.plcproj` references and loads a pack for each one there is a pack for.
- The packs come from TC Toolkit's public stub releases,
  [tc-toolkit-stubs](https://github.com/AbuShaqra/tc-toolkit-stubs), one compiled `.stlib` per library. They are
  downloaded once into `~/.tc-toolkit/library-stubs`, each file is checked against the release's SHA-256, they
  are refreshed at most once a day, and they are used from the cache when you are offline.
- The **TC Toolkit Tests** output names the packs a run used, and the ones that describe another version of the
  library than the project pins.

For example, a function block that switches a drive on through `MC_Power` (from `Tc2_MC2`) can be tested on its
own. The test reads the stub instance's input to check what your code asked for:

```st
SETUP
    VAR ax : FB_AxisEnable; END_VAR   // FB_AxisEnable calls fbPower : MC_Power
END_SETUP

TEST 'a request enables the drive'
    ax(bRequest := TRUE);
    ASSERT_TRUE(ax.fbPower.Enable);
END_TEST
```

The stub's outputs, such as `Status`, keep their initial values (`FALSE`), so to the test the drive never
reports ready.

**Settings.** Set `tcToolkit.tests.libraryStubs` to `off` to use no packs, or `tcToolkit.tests.libraryStubsFolder`
to a folder of your own `.stlib` files to use those instead. The **PLC Libraries** view also shows a pack's
definitions for a library your machine has no local data for (see
[PLC Libraries explorer](#plc-libraries-explorer)), and completion and the diagnostics use them too; `off` turns
all of it off.

**Limits.** A block input or output whose type a pack lacks is left out of it, so a test that sets it fails to
compile with a clear error rather than running wrongly. *Compile Project* does not use the packs: it keeps the
exact declarations it builds from the libraries installed on your machine. The stub packs are not made by or
affiliated with Beckhoff, and are for tests on a PC only.

## Compare TwinCAT XML as ST

Right-click a TwinCAT object (or use its editor title buttons) to open **Compare with Git (ST)**,
**Compare with Index (ST)** or **Compare with Revision (ST)**. The diff shows only the ST: XML declarations,
`Id`, GUIDs, `LineIds`, timestamps and other metadata that changes without a code change are stripped, while
TwinCAT spellings such as `REFERENCE TO` and `REF=` are kept. The **TC Toolkit ST changes** Source Control view
lists the repository's changed objects and opens the same diff. A renamed object (`git mv`) is compared with its
old path, so only its header line differs. A new (untracked) object's original side, and a deleted object's working
side, holds one line saying so (`// (not in HEAD)`).

![Compare with Git (ST) on FB_Cylinder: the committed ST on the left, the working copy on the right, with an added variable and an early return highlighted](images/st-diff.png)

**Enable ST diffs in Git** makes plain `git diff` and `git log -p` show the same ST, by writing a `tcst`
filter block to the repository's own `.git/info/attributes` and `diff.tcst.*` to its local Git config;
**Disable** reverses it. Neither file is tracked, so enabling leaves nothing to commit. This is opt-in and per
clone (linked worktrees share it). Disable also removes the block an older TC Toolkit wrote into `.gitattributes`. GitHub's web view and other Git hosts still show the raw XML, and line
numbers in a textconv diff refer to the extracted text, not the XML file.

---

## Settings

The settings are under `tcToolkit.*`. Versions up to 0.10.1 named them `twincat.*`; a value you set
under an old name is moved to the new one automatically the first time the extension starts, and the
old entry is removed from your `settings.json`.

| Setting | Default | Description |
|---------|---------|-------------|
| `tcToolkit.diagnostics.memberAccess` | `true` | Flag access to members that don't exist on a resolved type. |
| `tcToolkit.diagnostics.callArguments` | `true` | Flag named call arguments that aren't parameters of the callee. |
| `tcToolkit.diagnostics.declarationTypes` | `false` | Flag declarations with an unknown type. Off by default — types from unreadable `.compiled-library-v3` archives are invisible to the indexer, so this can report false positives in projects that use them. |
| `tcToolkit.diagnostics.typeCompatibility` | `true` | Flag assignments whose value type is clearly incompatible with the target. |
| `tcToolkit.libraryDefinitions.shell` | `ask` | Which XAE Shell **Update Library Definitions** drives: `ask`, `x64` or `x86`. Signatures can differ between the two, so it asks by default. |
| `tcToolkit.startPage.recentProjectsShown` | `2` | How many recent TwinCAT solutions the start page lists (1 to 10). When more are remembered, a **Show all** tile expands the list. |
| `tcToolkit.xaeShell.path4024` | *(detected)* | Full path to `TcXaeShell.exe` of the XAE Shell for TwinCAT 3.1.4024 (the 32-bit shell). Empty = not found. |
| `tcToolkit.xaeShell.path4026` | *(detected)* | Full path to `TcXaeShell.exe` of the XAE Shell for TwinCAT 3.1.4026 (the 64-bit shell). Empty = not found. |
| `tcToolkit.compiler.path` | *(empty)* | Full path to the command-line file (`.cjs`) of an external IEC 61131-3 compiler for **Build Project** to run instead of the bundled one. Empty = the bundled compiler. Per machine. |
| `tcToolkit.compiler.nodePath` | *(empty)* | Full path to a Node.js 22+ executable that runs the compiler. Empty = found automatically (`node` on `PATH`, the usual Windows install locations, then VS Code's own runtime when it is Node.js 22+). Per machine. |
| `tcToolkit.compiler.generateCpp` | `false` | **Generate C++**: after a check with no errors, write the project as C++ into `CPP_Files/` next to its `.plcproj`. Turning it off also turns off the g++ build. Also in the editor's Actions menu. |
| `tcToolkit.compiler.buildWithGpp` | `false` | **Build with g++**: also compile that C++ with g++ (a compile check; errors in the Problems panel). Turning it on also turns on *Generate C++*. Also in the editor's Actions menu. |
| `tcToolkit.compiler.gppPath` | *(detected)* | Full path to `g++` (`g++.exe` on Windows). Empty = `g++` on `PATH`, then the usual Windows install folders; filled with the one found when the build is turned on, never overwritten. Per machine. |
| `tcToolkit.tests.enabled` | `true` | List and run sidecar `*.test.st` files in the Test Explorer. Off hides them without touching the files. |
| `tcToolkit.tests.timeoutMs` | `30000` | Timeout for one project's test run (compile, build and execute). |
| `tcToolkit.tests.gppPath` | *(empty)* | Full path to the `g++` that runs the tests. Empty = `tcToolkit.compiler.gppPath`, else `g++` on `PATH`. Per machine. |
| `tcToolkit.tests.libraryStubs` | `download` | `download` loads a stub pack for each library the project references (downloaded once into `~/.tc-toolkit/library-stubs`); `off` loads none. See [Library stubs](#library-stubs). |
| `tcToolkit.tests.libraryStubsFolder` | *(empty)* | A folder of your own `.stlib` files to use in test runs instead of the downloaded packs. Every `.stlib` in it is compiled into each test run. Per machine. |
| `tcToolkit.libraries.managedLibrariesPath` | *(detected)* | XAE's installed-libraries (Managed Libraries) folder, read by **Add Library Reference…**. Empty = every existing folder auto-detected on Windows (the ProgramData default and its 3.1 variant, `%TwinCAT3Dir%\Components\Plc\Managed Libraries`, the `Lib` repository folder, then a bounded search); elsewhere set it. Per machine. |
| `tcToolkit.libraries.repositoryFolders` | `[]` | Extra folders of installed `.library` / `.compiled-library` archives, read by **Add Library Reference…** in addition to the managed store. Per machine. |
| `tcToolkit.libraries.suggestUpdateDefinitions` | `true` | Offer **Update Library Definitions** in the message after a library is added or its version changed (Windows). *Don't show again* in that message sets it to `false`. Per user. |
| `tcToolkit.libraries.tcpkgPath` | *(detected)* | Path of Beckhoff's package manager (`tcpkg`), read by **Install Library…**. Empty = the confirmed `C:\Program Files\Beckhoff\TcPkg\TcPkg.exe`, then `TcPkg.exe` / `tcpkg.exe` on `PATH`. Per machine. |
| `tcToolkit.libraries.tcpkgInstallArgs` | `["-y"]` | Extra arguments for `tcpkg install`; `-y` suppresses `tcpkg`'s own confirmation because the command already asked you. Add the flags your `tcpkg` version needs. Per machine. |
| `tcToolkit.git.stDiff` | `manual` | `on`/`off` enable or remove the ST filter from plain `git diff` in every repository in the workspace; `manual` leaves it to the **Enable/Disable ST diffs in Git** commands. The filter writes the untracked `.git/info/attributes` and local `diff.tcst.*` Git config. |
| `tcToolkit.xaeBuild.showWindow` | `false` | **Show the XAE window**: show the XAE Shell window for the whole *Build through XAE* instead of building headless. The window is always shown during activation, so a licence or download dialog can be answered, and it stays visible after an XAE version switch. Also in the editor's Actions menu. |
| `tcToolkit.xaeBuild.configuration` | `Release` | The solution configuration *Build through XAE* builds. |
| `tcToolkit.xaeBuild.platform` | `TwinCAT RT (x64)` | The solution platform it builds (activating onto a user-mode runtime needs its `TwinCAT OS (...)` platform). |
| `tcToolkit.xaeBuild.timeoutMinutes` | `30` | Minutes before a build through XAE is stopped (5 to 240; during activation only reported). |
| `tcToolkit.xaeBuild.stallMinutes` | `10` | Headless watchdog: minutes without output before offering a re-run with the window shown (2 to 60). |
| `tcToolkit.online.connectionMode` | `router` | How *Go Online* reaches the PLC: `router` (the AMS router on this PC; when it refuses the connection, as the 4026 user-mode runtime's does, TwinCAT's own ADS DLL is used through it) or `direct` (a PC without TwinCAT). Direct is never a fallback. |
| `tcToolkit.online.adsPort` | `851` | ADS port of the PLC runtime (851 = first runtime, 852 = second). |
| `tcToolkit.online.routerAddress` | `127.0.0.1` | AMS router address in router mode. Anything but this PC is untested. Per machine. |
| `tcToolkit.online.direct.plcAddress` | *(empty)* | Direct mode: the PLC's IP address or host name. Per machine. |
| `tcToolkit.online.direct.localAmsNetId` | *(empty)* | Direct mode: this PC's AMS Net ID, as the PLC's static route names it. Per machine. |
| `tcToolkit.online.direct.localAdsPort` | `32750` | Direct mode: the local ADS port to use. Per machine. |
| `tcToolkit.online.allowWrites` | `false` | Allow *Write Value…* (user settings only). Even when on, writes are enabled once per online session and every write is confirmed and logged. |
| `tcToolkit.online.inlinePollInterval` | `500` | Inline values: refresh interval in ms (100 to 10000). |
| `tcToolkit.online.watchLocation` | `panel` | PLC Watch: `panel` (its own tab in the bottom panel, next to the Terminal) or `sidebar` (the TC Toolkit sidebar, under PLC Objects). |
| `tcToolkit.online.watchCycleTime` | `200` | PLC Watch: notification cycle time in ms (50 to 10000). |
| `tcToolkit.online.maxNotifications` | `100` | PLC Watch: the most ADS notifications at once (1 to 400). |
| `tcToolkit.adsDll.dotNetLibrary` | *(empty)* | Full path to `TwinCAT.Ads.dll`, Beckhoff's .NET ADS library (usually `C:\Program Files (x86)\Beckhoff\TwinCAT\3.1\Components\Base\v170\TwinCAT.Ads.dll`), loaded by the online monitoring fallback. Empty = search the TwinCAT install folders. Per machine. |
| `tcToolkit.adsDll.nativeDllFolder` | *(empty)* | Folder holding `TcAdsDll.dll`, Beckhoff's native ADS DLL (usually `C:\Program Files (x86)\Beckhoff\TwinCAT\Common64`), used by the online monitoring fallback and by Build and Activate through XAE (the RUN check, confirming a user-mode runtime's AmsNetId). Empty = search the usual folders. Per machine. |
| `tcToolkit.mcp.allowXaeBuild` | `false` | Allow AI agents connected to the TC Toolkit MCP server to build through XAE (its `xae_build` tool; Windows with TwinCAT XAE only, never activation). User settings only. |
| `tcToolkit.mcp.confirmXaeBuild` | `true` | Ask before each XAE build by an agent, where its client can ask (a *Build now* form). Turn off only if your client cannot show the form. User settings only. |
| `tcToolkit.mcp.allowTestRun` | `false` | Allow AI agents connected to the TC Toolkit MCP server to run a project's unit tests (`run_tests`): compiles and builds with the bundled compiler and g++ on this machine. `list_tests` stays read-only and available. User settings only. |

**XAE Shell paths.** On Windows the two `tcToolkit.xaeShell.*` settings are filled automatically with the
installation found on your machine: first from the shell's COM registration, then from the default
location under `Program Files` (3.1.4026) or `Program Files (x86)` (3.1.4024). Only an **empty** setting
is ever filled — a path you set yourself is never overwritten, so change it if your shell is elsewhere.
**TC Toolkit: Detect XAE Shell Installations** looks again and tells you, per version, whether it found the
shell, kept your value, or found nothing. The settings are per machine (they are not synced and cannot be
set per workspace). Today they are used by **Update Library Definitions**, which drives the shell at a
configured path when that file exists; on other platforms nothing is detected and they stay empty.

**ADS DLL paths.** TC Toolkit finds Beckhoff's ADS DLLs by itself: `TwinCAT.Ads.dll` under the TwinCAT
install folder the registry names (then `Program Files (x86)\Beckhoff\TwinCAT` and `C:\TwinCAT`), newest
`3.1\Components\Base\v*` first, and `TcAdsDll.dll` in that folder's `Common64` (`Common32` in a 32-bit
PowerShell) — for the XAE build in `Program Files (x86)\Beckhoff\TwinCAT\Common64`, `Program Files\Beckhoff\TwinCAT\Common64`,
then `Program Files (x86)\Beckhoff\TwinCAT\Common32`. Where that fails, set the two `tcToolkit.adsDll.*`
settings. A path set there is **used as given**: if the file is not there, the message says so and names
the path — TC Toolkit does not fall back to its own search, so a mistyped path is never hidden by a DLL
found elsewhere. When a DLL is not found, the message names the setting and offers **Open Setting**.

---

## How library symbols are resolved

Referenced libraries are **indexed, not guessed** — no symbol is invented, and anything unresolved is
never flagged. Four sources on disk feed the index, and each contributes something the others cannot:

- the **library archives** (`.compiled-library`, `.compiled-library-ge33`, `.library`), which give the
  complete set of symbol *names*;
- the project's **`.tmc`** type-system export, which gives the *structure* of the types the project
  actually uses — fields, enum values, function-block inputs and outputs, and each FB's or interface's
  **methods** with their parameters and return type, inherited ones included;
- the **`.plcproj`**, which gives the library list and the namespaces;
- TwinCAT's **browse cache**, the contents list it keeps for every library *installed on this PC*, from any
  vendor. It names the library's function blocks, functions, interfaces and data types, and the methods and
  properties of its blocks and interfaces, including ones the project has not used. An installed library
  therefore completes, after its namespace and without it, and passes the syntax check with no export, no build
  and no stub pack. Names only: the list holds no inputs, outputs, parameters or types, so those complete only
  once another source knows them, and a method it alone names is shown without a fabricated `()`. Where a library has a list,
  only the names it declares are offered after the namespace; its enum values and constants are known to the
  syntax check from the archive installed beside the list (not from a `.compiled-library-v3`, which cannot be read:
  write such a value with its type, `E_Mode.eAuto`). The list of
  the version the project references is used when that one is installed, else the newest.

A fifth, optional source is the `library-signatures.xml` produced by **Update Library Definitions**
(above): function signatures, FB inputs/outputs and global constants for *every* referenced library,
including ones the project has not used yet. Where it overlaps the `.tmc`, the `.tmc` wins — only it
carries struct fields, enum values and methods.

What none of these know comes last from the library's [stub pack](#library-stubs): whole libraries on a machine
without them, and otherwise only the gaps. A stub makes names known and completes them; it never causes an error,
because it may describe another version than yours.

One consequence is worth knowing: `.compiled-library-v3` archives use an opaque format that cannot be
read, so libraries shipping only in that form (the `VisuElems` family, for instance) contribute no
symbols. That causes no false error — unknown simply stays unflagged.

## Known limitations

- The type checker is **conservative, not a compiler**. It only flags what it can prove wrong: member
  access, call arguments and clear assignment mismatches. Anything it cannot fully resolve — including
  anything reached through a library type — is left alone rather than guessed at.
- **Library ACTIONs are not completable** (methods, properties, fields and I/O are). The `.tmc` does
  not export them, so e.g. `AXIS_REF.ReadStatus` is unknown to completion. It is never flagged either.
- A library type is only known once the project **uses** it: the `.tmc` exports what the project
  resolves, so an unused library's types come from its [stub pack](#library-stubs), or from **Update Library Definitions**.
- **Member completion stops after one hop**: `axis.Status.▮` offers nothing, because a member's type
  is only indexed when the document itself names it.
- The inline **references peek** only shows occurrences in the active component's visible panes — a
  constraint of the split-pane editor. Cross-file and cross-component usages appear in the **PLC
  References** panel instead.
- **Build and activate through XAE** does not do remote targets, building a single PLC project of a
  multi-project solution, or writing routes (see [its section](#build-and-activate-through-xae)).
- Through the **MCP server** an agent cannot rename, activate, go online, generate C++ or edit anything but
  Structured Text objects, and its deletes are permanent (see [what an agent cannot do](#what-an-agent-cannot-do)).
- The MCP server's **unsaved-edit protection does not reach a remote window** (WSL, SSH or a dev container;
  see [Remote windows](#remote-windows)):
  the extension then runs on the remote machine, with its own home folder and process ids, so a server on
  your own machine cannot see its list. Save before letting an agent write there.
- **Online monitoring** cannot force, and its code check cannot see a change inside a POU that was
  built but not downloaded (see [the code check](#online-monitoring-live-values-write-plc-watch)).
