/**
 * @file buildTools.js
 * @description The compile and build tools of the TC Toolkit MCP server (roadmap R16, phase 4):
 *   - `compile`: the bundled compiler's language check of one or every PLC project
 *     (`core/compile.compileProject`). No C++ is generated and nothing is built; the check runs in a
 *     temporary folder that is deleted afterwards.
 *   - `xae_build`: a headless build of a project's solution through the XAE Shell
 *     (`core/xaeBuild.runDriver` + `assessRun`, and `runCompileFallback` when XAE brings back no error
 *     details). Windows only; gated by `tcToolkit.mcp.allowXaeBuild` (default off) and, when the client
 *     supports MCP elicitation and `tcToolkit.mcp.confirmXaeBuild` is on (the default), by the user's
 *     yes to each run: a one-field form (a required boolean `build`, "Build now"); only an accept with
 *     `build: true` builds. Build only: never activation.
 *     One run per server at a time, and never while VS Code (or another server) runs XAE on the same
 *     solution: the per-solution lock of core/xaeLock.js, which the extension's XAE commands also take.
 *
 * Both read the files on disk under the root (a file with unsaved edits in a VS Code window is checked
 * as saved, and the result says so), report progress (`notifications/progress`, when the client sent a
 * progress token), and stop their child process when the request is cancelled or the connection
 * closes: the compiler is killed at once and its temporary folder removed; the XAE driver gets its
 * cancel file, a grace period, then the force stop of core/xaeBuild (never during activation, which
 * this tool never starts). Every result names what was checked or built, the problems on file,
 * component, pane and pane line, the files the run generated, and the settings it ran with and where
 * each came from (`settings.js`).
 *
 * Nothing here re-implements the core: placement, verdicts, notes and fallback texts are core's and
 * src/xaeBuild.js's.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const { compileProject, checkCompileSetup } = require('../core/compile');
const { runDriver, assessRun, runCompileFallback } = require('../core/xaeBuild');
const { FALLBACK_INTRO, compileFallbackText } = require('../xaeBuild');
const { CoreError } = require('../core/errors');
const { realpathFollowingLinks } = require('../core/project');
const { readTextFile } = require('../core/fsio');
const { readLiveStates, findUnsaved, stateDir } = require('../core/unsavedEdits');
const { normalizeProjectPath } = require('../lsp/projectMap');
const { displayPath, selectProjects, outsideNotice, isInsideRoot } = require('./scope');
const { readServerSettings, ALLOW_XAE_BUILD, CONFIRM_XAE_BUILD } = require('./settings');
const { mcpDir, readMcpConfig } = require('../core/mcpConfig');
const { readLivePresence, chooseWindow, presenceDir: defaultPresenceDir } = require('../core/windowPresence');
const { askWindow, confirmDir: defaultConfirmDir } = require('../core/xaeConfirm');
const { acquireXaeLock, lockHolder, describeHolder } = require('../core/xaeLock');

/** Pane ids → the words results show (as tools.js). */
const PANE_OUT = { decl: 'declaration', impl: 'implementation' };

/** The extension's root (this file is `src/mcp/buildTools.js`). */
const EXTENSION_ROOT = path.join(__dirname, '..', '..');

/** The settings each tool names in its result. */
const COMPILE_KEYS = ['tcToolkit.compiler.path', 'tcToolkit.compiler.nodePath'];
const XAE_KEYS = [ALLOW_XAE_BUILD, CONFIRM_XAE_BUILD, 'tcToolkit.xaeBuild.configuration', 'tcToolkit.xaeBuild.platform', 'tcToolkit.xaeBuild.showWindow',
    'tcToolkit.xaeBuild.timeoutMinutes', 'tcToolkit.xaeBuild.stallMinutes', 'tcToolkit.adsDll.nativeDllFolder'];

/** What an elicitation that a cancel ended resolves to. */
const CANCELLED = Symbol('cancelled');

/** The two ways past a refused confirmation, for the agent to tell the user. */
const CONFIRM_WAYS = 'To build, the user either confirms it in the dialog TC Toolkit shows in their VS Code window or when the client asks (tick "Build now", then accept), or turns off '
    + `${CONFIRM_XAE_BUILD} in VS Code's user settings so builds are not asked about; do not change that setting yourself.`;

/** Appended to a build the client confirmed after the VS Code window stayed silent. */
const WINDOW_GONE_NOTE = 'The VS Code window closed before answering, so the client was asked instead.';
const WINDOW_SILENT_NOTE = 'The VS Code window did not respond, so the client was asked instead.';

/**
 * The confirmation form of one XAE build (MCP 2025-06-18 elicitation: a flat object of primitive
 * properties): one required boolean the client renders as a checkbox.
 * @param {string} what The solution and its configuration, as results name it.
 * @returns {{type: 'object', properties: {build: {type: 'boolean', title: string, description: string, default: boolean}}, required: string[]}}
 */
function confirmSchema(what) {
    return {
        type: 'object',
        properties: {
            build: { type: 'boolean', title: 'Build now', description: `Build ${what} in the XAE Shell, headless. It may take several minutes; it never activates.`, default: false }
        },
        required: ['build']
    };
}

/**
 * Why an elicitation answer is not a yes, in words that say what the client answered.
 * @param {unknown} answer The `elicitation/create` result.
 * @param {string} what
 * @returns {{code: string, message: string}|null} null for an accept with `build: true`.
 */
function confirmRefusal(answer, what) {
    const a = /** @type {any} */ (answer);
    const action = a && typeof a === 'object' ? a.action : undefined;
    if (action === 'accept') {
        const content = a.content && typeof a.content === 'object' ? a.content : null;
        if (content && content.build === true) return null;
        const shown = !content ? 'no form content' : (Object.prototype.hasOwnProperty.call(content, 'build') ? `build = ${JSON.stringify(content.build)}` : 'no build field');
        return { code: 'not-confirmed', message: `The client answered "accept" without "Build now" ticked (${shown}), so the XAE build of ${what} was not started.` };
    }
    if (action === 'decline') return { code: 'declined', message: `The user declined the XAE build of ${what} (the client answered "decline"). Nothing was started.` };
    if (action === 'cancel') return { code: 'not-confirmed', message: `The user dismissed the confirmation of the XAE build of ${what} (the client answered "cancel"). Nothing was started.` };
    const got = a && typeof a === 'object' && action !== undefined ? `"${String(action)}"` : JSON.stringify(answer === undefined ? null : answer);
    return { code: 'not-confirmed', message: `The client gave no usable answer to the confirmation of the XAE build of ${what} (action ${got}). Nothing was started.` };
}

/** Folders the generated-files scan never enters (vendor archives, VCS and tooling folders). */
const SCAN_SKIP_DIRS = new Set(['.git', 'node_modules', '.vscode', '_libraries']);
/** At most this many files are compared before and after an XAE build. */
const SCAN_MAX_FILES = 20000;
/** At most this many generated files are listed by name. */
const LIST_MAX = 40;
/** At most this many lines of the XAE run log are returned. */
const LOG_TAIL = 60;
/** What a path outside the project root is shown as (the read tools never print one either). */
const OUTSIDE = '<outside the project root>';
/** The library-definitions hint, in words an agent can act on (core's names the VS Code command). */
const DUMP_HINT = 'Calls into libraries were not checked: no library signatures are available here. '
    + 'The user can add them with "Update Library Definitions" in the TC Toolkit editor.';
/** How results refer to the XAE run's log, and where its placed problems are. */
const LOG_REF = 'the run log at the end of this result';
const PLACED_IN = 'the list below';

/**
 * @typedef {import('./tools').ToolEnv & {
 *   unsavedDir?: () => string,
 *   configDir?: () => string,
 *   presenceDir?: () => string,
 *   confirmDir?: () => string,
 *   confirmTiming?: {now?: () => number, sleep?: (ms: number) => Promise<void>, receivedTimeoutMs?: number, answerTimeoutMs?: number, pollMs?: number, isAlive?: (pid: number) => boolean, aliveCheckMs?: number},
 *   platform?: string,
 *   settingsEnv?: Object<string, string|undefined>,
 *   spawn?: Function,
 *   driverSpawn?: Function,
 *   driverExecFile?: Function,
 *   nodeDiscovery?: import('../compileCheck').NodeDiscovery,
 *   extensionRoot?: string,
 *   scriptPath?: string,
 *   tmpDir?: string,
 *   minuteMs?: number,
 *   graceMs?: number,
 *   stallCheckMs?: number,
 *   scanMaxFiles?: number,
 *   track?: (run: Promise<any>) => void
 * }} BuildEnv The read tools' env plus, for tests, the platform, the environment the settings are read
 *   from, the shared folder holding `config.json` and the XAE build locks (`core/mcpConfig.mcpDir`), the child-process factories (`spawn` for the compiler, `driverSpawn` / `driverExecFile` for
 *   the XAE driver and its taskkill) and the driver's timings; `track` is told every run in progress
 *   (the server waits for them before it exits).
 */

/**
 * A discovered project as core/compile takes it (its object files as a normalized-path map).
 * @param {import('./scope').ProjectInfo} p
 * @returns {import('../core/compile').CompileProject}
 */
const compileProjectOf = (p) => ({
    dir: p.dir, plcprojPath: p.plcprojPath, objectFiles: new Map(p.objectFiles.map(f => [normalizeProjectPath(f), f]))
});

/**
 * The note on files that have unsaved edits in a live VS Code window: the run reads the disk, so
 * those edits are not in it. Empty when there are none.
 * @param {string} root
 * @param {string} dir The unsaved-edit state folder.
 * @param {string[]} files
 * @returns {string}
 */
function unsavedNote(root, dir, files) {
    const hits = findUnsaved(readLiveStates(dir).entries, files.map(f => ({ path: f })));
    if (hits.length === 0) return '';
    const names = [...new Set(hits.map(h => showPath(root, h.file)))];
    return `Note: ${names.length} file(s) have edits in a VS Code window that are not saved (${names.slice(0, 5).join(', ')}${names.length > 5 ? ', …' : ''}); `
        + 'this run used the files as saved on disk. Ask the user to save them if the run should include those edits.';
}

/**
 * A path as results show it: relative to the root, or {@link OUTSIDE} when it is not inside it. Both
 * are compared and related in their canonical form: XAE's problems carry the long, canonical spelling
 * (`C:\Users\runneradmin\…`) while the root may be spelled with an 8.3 name (`RUNNER~1`) or another
 * drive-letter case.
 * @param {string} root
 * @param {string} abs
 * @param {import('../core/project').PathIo} [io] For tests: another platform's path semantics.
 * @returns {string}
 */
function showPath(root, abs, io = {}) {
    if (!isInsideRoot(root, abs, io)) return OUTSIDE;
    const px = io.path || path;
    const realpath = io.realpath || realpathFollowingLinks;
    const rel = px.relative(realpath(px.resolve(root)), realpath(px.resolve(abs)));
    return rel === '' ? '.' : rel.split(px.sep).join('/');
}

/**
 * Text from XAE (log lines, unplaced messages) with every path in it that lies outside the root
 * replaced by {@link OUTSIDE}: a drive or UNC path, a `/`-rooted one, or a relative one with `..`
 * (resolved against the solution folder, as XAE names files). Windows paths are read as such on any
 * platform; one this machine cannot resolve is outside by definition.
 * @param {string} root
 * @param {string} slnDir
 * @param {string} text
 * @returns {string}
 */
function redactPaths(root, slnDir, text) {
    // A segment may hold spaces ("C:\Program Files (x86)\…") when a separator follows the words after it.
    const token = /(?:[A-Za-z]:[\\/]|\\\\|\/(?!\/)|(?:\.\.[\\/])+)[^\s'"<>|*?:[\]]*(?:(?: [^\s'"<>|*?:[\]\\/]+)+[\\/][^\s'"<>|*?:[\]]*)*/g;
    return String(text).replace(token, (m, offset, whole) => {
        // A `/` inside a word (a ratio, "and/or") is not a path.
        if (m[0] === '/' && offset > 0 && /[A-Za-z0-9_.]/.test(whole[offset - 1])) return m;
        const native = /^[A-Za-z]:[\\/]|^\\\\/.test(m) && path.sep !== '\\' ? null : m.replace(/[\\/]/g, path.sep);
        if (native === null) return OUTSIDE;
        const abs = path.resolve(slnDir, native);
        return isInsideRoot(root, abs) ? m : OUTSIDE;
    });
}

/**
 * One problem line: `file  component  pane  line:col  severity [code]  message` (the `diagnostics` tool's shape).
 * @param {string} root
 * @param {{filePath: string, componentId: string, pane: 'decl'|'impl', line: number, column: number, severity: string, message: string,
 *   code?: string|null}} d XAE's problems carry the compiler code.
 * @returns {string}
 */
const problemLine = (root, d) => `  ${showPath(root, d.filePath)}  ${d.componentId}  ${PANE_OUT[d.pane] || d.pane}  ${d.line}:${d.column}  `
    + `${d.severity}${d.code ? ` ${d.code}` : ''}  ${d.message}`;

/**
 * Every file under `dir` with its size and modification time, for the before/after comparison of a
 * build. Bounded: stops after `maxFiles` files (`complete` false then). Symbolic links are not followed.
 * @param {string} dir
 * @param {number} [maxFiles] Default {@link SCAN_MAX_FILES}.
 * @returns {{files: Map<string, string>, complete: boolean}}
 */
function scanFiles(dir, maxFiles = SCAN_MAX_FILES) {
    /** @type {Map<string, string>} */
    const files = new Map();
    const stack = [dir];
    while (stack.length > 0) {
        const d = /** @type {string} */ (stack.pop());
        let entries;
        try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { continue; }
        for (const e of entries) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) {
                if (!SCAN_SKIP_DIRS.has(e.name.toLowerCase())) stack.push(p);
            } else if (e.isFile()) {
                if (files.size >= maxFiles) return { files, complete: false };
                try { const st = fs.statSync(p); files.set(p, `${st.size}:${st.mtimeMs}`); } catch (e2) { /* gone meanwhile */ }
            }
        }
    }
    return { files, complete: true };
}

/**
 * The files a build created or changed under the solution folder, as result lines.
 * @param {string} root
 * @param {string} slnDir
 * @param {{files: Map<string, string>, complete: boolean}} before
 * @param {number} [maxFiles]
 * @returns {string[]}
 */
function generatedLines(root, slnDir, before, maxFiles = SCAN_MAX_FILES) {
    const after = scanFiles(slnDir, maxFiles);
    const created = [];
    const changed = [];
    for (const [f, stamp] of after.files) {
        if (!before.files.has(f)) created.push(f);
        else if (before.files.get(f) !== stamp) changed.push(f);
    }
    const lines = [`Files the build created or changed under ${displayPath(root, slnDir)}: ${created.length} created, ${changed.length} changed`
        + `${before.complete && after.complete ? '' : ` (only the first ${maxFiles} files were compared)`}.`];
    const all = [...created.map(f => `  + ${showPath(root, f)}`), ...changed.map(f => `  ~ ${showPath(root, f)}`)].sort();
    lines.push(...all.slice(0, LIST_MAX));
    if (all.length > LIST_MAX) lines.push(`  … and ${all.length - LIST_MAX} more.`);
    return lines;
}

/**
 * The compile and build tools.
 * @param {BuildEnv} env
 * @returns {Array<{name: string, description: string, inputSchema: Object, run: (args: Object, ctx: import('./protocol').ToolContext) => Promise<string>}>}
 */
function createBuildTools(env) {
    const platform = env.platform || process.platform;
    const extensionRoot = env.extensionRoot || EXTENSION_ROOT;
    const unsavedDir = env.unsavedDir || (() => stateDir());
    const configDir = env.configDir || (() => mcpDir());
    const settingsOf = () => {
        const { config, problem } = readMcpConfig(configDir());
        return readServerSettings(env.settingsEnv || process.env, { config, configProblem: problem });
    };
    const presenceDir = env.presenceDir || (env.configDir ? () => path.join(configDir(), 'windows') : () => defaultPresenceDir());
    const confirmDir = env.confirmDir || (env.configDir ? () => path.join(configDir(), 'xae-confirm') : () => defaultConfirmDir());
    const xaeLockDir = () => path.join(configDir(), 'xae-locks');
    const track = env.track || (() => undefined);
    let seq = 0;
    /** The XAE build in progress (one at a time, as in the extension): its solution, else null. */
    let xaeRunning = null;

    /**
     * One project's compile check, cancellable through the request.
     * @param {string} root
     * @param {import('./scope').ProjectInfo} p
     * @param {ReturnType<typeof readServerSettings>} settings
     * @param {import('./protocol').ToolContext} ctx
     * @returns {Promise<import('../core/compile').CompileProjectResult>}
     */
    const checkProject = (root, p, settings, ctx) => {
        const run = compileProject({
            project: compileProjectOf(p),
            projectName: p.name,
            settings: { compilerPath: String(settings.get('tcToolkit.compiler.path')), nodePath: String(settings.get('tcToolkit.compiler.nodePath')) },
            extensionRoot,
            roots: [root],
            readText: async (f) => readTextFile(f).text,
            readPlcproj: (f) => readTextFile(f).text,
            spawn: env.spawn,
            nodeDiscovery: env.nodeDiscovery,
            onCancel: (cancel) => ctx.onCancelled(cancel),
            isCancelled: ctx.cancelled,
            definesWhere: 'the compiler-defines lines of this result',
            dumpHintText: DUMP_HINT
        });
        track(run);
        return run;
    };

    /**
     * The result lines of one project's finished check.
     * @param {string} root
     * @param {import('./scope').ProjectInfo} p
     * @param {import('../core/compile').CompileProjectResult} r
     * @returns {string[]}
     */
    const checkLines = (root, p, r) => {
        const lines = [`Project ${p.name} (${displayPath(root, p.plcprojPath)}, ${p.objectFiles.length} object file(s)): `
            + `${r.errors} error(s), ${r.warnings} warning(s) in ${((r.durationMs || 0) / 1000).toFixed(1)} s.`];
        for (const d of r.problems || []) lines.push(problemLine(root, d));
        for (const n of r.notes || []) lines.push(`  Note: ${n}`);
        const defs = r.defines;
        if (defs && defs.defines.length > 0) {
            lines.push(`  Compiler defines: ${defs.defines.map(d => (d.value === null ? d.name : `${d.name} := '${d.value}'`)).join(', ')}.`);
        }
        if (defs) for (const n of defs.notes) lines.push(`  Compiler-defines note: ${n}`);
        return lines;
    };

    return [
        {
            name: 'compile',
            description: 'Runs the bundled compiler\'s language check (STruC++, the TwinCAT dialect) on a PLC project, or on every project: '
                + 'each problem placed on its file, component, pane and pane line (the numbers read_object prints). This is the check that decides '
                + 'whether the code is correct; run it before declaring a change done. It generates no C++ and builds nothing, and it reads the files '
                + 'as saved on disk. It is not the XAE build (see xae_build, only when the user asks for one).',
            inputSchema: {
                type: 'object',
                properties: { project: { type: 'string', description: 'Project name from list_projects, or its .plcproj path. Default: every project.' } },
                additionalProperties: false
            },
            run: async (args, ctx) => {
                const root = await env.root();
                const selected = selectProjects(root, (await env.projects()).projects, args.project);
                if (selected.length === 0) return `No PLC project (.plcproj) under ${root}.`;
                const settings = settingsOf();
                const bad = settings.problems(COMPILE_KEYS);
                if (bad.length > 0) throw new CoreError('bad-setting', `The compile check cannot run: ${bad.join('; ')}. ${settings.sourceLine(COMPILE_KEYS)}`);
                const compilerSettings = { compilerPath: String(settings.get('tcToolkit.compiler.path')), nodePath: String(settings.get('tcToolkit.compiler.nodePath')) };
                const setup = await checkCompileSetup(compilerSettings, { extensionRoot, spawn: env.spawn, nodeDiscovery: env.nodeDiscovery });
                if (!setup.ok) {
                    throw new CoreError('compiler-setup', `The compile check cannot run: ${setup.problems.map(x => x.message).join(' ')} ${settings.sourceLine(COMPILE_KEYS)}`);
                }
                const out = ['Compile check: the bundled compiler\'s language check (no C++ generated, nothing built).'];
                let errorsTotal = 0;
                for (let i = 0; i < selected.length; i++) {
                    const p = selected[i];
                    if (ctx.cancelled()) return 'Cancelled.';
                    ctx.progress(`Checking ${p.name} (${i + 1} of ${selected.length})`);
                    const r = await checkProject(root, p, settings, ctx);
                    if (r.reason === 'cancelled' || ctx.cancelled()) return 'Cancelled.';
                    if (r.reason === 'setup') {
                        throw new CoreError('compiler-setup', `The compile check cannot run: ${r.message} ${settings.sourceLine(COMPILE_KEYS)}`);
                    }
                    if (r.reason === 'empty') { out.push(`Project ${p.name}: ${r.message}`); continue; }
                    if (!r.ok) {
                        throw new CoreError('compile-failed', `The compile check of ${p.name} did not finish (${r.reason}): ${r.message || ''} ${settings.sourceLine(COMPILE_KEYS)}`.trim());
                    }
                    errorsTotal += r.errors || 0;
                    out.push(...checkLines(root, p, r));
                }
                const note = unsavedNote(root, unsavedDir(), selected.flatMap(p => p.objectFiles));
                if (note) out.push(note);
                const outside = outsideNotice(selected);
                if (outside) out.push(outside);
                out.push('Generated files: none. The check ran in a temporary folder that was deleted afterwards; no project file was changed.');
                out.push(`Compiler: ${setup.compilerBundled ? 'the bundled one' : 'the override'} (${setup.compilerPath}); Node ${setup.nodeVersion}, ${setup.nodeLabel}.`);
                out.push(settings.sourceLine(COMPILE_KEYS));
                if (errorsTotal > 0) out.push('Fix the errors with write_object (read_object first), then run compile again.');
                return out.join('\n');
            }
        },
        {
            name: 'xae_build',
            description: 'Builds the solution of a PLC project in the XAE Shell, headless (Windows with TwinCAT XAE only). ONLY when the user asked '
                + 'for an XAE build: it starts the XAE Shell, takes minutes, and is off unless the user turned on the tcToolkit.mcp.allowXaeBuild setting. '
                + 'Where TC Toolkit or the client can ask, the user confirms each run: in a dialog in their VS Code window, otherwise in a one-field client form ("Build now"); they can turn that off with tcToolkit.mcp.confirmXaeBuild. '
                + 'It never activates or downloads to a PLC. For checking code, use compile.',
            inputSchema: {
                type: 'object',
                properties: {
                    project: { type: 'string', description: 'The PLC project whose solution to build (name from list_projects, or its .plcproj path). Needed when there are several.' },
                    configuration: { type: 'string', description: 'Solution configuration. Default: the setting tcToolkit.xaeBuild.configuration (Release).' },
                    platform: { type: 'string', description: 'Solution platform. Default: the setting tcToolkit.xaeBuild.platform (TwinCAT RT (x64)).' }
                },
                additionalProperties: false
            },
            run: async (args, ctx) => {
                if (platform !== 'win32') {
                    throw new CoreError('not-supported', `An XAE build needs Windows with TwinCAT XAE installed; this server runs on ${platform}. `
                        + 'Nothing was started. Use the compile tool for the language check.');
                }
                const settings = settingsOf();
                const gate = settings.value(ALLOW_XAE_BUILD);
                if (gate.value !== true) {
                    throw new CoreError('xae-build-off', `XAE builds are off: ${ALLOW_XAE_BUILD} is not on [${gate.source}]. Nothing was started. `
                        + 'Only the user turns it on, in VS Code\'s user settings (TC Toolkit passes it to this server); do not change it yourself. '
                        + `Settings from ${settings.origin}. Use the compile tool for the language check.`);
                }
                const badXae = settings.problems(XAE_KEYS);
                if (badXae.length > 0) throw new CoreError('bad-setting', `The XAE build cannot run: ${badXae.join('; ')}. Nothing was started.`);
                const root = await env.root();
                const all = (await env.projects()).projects;
                const selected = selectProjects(root, all, args.project);
                if (selected.length === 0) return `No PLC project (.plcproj) under ${root}.`;
                const slns = [...new Set(selected.map(p => p.solutionPath))];
                if (slns.length > 1) {
                    throw new CoreError('bad-argument', `Several solutions hold these projects; name one project. Projects: ${selected.map(p => p.name).join(', ')}.`);
                }
                const slnPath = slns[0];
                if (!slnPath) throw new CoreError('no-solution', `No solution (.sln) under the root names ${selected[0].name}; XAE builds a solution.`);
                const solutionProjects = all.filter(p => p.solutionPath === slnPath);
                const xs = settings.xaeBuild();
                const configuration = typeof args.configuration === 'string' && args.configuration.trim() ? args.configuration.trim() : xs.configuration;
                const pform = typeof args.platform === 'string' && args.platform.trim() ? args.platform.trim() : xs.platform;
                const what = `${displayPath(root, slnPath)} (${configuration} | ${pform})`;
                // One XAE build at a time: a second would start a second XAE Shell on the same files.
                if (xaeRunning) {
                    throw new CoreError('busy', `An XAE build is already running (${displayPath(root, xaeRunning)}). Nothing was started; wait for it to finish.`);
                }
                // Nor while VS Code (or another server) runs XAE on this solution: the lock both sides respect.
                const holder = lockHolder(xaeLockDir(), slnPath);
                if (holder) throw busyElsewhere(root, slnPath, holder);
                xaeRunning = slnPath;
                try {
                    return await buildSolution({ root, slnPath, solutionProjects, settings, xs, configuration, pform, what }, ctx);
                } finally {
                    xaeRunning = null;
                }
            }
        }
    ];

    /**
     * One XAE build of a solution, once every refusal has passed (the caller holds the one-run lock).
     * @param {{root: string, slnPath: string, solutionProjects: import('./scope').ProjectInfo[],
     *   settings: ReturnType<typeof readServerSettings>, xs: import('../xaeBuildSettings').XaeBuildSettings,
     *   configuration: string, pform: string, what: string}} b
     * @param {import('./protocol').ToolContext} ctx
     * @returns {Promise<string>}
     */
    async function buildSolution({ root, slnPath, solutionProjects, settings, xs, configuration, pform, what }, ctx) {
        // The user's yes to this run, where the client can ask and the user has not turned the question off.
        const caps = ctx.clientCapabilities || {};
        const confirm = settings.value(CONFIRM_XAE_BUILD);
        const canElicit = !!(/** @type {any} */ (caps).elicitation);
        let note = '';
        let windowYes = false;
        if (confirm.value !== false) {
            // First the VS Code window that has this solution open: its dialog is the one the user sees.
            const win = chooseWindow(readLivePresence(presenceDir()).entries, slnPath);
            if (win) {
                const asked = await askWindow(Object.assign({ dir: confirmDir(), windowPid: win.pid, sln: slnPath, what, cancelled: () => ctx.cancelled() }, env.confirmTiming));
                if (asked.outcome === 'cancelled') return 'Cancelled.';
                if (asked.outcome === 'cancel') throw new CoreError('declined', `The user declined the XAE build of ${what} in VS Code. Nothing was started.`);
                if (asked.outcome === 'timeout') throw new CoreError('not-confirmed', `No answer in VS Code within 10 minutes to the XAE build of ${what}. Nothing was started. ${CONFIRM_WAYS}`);
                if (asked.outcome === 'build') windowYes = true;
                else if (asked.outcome === 'no-response') {
                    if (!canElicit) throw new CoreError('not-confirmed', `The VS Code window that has ${what}'s solution open did not respond. Nothing was started. ${CONFIRM_WAYS}`);
                    note = WINDOW_SILENT_NOTE;
                } else if (asked.outcome === 'window-gone') {
                    if (!canElicit) throw new CoreError('not-confirmed', `The VS Code window that had ${what}'s solution open closed before answering. Nothing was started. ${CONFIRM_WAYS}`);
                    note = WINDOW_GONE_NOTE;
                } else {
                    // Fail closed: only an explicit Build (or the client's yes) starts a build.
                    throw new CoreError('not-confirmed', `The VS Code window gave no usable answer to the XAE build of ${what}. Nothing was started. ${CONFIRM_WAYS}`);
                }
            }
        }
        if (canElicit && confirm.value !== false && !windowYes) {
            let answer;
            try {
                // A cancel while the question is open ends the call; a late answer is ignored.
                answer = await Promise.race([
                    ctx.request('elicitation/create', {
                        message: `Build ${what} in the XAE Shell (headless; it may take several minutes)? Tick "Build now" to start it.`,
                        requestedSchema: confirmSchema(what)
                    }),
                    new Promise((resolve) => ctx.onCancelled(() => resolve(CANCELLED)))
                ]);
            } catch (e) {
                throw new CoreError('not-confirmed', `The user could not be asked to confirm the XAE build of ${what} (the client answered with an error: ${e.message}). Nothing was started. ${CONFIRM_WAYS}`);
            }
            if (answer === CANCELLED || ctx.cancelled()) return 'Cancelled.';
            const no = confirmRefusal(answer, what);
            if (no) throw new CoreError(no.code, `${no.message} ${CONFIRM_WAYS}`);
        }
        if (ctx.cancelled()) return 'Cancelled.';
        // Taken after the user's yes (which may take a while) and held for the whole run.
        const lock = acquireXaeLock(xaeLockDir(), { slnPath, owner: 'mcp', what: 'an AI agent' });
        if (!lock.ok) throw busyElsewhere(root, slnPath, /** @type {{holder: import('../core/xaeLock').XaeLockEntry}} */ (lock).holder);
        try {
            const result = await runLocked({ root, slnPath, solutionProjects, settings, xs, configuration, pform, what }, ctx);
            return note ? `${result}
${note}` : result;
        } finally {
            /** @type {{release: () => void}} */ (lock).release();
        }
    }

    /**
     * The refusal while someone else holds a solution's XAE lock.
     * @param {string} root
     * @param {string} slnPath
     * @param {import('../core/xaeLock').XaeLockEntry} holder
     * @returns {Error}
     */
    function busyElsewhere(root, slnPath, holder) {
        return new CoreError('busy', `An XAE build of ${displayPath(root, slnPath)} is already running, started by ${describeHolder(holder)}. `
            + 'Nothing was started; wait for it to finish, then try again.');
    }

    /**
     * The run itself, once the lock is held.
     * @param {{root: string, slnPath: string, solutionProjects: import('./scope').ProjectInfo[],
     *   settings: ReturnType<typeof readServerSettings>, xs: import('../xaeBuildSettings').XaeBuildSettings,
     *   configuration: string, pform: string, what: string}} b
     * @param {import('./protocol').ToolContext} ctx
     * @returns {Promise<string>}
     */
    async function runLocked({ root, slnPath, solutionProjects, settings, xs, configuration, pform, what }, ctx) {
        const log = [];
        const warnings = [];
        const scanMax = env.scanMaxFiles || SCAN_MAX_FILES;
        const before = scanFiles(path.dirname(slnPath), scanMax);
        /** @type {import('../core/xaeBuild').DriverEnv} */
        const driverEnv = {
            spawn: env.driverSpawn || childProcess.spawn,
            execFile: env.driverExecFile || childProcess.execFile,
            platform,
            scriptPath: env.scriptPath || path.join(extensionRoot, 'resources', 'xae', 'build-plc-project.ps1'),
            tmpDir: env.tmpDir || os.tmpdir(),
            minuteMs: env.minuteMs || 60000,
            graceMs: env.graceMs === undefined ? 60000 : env.graceMs,
            stallCheckMs: env.stallCheckMs || 30000,
            adsDllDir: () => String(settings.get('tcToolkit.adsDll.nativeDllFolder')),
            log: (line) => { log.push(line); process.stderr.write(`[tc-toolkit] xae: ${line}\n`); },
            warn: (text) => { warnings.push(text); },
            // Nobody can answer a dialog here: keep waiting; the timeout ends a run that never moves.
            askStall: async (message) => { warnings.push(`${message} Kept waiting (the run's timeout still applies).`); return false; }
        };
        const minuteMs = driverEnv.minuteMs;
        ctx.progress(`Starting the XAE build of ${what}`);
        const running = runDriver({
            mode: 'build', slnPath, showWindow: xs.showWindow, configuration, platform: pform,
            timeoutMs: xs.timeoutMinutes * minuteMs, stallMs: xs.stallMinutes * minuteMs,
            token: {
                get isCancellationRequested() { return ctx.cancelled(); },
                onCancellationRequested: (fn) => ctx.onCancelled(fn)
            },
            progress: { report: (v) => { if (v && v.message) ctx.progress(`XAE build: ${v.message}`); } }
        }, driverEnv, ++seq);
        track(running);
        const run = await running;
        if (ctx.cancelled()) return 'Cancelled.';

        const slnDir = path.dirname(slnPath);
        const a = assessRun(run, slnPath, {
            adsDllConfigured: !!settings.get('tcToolkit.adsDll.nativeDllFolder'), channelName: 'run log', logRef: LOG_REF, placedIn: PLACED_IN,
            stamp: () => ''
        });
        const redact = (/** @type {string} */ t) => redactPaths(root, slnDir, t);
        const out = [`XAE build of ${what}: ${redact(a.title)}${a.errorsLine ? ` ${redact(a.errorsLine)}` : ''}`];
        if (a.exit.detail) out.push(redact(a.exit.detail));
        out.push(`UI mode: ${a.uiMode}`);
        if (a.built) {
            const problems = [...a.placement.byFile.values()].flat();
            out.push(`XAE reported ${a.placement.total} message(s) (${a.placement.errors} error(s), ${a.placement.warnings} warning(s)); `
                + `${a.placement.placed} placed on a file and line:`);
            for (const d of problems) out.push(problemLine(root, d));
            for (const g of a.placement.general) {
                out.push(redact(`  ${g.severity} (not placed): ${g.description}${g.file ? ` [${g.file}${g.line ? `:${g.line}` : ''}]` : ''}`));
            }
        } else {
            out.push('The run did not reach a build result, so it says nothing about the code.');
        }
        if (a.runFallback && !run.rerunVisible) {
            // XAE brought back no error details: TC Toolkit's own check stands in, said as such.
            out.push(FALLBACK_INTRO);
            const fallbackProblems = [];
            const byKey = new Map(solutionProjects.map(p => [p.key, p]));
            const results = await runCompileFallback(solutionProjects.map(p => p.key), {
                displayName: (k) => (byKey.get(k) || { name: k }).name,
                check: async (k) => {
                    const r = await checkProject(root, /** @type {import('./scope').ProjectInfo} */ (byKey.get(k)), settings, ctx);
                    if (r.ok) fallbackProblems.push(...(r.problems || []));
                    return r;
                }
            });
            out.push(compileFallbackText(results, '').text);
            for (const d of fallbackProblems) out.push(problemLine(root, d));
        }
        for (const w of warnings) out.push(redact(`Warning: ${w}`));
        const note = unsavedNote(root, unsavedDir(), solutionProjects.flatMap(p => p.objectFiles));
        if (note) out.push(note);
        out.push(...generatedLines(root, slnDir, before, scanMax));
        out.push(settings.sourceLine(XAE_KEYS));
        const tail = [...log, ...a.lines].map(l => l.replace(/^\s*$/, '')).filter(Boolean);
        out.push(`Run log (${tail.length > LOG_TAIL ? `last ${LOG_TAIL} of ${tail.length} lines` : `${tail.length} line(s)`}):`);
        out.push(...tail.slice(-LOG_TAIL).map(l => `  ${redact(l.trim())}`));
        return out.join('\n');
    }
}

/**
 * Whether `xae_build` is listed in `tools/list`: only where it can run (Windows). A call elsewhere is
 * still answered, with a refusal.
 * @param {string} [platform]
 * @returns {boolean}
 */
const xaeBuildListed = (platform = process.platform) => platform === 'win32';

module.exports = { confirmSchema, confirmRefusal, createBuildTools, xaeBuildListed, scanFiles, unsavedNote, redactPaths, showPath, OUTSIDE, LOG_TAIL, SCAN_SKIP_DIRS, EXTENSION_ROOT };
