/**
 * @file compile.js
 * @description The compile check of one PLC project, VS Code-free (roadmap R16, phase 1): the setup
 * check, the check units of the project's objects, the library declarations, the project's and each
 * object's compiler defines, the bundled compiler's run through src/compileCheck.js, and the notes a
 * run's summary carries. ONE implementation, used by Build Project (src/commands/compileCommands.js)
 * and later by the MCP server.
 *
 * Nothing here reads a setting or shows anything: the compiler and Node paths come in as `settings`,
 * the text of each file through `readText` (the extension folds unsaved edits and Manual Sync's pending
 * edits into it; the server reads the disk), the `.plcproj` through `readPlcproj`. Each problem the
 * compiler reports comes back placed on its file, component, pane and pane line (compileCheck's
 * `CompileDiagnostic`).
 *
 * C++ generation and the g++ build (roadmap R13) stay in the command file: they run after a check
 * with no errors, from the `compilerRun` this module returns, and are not part of the MCP surface.
 */

'use strict';

const path = require('path');
const { parseTwinCatXml } = require('../xmlParser');
const { checkSetup, buildCheckInputs, runCheck, summarize } = require('../compileCheck');
const { prepareLibraryCheck } = require('../libraryDecls');
const { projectDefineArgs, fileDefineArgs } = require('../compilerDefines');

/**
 * @typedef {Object} CompileProject The project a check runs on (a project map entry).
 * @property {string} dir The project's directory.
 * @property {string} plcprojPath Its `.plcproj`.
 * @property {Map<string, string>} objectFiles Normalized path → the object file's real path (src/lsp/projectMap.js).
 */

/**
 * @typedef {Object} CompileSettings What the extension reads from `tcToolkit.compiler.*`.
 * @property {string} compilerPath '' = the bundled compiler.
 * @property {string} nodePath '' = discovery.
 */

/**
 * @typedef {Object} CompileDefines The defines a run passes to the compiler.
 * @property {import('../compilerDefines').CompilerDefine[]} defines The project's defines.
 * @property {import('../compilerDefines').ObjectDefines[]} objects The per-object defines.
 * @property {string[]} args The compiler arguments (project and per object).
 * @property {string[]} notes What could not be used, and why.
 */

/**
 * @typedef {Object} CheckOutcome
 * @property {any} result runCheck's result; null when the project has nothing to check.
 * @property {ReturnType<typeof buildCheckInputs>} built
 * @property {string[]} unreadable Object files that could not be read.
 * @property {import('../libraryDecls').LibraryCheck|null} library
 * @property {CompileDefines|null} defines
 * @property {any} [compilerRun] The compiler run's options (without the library filter), for the
 *   C++ generation that may follow; absent when nothing was checked.
 */

/**
 * Checks everything a run needs before it starts (the compiler file, a Node new enough to run it).
 * @param {CompileSettings} settings
 * @param {{extensionRoot: string, spawn?: Function, nodeDiscovery?: import('../compileCheck').NodeDiscovery}} o
 * @returns {ReturnType<typeof checkSetup>}
 */
function checkCompileSetup(settings, { extensionRoot, spawn, nodeDiscovery }) {
    return checkSetup(settings, { ...(nodeDiscovery || {}), spawn: /** @type {any} */ (spawn), extensionRoot });
}

/**
 * Runs the compile check on one project.
 * @param {Object} o
 * @param {CompileProject} o.project
 * @param {Awaited<ReturnType<typeof checkSetup>>} o.setup A successful setup check.
 * @param {string} o.extensionRoot Where the dialect file is (`resources/dialects/twincat3.json`).
 * @param {string[]} [o.roots] The workspace roots the library files are looked for under.
 * @param {(filePath: string) => Promise<string>} o.readText An object file's current text; a throw
 *   counts the file as unreadable.
 * @param {(plcprojPath: string) => string} o.readPlcproj The `.plcproj` text (for its defines).
 * @param {Function} [o.spawn] Child-process factory, for tests.
 * @param {(cancel: () => void) => void} [o.onCancel] Registers the run's cancel.
 * @param {() => boolean} [o.isCancelled] Polled between files while they are read.
 * @param {(defines: CompileDefines) => void} [o.onDefines] Told the defines before the compiler runs.
 * @returns {Promise<CheckOutcome|null>} null when cancelled while the files were read.
 */
async function runProjectCheck(o) {
    const { project, setup } = o;
    /** @type {Array<{filePath: string, text: string}>} */
    const files = [];
    /** @type {string[]} */
    const unreadable = [];
    for (const filePath of project.objectFiles.values()) {
        if (o.isCancelled && o.isCancelled()) return null;
        try { files.push({ filePath, text: await o.readText(filePath) }); } catch (e) { unreadable.push(filePath); }
    }
    const built = buildCheckInputs(files, parseTwinCatXml);
    if (built.inputs.length === 0) {
        return { result: null, built, unreadable, library: null, defines: null };
    }
    // Library declarations, from this machine's own library files (libraryDecls.js); they exist only
    // inside runCheck's temporary directory.
    const library = prepareLibraryCheck({
        projectDir: project.dir,
        roots: o.roots || [],
        inputs: built.inputs,
        compilerPath: setup.compilerPath
    });
    // The project's compiler defines choose the branches of {IF defined(X)} pragmas; an object's own
    // defines apply to the unit built from that object only.
    const projectDefines = projectDefineArgs(project.plcprojPath, o.readPlcproj);
    const perObject = fileDefineArgs(projectDefines.objects, library.inputs, project.plcprojPath);
    /** @type {CompileDefines} */
    const defines = {
        defines: projectDefines.defines, objects: projectDefines.objects,
        args: [...projectDefines.args, ...perObject.args], notes: [...projectDefines.notes, ...perObject.notes]
    };
    if (o.onDefines) o.onDefines(defines);
    const compilerRun = {
        nodeCommand: setup.nodeCommand,
        defineArgs: defines.args,
        nodeEnv: setup.nodeEnv,
        compilerPath: setup.compilerPath,
        dialectFile: path.join(o.extensionRoot, 'resources', 'dialects', 'twincat3.json'),
        inputs: library.inputs,
        extraFiles: library.extraFiles,
        spawn: /** @type {any} */ (o.spawn),
        onCancel: o.onCancel
    };
    const result = await runCheck({ ...compilerRun, libraryFilter: library.filter });
    return { result, built, unreadable, library, defines, compilerRun };
}

/**
 * Whether a run should suggest updating the library definitions: the project references libraries,
 * but no library signatures were found to check its calls into them.
 * @param {import('../libraryDecls').LibraryCheck|null} library
 * @returns {boolean}
 */
function needsLibraryDumpHint(library) {
    return !!(library && !library.hasSignatures && library.referencesLibraries);
}

/** The note that suggests updating the library definitions. */
const LIBRARY_DUMP_HINT = 'Run "TC Toolkit: Update Library Definitions" to check calls into libraries too.';

/**
 * What a finished check could not show as problems, as sentences for its summary: messages tied to
 * no object, files not compiled, filtered library errors, the compiler defines' notes.
 * @param {CheckOutcome} outcome A finished check (`result.status === 'done'`).
 * @param {{definesWhere: string, dumpHint?: boolean, dumpHintText?: string}} o `definesWhere`: where the defines' notes can
 *   be read (`the "…" output`); `dumpHint`: add the library-definitions hint (`dumpHintText`, default
 *   {@link LIBRARY_DUMP_HINT}: a caller that cannot run the command words it its own way).
 * @returns {string[]}
 */
function checkNotes(outcome, { definesWhere, dumpHint, dumpHintText }) {
    const { result, built, unreadable, defines } = outcome;
    /** @type {string[]} */
    const notes = [];
    // Diagnostics that name no object cannot be placed; they are shown, never dropped.
    if (result.general.length > 0) {
        notes.push(`${result.general.length} message(s) not tied to an object: ` +
            result.general.slice(0, 3).map((/** @type {{message: string}} */ g) => g.message).join('; ') + (result.general.length > 3 ? '; …' : '') + '.');
    }
    const left = unreadable.length + built.unparsed.length;
    if (left > 0) notes.push(`${left} file(s) could not be read as TwinCAT objects and were not compiled.`);
    if (built.skipped.length > 0) notes.push(`${built.skipped.length} SFC transition(s) were not compiled.`);
    if (result.filteredLibraryDiagnostics > 0) {
        notes.push(`${result.filteredLibraryDiagnostics} error(s) on library symbols with no declaration available were not shown.`);
    }
    if (result.libraryMessages.length > 0) {
        notes.push(`${result.libraryMessages.length} message(s) about the generated library declarations (not your code) were not shown: ` +
            result.libraryMessages.slice(0, 2).map((/** @type {{message: string}} */ m) => m.message).join('; ') + (result.libraryMessages.length > 2 ? '; …' : '') + '.');
    }
    if (defines && defines.notes.length > 0) {
        notes.push(`${defines.notes.length} note(s) on the project's compiler defines: see ${definesWhere}.`);
    }
    if (dumpHint) notes.push(dumpHintText || LIBRARY_DUMP_HINT);
    return notes;
}

/**
 * @typedef {Object} CompileProjectResult The whole check of one project, for a caller with no UI.
 * @property {boolean} ok True when the check ran to its end (its problems may include errors).
 * @property {'setup'|'empty'|'cancelled'|'failed'|'timeout'|string} [reason] Why not, when not ok.
 * @property {string} [message]
 * @property {number} [errors]
 * @property {number} [warnings]
 * @property {import('../compileCheck').CompileDiagnostic[]} [problems] Each on its file, component,
 *   pane and pane line.
 * @property {string[]} [notes]
 * @property {string} [summary] One paragraph: the counts, then the notes.
 * @property {CompileDefines|null} [defines]
 * @property {number} [durationMs]
 */

/**
 * Setup check, check and summary in one call (no C++): what a caller without VS Code runs.
 * @param {Object} o
 * @param {CompileProject} o.project
 * @param {string} o.projectName For the summary.
 * @param {CompileSettings} o.settings
 * @param {string} o.extensionRoot
 * @param {string[]} [o.roots]
 * @param {(filePath: string) => Promise<string>} o.readText
 * @param {(plcprojPath: string) => string} o.readPlcproj
 * @param {Function} [o.spawn]
 * @param {import('../compileCheck').NodeDiscovery} [o.nodeDiscovery]
 * @param {(cancel: () => void) => void} [o.onCancel]
 * @param {() => boolean} [o.isCancelled]
 * @param {string} [o.definesWhere] Where the defines' notes go (default: the result's `defines`).
 * @param {string} [o.dumpHintText] The library-definitions hint in this caller's words (default
 *   {@link LIBRARY_DUMP_HINT}, which names the VS Code command).
 * @returns {Promise<CompileProjectResult>}
 */
async function compileProject(o) {
    const setup = await checkCompileSetup(o.settings, { extensionRoot: o.extensionRoot, spawn: o.spawn, nodeDiscovery: o.nodeDiscovery });
    if (!setup.ok) return { ok: false, reason: 'setup', message: setup.problems.map(p => p.message).join(' ') };
    const outcome = await runProjectCheck({
        project: o.project, setup, extensionRoot: o.extensionRoot, roots: o.roots, readText: o.readText, readPlcproj: o.readPlcproj,
        spawn: o.spawn, onCancel: o.onCancel, isCancelled: o.isCancelled
    });
    if (!outcome || (outcome.result && outcome.result.status === 'cancelled')) return { ok: false, reason: 'cancelled' };
    if (!outcome.result) return { ok: false, reason: 'empty', message: `${o.projectName} has no TwinCAT objects to compile.` };
    const { result } = outcome;
    if (result.status !== 'done') return { ok: false, reason: result.status, message: result.message };
    const notes = checkNotes(outcome, { definesWhere: o.definesWhere || 'the result\'s defines', dumpHint: needsLibraryDumpHint(outcome.library), dumpHintText: o.dumpHintText });
    return {
        ok: true, errors: result.errors, warnings: result.warnings, problems: result.diagnostics.slice(), notes,
        summary: [summarize(result, o.projectName), ...notes].join(' '), defines: outcome.defines, durationMs: result.durationMs
    };
}

module.exports = { checkCompileSetup, runProjectCheck, checkNotes, needsLibraryDumpHint, compileProject, LIBRARY_DUMP_HINT };
