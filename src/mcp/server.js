#!/usr/bin/env node
/**
 * @file server.js
 * @description The TC Toolkit MCP server (`tc-toolkit`, roadmap R16): lets any MCP client (Claude Code,
 * Cursor, Copilot agent mode, …) read and check a Beckhoff TwinCAT 3 PLC project through the toolkit's
 * own engine, without VS Code: the instructions, the guide and object-tree resources, the prompts, the
 * read tools in `tools.js`, (phase 3) the write tools in `writeTools.js` and (phase 4) `compile` and
 * `xae_build` in `buildTools.js`. `xae_build` is listed on Windows only (a call elsewhere is refused);
 * the settings the two read come from the extension's `config.json`, else the environment (`settings.js`).
 * (Phase 5) `create_project`, `install_agent_guide` and `install_build_script` in `setupTools.js`.
 *
 *     node src/mcp/server.js [--root <dir>]
 *
 * MCP clients normally start it through the launcher `~/.tc-toolkit/mcp/launch.js` (`core/mcpConfig`),
 * which loads this file from the extension install `config.json` records and calls {@link run}.
 *
 * Transport: stdio, newline-delimited JSON-RPC (`protocol.js`). stdout carries protocol messages only;
 * every log line goes to stderr, and `console.log` is redirected there before any engine module loads.
 *
 * Project scope: `--root <dir>`; else the working directory, or else the first MCP root, when a bounded
 * search finds a PLC project there (never the home directory or a filesystem root); else no root, and
 * every tool says to pass --root. Every path a tool takes, and every file a `.plcproj` names, is
 * confined to the root.
 *
 * The language-server tools spawn `src/lsp/server.js` as a child over Node IPC on first use
 * (`lspClient.js`). Before each use the server re-sends any object file that changed on disk since it
 * was indexed (`custom/indexXmlDocument`), and rebuilds the index when a `.plcproj` changed
 * (`custom/reindex`), so a check never runs against a stale index. A language server that dies is
 * dropped and started again on the next request that needs it (the first restart at once, later ones
 * after a doubling wait), and the next tool result says so once.
 *
 * Long runs (`compile`, `xae_build`) report progress and stop their child when cancelled. When the
 * input ends, every request still running is cancelled and the server waits for those runs to end
 * (at most {@link SHUTDOWN_WAIT_MS}: the XAE driver's grace period and its force stop) before it exits,
 * so no compiler, PowerShell or XAE Shell started by it is left behind.
 */

'use strict';

// stdout is the protocol stream: nothing else may write to it, whatever a loaded module does.
for (const method of ['log', 'info', 'debug']) {
    console[method] = (...a) => process.stderr.write(a.map(String).join(' ') + '\n');
}

const fs = require('fs');
const path = require('path');
const { serveMcp, RpcError, RPC } = require('./protocol');
const { startLspClient } = require('./lspClient');
const { createTools, projectTreeText } = require('./tools');
const { createWriteTools } = require('./writeTools');
const { createBuildTools, xaeBuildListed } = require('./buildTools');
const { createTestTools } = require('./testTools');
const { createDiffTools } = require('./diffTools');
const { createSetupTools } = require('./setupTools');
const { createLibraryTools } = require('./libraryTools');
const { createLibraryReferenceTools } = require('./libraryReferenceTools');
const { mcpDir, readMcpConfig } = require('../core/mcpConfig');
const { readServerSettings } = require('./settings');
const resources = require('./resources');
const { createProjectCache, isImplicitProjectRoot, isCreationRoot } = require('./scope');
const { CoreError } = require('../core/errors');
const { fsPathToFileUri, fileUriToFsPath } = require('../fileUri');

const SERVER_NAME = 'tc-toolkit';

/** Crashes counted for the restart backoff: those in the last five minutes. */
const CRASH_WINDOW_MS = 5 * 60000;
/** The wait before a restart after the second recent crash, doubled per further crash, capped. */
const RESTART_BACKOFF_MS = 1000;
const RESTART_BACKOFF_MAX_MS = 30000;
/** How long an exit waits for the compile and build runs still in progress to stop. */
const SHUTDOWN_WAIT_MS = 90000;

/** @param {string} line */
const log = (line) => process.stderr.write(`[tc-toolkit] ${line}\n`);

/**
 * Parses the command line.
 * @param {string[]} argv `process.argv.slice(2)`.
 * @returns {{root: string|null}}
 * @throws {Error} For an unknown option or a missing value.
 */
function parseArgs(argv) {
    let root = null;
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--root') {
            if (i + 1 >= argv.length) throw new Error('--root needs a directory');
            root = argv[++i];
        } else if (a.startsWith('--root=')) {
            root = a.slice('--root='.length);
        } else {
            throw new Error(`unknown option: ${a}`);
        }
    }
    return { root };
}

/** @returns {string} The extension's version, for `serverInfo`. */
function packageVersion() {
    try {
        return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')).version || '0.0.0';
    } catch (e) {
        return '0.0.0';
    }
}

/**
 * The instructions' line on where this server's settings come from (spec: a window's settings are
 * never swapped in silently).
 * @returns {string}
 */
function settingsInstruction() {
    const { config, problem } = readMcpConfig(mcpDir());
    return `Settings for compile and xae_build: from ${readServerSettings(process.env, { config, configProblem: problem }).origin}; `
        + 'each compile and xae_build result names the values it used.';
}

/**
 * Builds the server state and starts serving on stdio.
 * @param {{root: string|null}} options
 */
function main(options) {
    let explicitRoot = null;
    if (options.root) {
        explicitRoot = path.resolve(options.root);
        if (!fs.existsSync(explicitRoot) || !fs.statSync(explicitRoot).isDirectory()) {
            log(`--root "${options.root}" is not a directory.`);
            process.exit(2);
        }
    }

    /** @type {import('./protocol').ToolContext|null} */
    let lastCtx = null;
    /** @type {Promise<string|null>|null} */
    let rootPromise = null;

    /**
     * The project root, decided once: --root; else the working directory; else the first MCP root
     * (asked only when the client declared `roots`). A root the user did not name must pass
     * `isImplicitProjectRoot` (a bounded search finds a .plcproj; never the home directory or a
     * filesystem root). Null when nothing qualifies.
     * @returns {Promise<string|null>}
     */
    const decideRoot = () => {
        if (!rootPromise) rootPromise = (async () => {
            if (explicitRoot) return explicitRoot;
            const cwd = process.cwd();
            if (isImplicitProjectRoot(cwd)) return cwd;
            const caps = lastCtx && lastCtx.clientCapabilities;
            if (caps && caps.roots && lastCtx) {
                try {
                    const answer = await lastCtx.request('roots/list');
                    const dirs = ((answer && answer.roots) || [])
                        .map(r => r && typeof r.uri === 'string' && /^file:/i.test(r.uri) ? fileUriToFsPath(r.uri) : null)
                        .filter(Boolean);
                    const withProject = dirs.find(d => isImplicitProjectRoot(d));
                    if (withProject) return withProject;
                } catch (e) {
                    log(`roots/list failed: ${e.message}`);
                }
            }
            return null;
        })().then((r) => { log(r ? `project root: ${r}` : 'no project root: --root not given, and neither the working directory nor an MCP root holds a PLC project'); return r; });
        return rootPromise;
    };
    /** @returns {Promise<string>} The root, or a `no-root` error the tools return as an isError result. */
    const root = async () => {
        const r = await decideRoot();
        if (!r) {
            throw new CoreError('no-root', 'No project root. Start the server with --root <dir> (the folder holding the TwinCAT solution or .plcproj), '
                + 'or start it in that folder. The working directory holds no PLC project within the search limit, and the client named no MCP root that does.');
        }
        return r;
    };

    /** @type {Map<string, ReturnType<typeof createProjectCache>>} */
    const projectCaches = new Map();
    const projects = async () => {
        const r = await root();
        if (!projectCaches.has(r)) projectCaches.set(r, createProjectCache(r));
        return projectCaches.get(r).get();
    };

    // ---- the language server: started on first use, kept in step with the disk, restarted after a crash ----
    /** @type {import('./lspClient').LspClient|null} */
    let lsp = null;
    /** Object file and .plcproj modification times as last sent to the language server. */
    let seen = new Map();
    /** When the language server died unexpectedly (or failed to start), most recent last. */
    let crashes = [];
    /** Said once, in the next tool result, after a crash. */
    let pendingNotice = '';
    const snapshot = async () => {
        const times = new Map();
        for (const p of (await projects()).projects) {
            for (const f of [p.plcprojPath, ...p.objectFiles]) {
                try { times.set(f, fs.statSync(f).mtimeMs); } catch (e) { times.set(f, -1); }
            }
        }
        return times;
    };
    const recordCrash = (what) => {
        crashes = crashes.filter(t => Date.now() - t < CRASH_WINDOW_MS).concat(Date.now());
        pendingNotice = `Note: ${what}; it is restarted on the next request that needs it.`;
        log(what);
    };
    const startLsp = async (r) => {
        const recent = crashes.filter(t => Date.now() - t < CRASH_WINDOW_MS);
        if (recent.length > 0) {
            const wait = recent.length >= 2 ? Math.min(RESTART_BACKOFF_MS * 2 ** (recent.length - 2), RESTART_BACKOFF_MAX_MS) : 0;
            const left = recent[recent.length - 1] + wait - Date.now();
            if (left > 0) {
                throw new CoreError('lsp-unavailable', `The language server stopped ${recent.length} times in the last ${CRASH_WINDOW_MS / 60000} minutes; `
                    + `the next start is allowed in ${Math.ceil(left / 1000)} s. Tools that do not need it (list_projects, list_objects, read_object, find_symbol) still work.`);
            }
        }
        seen = await snapshot();
        const client = startLspClient({
            root: r,
            log,
            onExit: (code, signal, expected) => {
                if (lsp === client) lsp = null;
                if (!expected) recordCrash(`the language server stopped unexpectedly (${signal || `exit code ${code}`})`);
            }
        });
        lsp = client;
        log(`language server started (pid ${client.pid})`);
        try {
            await client.ready();
            // The diagnostics switches the editor uses, so `diagnostics` reports what the editor shows.
            const { config } = readMcpConfig(mcpDir());
            if (config && config.diagnostics && typeof config.diagnostics === 'object') {
                await client.request('custom/setDiagnosticsConfig', config.diagnostics);
            }
        } catch (e) {
            if (lsp === client) lsp = null;
            if (client.alive()) { recordCrash(`the language server failed to start (${e.message})`); await client.stop().catch(() => undefined); }
            throw new CoreError('lsp-failed', `The language server could not start: ${e.message}`);
        }
        return client;
    };
    const lspReady = async () => {
        const r = await root();
        if (!lsp || !lsp.alive()) return startLsp(r);
        const client = lsp;
        await client.ready();
        const now = await snapshot();
        const changed = [];
        let structural = false;
        for (const [f, t] of now) {
            if (seen.get(f) === t) continue;
            if (/\.plcproj$/i.test(f)) structural = true;
            else changed.push(f);
        }
        for (const f of seen.keys()) if (!now.has(f)) structural = true;
        if (structural) {
            await client.request('custom/reindex', { folders: [fsPathToFileUri(r)] });
        } else {
            for (const f of changed) {
                let xml;
                try { xml = fs.readFileSync(f, 'utf8'); } catch (e) { continue; }
                await client.request('custom/indexXmlDocument', { fileUri: fsPathToFileUri(f), xml });
            }
        }
        seen = now;
        return client;
    };

    // One refresh at a time: two tools asking at once must not both start a server or both re-send.
    let lspQueue = Promise.resolve();
    const lspSerial = () => {
        const next = lspQueue.then(lspReady);
        lspQueue = next.catch(() => undefined);
        return next;
    };

    /** Compile and build runs in progress: an exit waits for them (they stop once cancelled). */
    const runs = new Set();
    const track = (p) => {
        runs.add(p);
        const done = () => runs.delete(p);
        p.then(done, done);
    };
    const toolEnv = { root, projects, lsp: lspSerial, track };
    const setupEnv = Object.assign({}, toolEnv, {
        // create_project may run before any PLC project exists: the folder it may write in, and whether
        // anyone named it (a working directory nobody named needs an explicit `location`).
        creationRoot: async () => {
            if (explicitRoot) return { root: explicitRoot, named: true };
            const r = await decideRoot();
            if (r) return { root: r, named: true };
            return isCreationRoot(process.cwd()) ? { root: process.cwd(), named: false } : null;
        },
        // A new project under the root: forget an empty root decision and the discovery.
        projectsChanged: () => {
            for (const c of projectCaches.values()) c.invalidate();
            if (rootPromise) rootPromise.then((r) => { if (!r) rootPromise = null; });
        }
    });
    const tools = [
        ...createTools(toolEnv), ...createWriteTools(toolEnv), ...createBuildTools(toolEnv),
        ...createTestTools(toolEnv), ...createDiffTools(toolEnv), ...createSetupTools(setupEnv),
        ...createLibraryTools(toolEnv), ...createLibraryReferenceTools(toolEnv)
    ];
    const toolByName = new Map(tools.map(t => [t.name, t]));
    const listed = tools.filter(t => t.name !== 'xae_build' || xaeBuildListed());

    const objectTreeText = async () => {
        let r;
        try { r = await root(); } catch (e) { return e.message; }
        const found = (await projects()).projects;
        if (found.length === 0) return `No PLC project (.plcproj) under ${r}.`;
        const parts = [];
        for (const p of found) parts.push(await projectTreeText(r, p));
        return parts.join('\n\n');
    };

    /** @type {import('./protocol').McpRegistry} */
    const registry = {
        serverInfo: { name: SERVER_NAME, version: packageVersion() },
        instructions: `${resources.INSTRUCTIONS}\n\n${settingsInstruction()}`,
        listTools: () => listed.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
        callTool: async (name, args, ctx) => {
            lastCtx = ctx;
            const tool = toolByName.get(name);
            if (!tool) throw new RpcError(RPC.INVALID_PARAMS, `Unknown tool: ${name}`);
            /** @type {{text: string, isError?: boolean}} */
            let outcome;
            try {
                outcome = { text: await tool.run(args, ctx) };
            } catch (e) {
                const code = e && e.code && typeof e.code === 'string' ? `[${e.code}] ` : '';
                if (!code) log(`${name} failed: ${e && e.stack ? e.stack : e}`);
                outcome = { text: `${code}${e && e.message ? e.message : String(e)}`, isError: true };
            }
            if (pendingNotice) {
                outcome.text = `${pendingNotice}\n\n${outcome.text}`;
                pendingNotice = '';
            }
            return outcome;
        },
        listResources: (ctx) => { lastCtx = ctx; return resources.listResources(); },
        readResource: (uri, ctx) => { lastCtx = ctx; return resources.readResource(uri, objectTreeText); },
        listPrompts: () => resources.PROMPTS,
        getPrompt: (name, args) => resources.getPrompt(name, args),
        onInitialized: (ctx) => { lastCtx = ctx; }
    };

    let closing = false;
    /** @type {ReturnType<typeof serveMcp>|null} */
    let connection = null;
    const shutdown = async () => {
        if (closing) return;
        closing = true;
        // Every request in flight is cancelled (the input's end has done so already); their runs stop.
        if (connection) connection.cancelAll();
        if (runs.size > 0) {
            log(`waiting for ${runs.size} run(s) to stop`);
            let timer;
            const how = await Promise.race([
                Promise.allSettled([...runs]).then(() => 'stopped'),
                new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), SHUTDOWN_WAIT_MS); })
            ]);
            clearTimeout(timer);
            log(how === 'stopped' ? 'every run stopped' : `gave up waiting for the runs after ${SHUTDOWN_WAIT_MS / 1000} s`);
        }
        if (lsp) { try { await lsp.stop(); } catch (e) { /* exiting anyway */ } }
        process.exit(0);
    };
    connection = serveMcp({ input: process.stdin, output: process.stdout, registry, log, onClose: shutdown });
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
    log(`${SERVER_NAME} ${registry.serverInfo.version} ready on stdio${explicitRoot ? ` (root ${explicitRoot})` : ''}.`);
}

/**
 * Parses the command line and serves (this file run directly, or the launcher's call).
 * @param {string[]} argv The arguments after the script.
 */
function run(argv) {
    let options;
    try {
        options = parseArgs(argv);
    } catch (e) {
        log(`${e.message}. Usage: node src/mcp/server.js [--root <dir>]`);
        process.exit(2);
    }
    main(options);
}

if (require.main === module) run(process.argv.slice(2));

module.exports = { parseArgs, run, SERVER_NAME };
