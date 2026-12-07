# Threat model: TC Toolkit

## What this project does

TC Toolkit is a VS Code extension for Beckhoff TwinCAT 3 PLC projects, written in plain CommonJS JavaScript with no
build step. It opens TwinCAT's XML source files (`.TcPOU`, `.TcGVL`, `.TcDUT`, `.TcIO`) in a two-pane Monaco
editor that hides the XML, runs an offline Structured Text language server, builds projects (a bundled ST-to-C++
compiler, g++, or TwinCAT XAE on Windows), monitors and writes live PLC values over ADS, runs ST unit tests, shows
Git diffs as Structured Text, and serves an MCP server so AI agents can read, edit and check a project.

The user runs it on their own machine against PLC projects they open. Those projects are often cloned from a
repository or received from someone else, so **every file in an opened project is untrusted input**.

## Where untrusted input enters

- **Project files**: the TwinCAT XML objects (`src/xmlParser.js` is a regex-based parser and editor, not a DOM
  parser), `.plcproj`/`.sln`/`.tsproj` (`src/lsp/projectMap.js`, `src/solutionMap.js`, `src/plcProjText.js`), the
  `.tmc` type system export, and library archives: `.compiled-library` and `.library` are ZIP files read by our own
  dependency-free ZIP reader (`src/lsp/libsymbols.js`). Paths named inside a project (`<Compile Include="..\..\x">`)
  are untrusted.
- **ST source** inside those files goes to the language server (`src/lsp/`: lexer, parser, type checker) and to the
  bundled compiler (`resources/compiler/`, run as a child process by `src/compileCheck.js` and `src/gpp.js`).
- **Unit test sidecars** (`*.test.st`) are scanned (`src/core/`) and compiled and run with g++.
- **Webview messages**: the editor webview (`media/editor.js`) shows file content and posts messages to the
  extension host (`src/customEditorProvider.js`). Content from a file must never be able to run script in the
  webview or make the host act outside its message contract.
- **The MCP server** (`src/mcp/server.js`, stdio JSON-RPC) takes tool calls from an AI agent, which may itself be
  driven by prompt injection from project content. Every path is confined to one project root
  (`src/mcp/scope.js`, `src/core/project.js` `confineToRoot`), including files a `.plcproj` names. Writes are atomic
  and symlink-safe (`src/mcp/writeTools.js`); `run_tests` and `xae_build` are gated by user-scope settings and a
  confirmation.
- **Workspace settings** (`.vscode/settings.json` in an opened folder) are untrusted: security-relevant switches
  (`tcToolkit.online.allowWrites`, `tcToolkit.mcp.allowTestRun`, `tcToolkit.mcp.allowXaeBuild`) are application-scoped and read
  only from user settings, and paths to executables must not be taken from a workspace to run.
- **Git**: the ST diff feature installs a `textconv` filter into a repository's config and reads `git show` output
  (`src/git/`). Repository content, ref names and file names are untrusted.
- **ADS / the PLC**: values read from a PLC (strings, symbol names, types) are untrusted when shown. A write to a
  PLC goes only through `src/online/writeGuard.js`, which must refuse it unless every guard listed there passes.

## Components that matter most

1. Anything that lets an opened project, a library archive or a test sidecar **run code or write files** outside
   what the user asked for: command injection into a spawned process (compiler, g++, git, PowerShell/XAE), path
   traversal out of a project or out of the MCP root, symlink tricks, a textconv command built from repository data.
2. **PLC writes** that bypass `writeGuard.js` (no confirmation, a wrong target, a stale type). This drives physical
   machinery.
3. The **webview**: script injection from file content, or a message that makes the host read or write an
   arbitrary file.
4. The MCP server's confinement and gates.
5. Parsers (XML, ZIP, ST, `.tmc`): crashes and hangs are in scope but lower (see severity).

## Out of scope

- `media/monaco-editor/` (vendored Monaco) and `resources/compiler/` binaries' third-party parts are upstream code;
  report there unless our use of them is the bug.
- `test/`, `sample/`, `scripts/` (developer tooling, not shipped except `scripts/generate-library-signatures.ps1`),
  `site/` (static marketing site), `scratch/`.
- Attacks that need the user's own machine, user settings or VS Code itself to be compromised already.
- The PLC runtime and ADS protocol themselves (Beckhoff's), and TwinCAT XAE.

## How to exercise it

- `npm test` runs every harness in `test/` (standalone Node, no VS Code, offline). `node test/run.js <substring>`
  runs a subset; `node test/<file>.js` runs one.
- `sample/` is a synthetic, correct TwinCAT project to copy and mutate into a malicious one.
- `node src/mcp/server.js --root sample/TcToolkitSample` starts the MCP server on stdio.
- The language server (`src/lsp/server.js`) is a child over Node IPC; `test/test_server_ipc.js` shows how to drive it.

## How we rate severity

- **Critical**: code execution, or a PLC write that skips a `writeGuard.js` guard, triggered just by opening a
  project, folder or file, or by a single normal action on it (open, build, run tests, compare with Git).
- **High**: arbitrary file write or read outside the project or MCP root; code execution that needs a second
  unusual user action; script execution in the webview that reaches the host's message API.
- **Medium**: a crash or a hang of the extension host or the language server from crafted project content;
  information disclosure confined to the user's own machine.
- **Low**: a crash of a short-lived child process, misleading UI text, hardening gaps with no demonstrated impact.
- Resource exhaustion that needs an unrealistically large file (hundreds of MB) is low at most.
