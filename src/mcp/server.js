#!/usr/bin/env node
/**
 * @file server.js
 * @description The TC Toolkit MCP server (`tc-toolkit`, roadmap R16): lets any MCP client (Claude Code,
 * Cursor, Copilot agent mode, …) read and check a Beckhoff TwinCAT 3 PLC project through the toolkit's
 * own engine, without VS Code. Phase 2 serves the read-only surface: the instructions, the guide and
 * object-tree resources, a review prompt, and the tools in `tools.js`.
 *
 *     node src/mcp/server.js [--root <dir>]
 *
 * Transport: stdio, newline-delimited JSON-RPC (`protocol.js`). stdout carries protocol messages only;
 * every log line goes to stderr, and `console.log` is redirected there before any engine module loads.
 *
 * Project scope: `--root <dir>`, else the working directory; when that holds no PLC project and the
 * client offers MCP roots, the first `file://` root that holds one. Every path a tool takes is confined
 * to the root.
 *
 * The language-server tools spawn `src/lsp/server.js` as a child over Node IPC on first use
 * (`lspClient.js`). Before each use the server re-sends any object file that changed on disk since it
 * was indexed (`custom/indexXmlDocument`), and rebuilds the index when a `.plcproj` changed
 * (`custom/reindex`), so a check never runs against a stale index.
 */

'use strict';

// stdout is the protocol stream: nothing else may write to it, whatever a loaded module does.
for (const method of ['log', 'info', 'debug']) {
    // eslint-disable-next-line no-console
    console[method] = (...a) => process.stderr.write(a.map(String).join(' ') + '\n');
}

const fs = require('fs');
const path = require('path');
const { serveMcp, RpcError, RPC } = require('./protocol');
const { startLspClient } = require('./lspClient');
const { createTools, projectTreeText } = require('./tools');
const resources = require('./resources');
const { discoverProjects, hasPlcProject } = require('./scope');
const { fsPathToFileUri, fileUriToFsPath } = require('../fileUri');

const SERVER_NAME = 'tc-toolkit';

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
    let rootPromise = null;

    /**
     * The project root, decided once: --root, else the working directory, else the first MCP root
     * holding a PLC project (asked only when the client declared `roots`).
     * @returns {Promise<string>}
     */
    const root = () => {
        if (!rootPromise) rootPromise = (async () => {
            if (explicitRoot) return explicitRoot;
            const cwd = process.cwd();
            if (hasPlcProject(cwd)) return cwd;
            const caps = lastCtx && lastCtx.clientCapabilities;
            if (caps && caps.roots && lastCtx) {
                try {
                    const answer = await lastCtx.request('roots/list');
                    const dirs = ((answer && answer.roots) || [])
                        .map(r => r && typeof r.uri === 'string' && /^file:/i.test(r.uri) ? fileUriToFsPath(r.uri) : null)
                        .filter(Boolean);
                    const withProject = dirs.find(d => hasPlcProject(d));
                    if (withProject || dirs[0]) return withProject || dirs[0];
                } catch (e) {
                    log(`roots/list failed: ${e.message}`);
                }
            }
            return cwd;
        })().then((r) => { log(`project root: ${r}`); return r; });
        return rootPromise;
    };

    // ---- the language server, started on first use and kept in step with the disk ----
    let lsp = null;
    /** Object file and .plcproj modification times as last sent to the language server. */
    let seen = new Map();
    const snapshot = (r) => {
        const times = new Map();
        for (const p of discoverProjects(r).projects) {
            for (const f of [p.plcprojPath, ...p.objectFiles]) {
                try { times.set(f, fs.statSync(f).mtimeMs); } catch (e) { times.set(f, -1); }
            }
        }
        return times;
    };
    const lspReady = async () => {
        const r = await root();
        if (!lsp) {
            seen = snapshot(r);
            lsp = startLspClient({ root: r, log });
            await lsp.ready();
            return lsp;
        }
        await lsp.ready();
        const now = snapshot(r);
        const changed = [];
        let structural = false;
        for (const [f, t] of now) {
            if (seen.get(f) === t) continue;
            if (/\.plcproj$/i.test(f)) structural = true;
            else changed.push(f);
        }
        for (const f of seen.keys()) if (!now.has(f)) structural = true;
        if (structural) {
            await lsp.request('custom/reindex', { folders: [fsPathToFileUri(r)] });
        } else {
            for (const f of changed) {
                let xml;
                try { xml = fs.readFileSync(f, 'utf8'); } catch (e) { continue; }
                await lsp.request('custom/indexXmlDocument', { fileUri: fsPathToFileUri(f), xml });
            }
        }
        seen = now;
        return lsp;
    };

    // One refresh at a time: two tools asking at once must not both start a server or both re-send.
    let lspQueue = Promise.resolve();
    const lspSerial = () => {
        const next = lspQueue.then(lspReady);
        lspQueue = next.catch(() => undefined);
        return next;
    };

    const tools = createTools({ root, lsp: lspSerial });
    const toolByName = new Map(tools.map(t => [t.name, t]));

    const objectTreeText = async () => {
        const r = await root();
        const { projects } = discoverProjects(r);
        if (projects.length === 0) return `No PLC project (.plcproj) under ${r}.`;
        const parts = [];
        for (const p of projects) parts.push(await projectTreeText(r, p));
        return parts.join('\n\n');
    };

    /** @type {import('./protocol').McpRegistry} */
    const registry = {
        serverInfo: { name: SERVER_NAME, version: packageVersion() },
        instructions: resources.INSTRUCTIONS,
        listTools: () => tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
        callTool: async (name, args, ctx) => {
            lastCtx = ctx;
            const tool = toolByName.get(name);
            if (!tool) throw new RpcError(RPC.INVALID_PARAMS, `Unknown tool: ${name}`);
            try {
                return { text: await tool.run(args, ctx) };
            } catch (e) {
                const code = e && e.code && typeof e.code === 'string' ? `[${e.code}] ` : '';
                if (!code) log(`${name} failed: ${e && e.stack ? e.stack : e}`);
                return { text: `${code}${e && e.message ? e.message : String(e)}`, isError: true };
            }
        },
        listResources: (ctx) => { lastCtx = ctx; return resources.listResources(); },
        readResource: (uri, ctx) => { lastCtx = ctx; return resources.readResource(uri, objectTreeText); },
        listPrompts: () => resources.PROMPTS,
        getPrompt: (name, args) => resources.getPrompt(name, args),
        onInitialized: (ctx) => { lastCtx = ctx; }
    };

    let closing = false;
    const shutdown = async () => {
        if (closing) return;
        closing = true;
        if (lsp) { try { await lsp.stop(); } catch (e) { /* exiting anyway */ } }
        process.exit(0);
    };
    serveMcp({ input: process.stdin, output: process.stdout, registry, log, onClose: shutdown });
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
    log(`${SERVER_NAME} ${registry.serverInfo.version} ready on stdio${explicitRoot ? ` (root ${explicitRoot})` : ''}.`);
}

if (require.main === module) {
    let options;
    try {
        options = parseArgs(process.argv.slice(2));
    } catch (e) {
        log(`${e.message}. Usage: node src/mcp/server.js [--root <dir>]`);
        process.exit(2);
    }
    main(options);
}

module.exports = { parseArgs, SERVER_NAME };
