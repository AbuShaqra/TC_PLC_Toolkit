/**
 * @file lspClient.js
 * @description The MCP server's link to the toolkit's own language server (roadmap R16): it forks
 * `src/lsp/server.js` over Node IPC, exactly as the extension's language client does, and sends it the
 * same `custom/*` requests. The server is used as it is — its readiness gate, background scan and
 * on-demand library registration all stay where they are.
 *
 * Over Node IPC the JSON-RPC messages travel as plain objects through `process.send`, so the client
 * here is a few lines rather than a dependency: requests with ids, responses matched back, and any
 * request the server makes of the client (registrations, configuration) answered with null.
 */

'use strict';

const path = require('path');
const { fork } = require('child_process');
const { fsPathToFileUri } = require('../fileUri');

/** The language server's entry point. */
const LSP_SERVER = path.join(__dirname, '..', 'lsp', 'server.js');

/**
 * @typedef {Object} LspClient
 * @property {(method: string, params?: Object) => Promise<any>} request
 * @property {() => Promise<void>} ready Resolves once `initialize` answered and the index for the
 *   root is complete (`custom/indexReady`).
 * @property {() => Promise<void>} stop Shuts the server down (shutdown + exit, then a kill).
 * @property {() => boolean} alive False once the process has exited.
 * @property {number|undefined} pid The server process id.
 */

/**
 * Starts the language server for one root.
 * @param {Object} opts
 * @param {string} opts.root Absolute project root (the server's only workspace folder).
 * @param {(line: string) => void} opts.log Diagnostic lines (stderr).
 * @param {string} [opts.archiveCacheDir] Where the server may persist decoded archive names.
 * @param {string} [opts.serverPath] Override of the server entry point (tests).
 * @param {(code: number|null, signal: string|null, expected: boolean) => void} [opts.onExit] Called once
 *   when the process exits; `expected` is true after {@link LspClient.stop}.
 * @returns {LspClient}
 */
function startLspClient({ root, log, archiveCacheDir, serverPath = LSP_SERVER, onExit }) {
    // stdout ignored: the child's stdout must never reach the MCP stream. stderr is passed through to
    // our own stderr, which is the log.
    const child = fork(serverPath, ['--node-ipc'], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    child.stderr.on('data', (d) => log(`[lsp] ${String(d).trimEnd()}`));

    let nextId = 1;
    let exited = false;
    let stopping = false;
    const pending = new Map();
    const failAll = (reason) => {
        for (const p of pending.values()) p.reject(new Error(reason));
        pending.clear();
    };

    child.on('message', (/** @type {any} */ msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (typeof msg.method === 'string') {
            // A request from the server (client/registerCapability, workspace/configuration): answer null.
            if (msg.id !== undefined && msg.id !== null) child.send({ jsonrpc: '2.0', id: msg.id, result: null });
            return;
        }
        const waiter = pending.get(msg.id);
        if (!waiter) return;
        pending.delete(msg.id);
        if (msg.error) waiter.reject(new Error(msg.error.message || 'language server error'));
        else waiter.resolve(msg.result);
    });
    child.on('exit', (code, signal) => {
        exited = true;
        failAll(`the language server exited (${signal || `code ${code}`})`);
        if (onExit) onExit(code, signal, stopping);
    });
    child.on('error', (e) => log(`language server process error: ${e.message}`));

    const request = (method, params) => {
        if (exited) return Promise.reject(new Error('the language server is not running'));
        const id = nextId++;
        return new Promise((resolve, reject) => {
            pending.set(id, { resolve, reject });
            child.send({ jsonrpc: '2.0', id, method, params: params === undefined ? null : params });
        });
    };
    const notify = (method, params) => {
        if (!exited) child.send({ jsonrpc: '2.0', method, params: params === undefined ? null : params });
    };

    const rootUri = fsPathToFileUri(root);
    const initialized = request('initialize', {
        processId: process.pid,
        rootUri,
        capabilities: {},
        workspaceFolders: [{ uri: rootUri, name: path.basename(root) || root }],
        initializationOptions: archiveCacheDir ? { archiveCacheDir } : {}
    }).then(() => {
        notify('initialized', {});
        return request('custom/indexReady', { folders: [rootUri] });
    });

    // A failed start must not leave an unhandled rejection behind when nobody awaits ready() yet.
    initialized.catch(() => undefined);

    return {
        pid: child.pid,
        alive: () => !exited,
        request,
        ready: () => initialized.then(() => undefined),
        stop: async () => {
            if (exited) return;
            stopping = true;
            const exitedPromise = new Promise((resolve) => child.once('exit', resolve));
            try {
                await Promise.race([request('shutdown'), new Promise((resolve) => setTimeout(resolve, 2000))]);
                notify('exit');
            } catch (e) { /* already gone */ }
            const timer = setTimeout(() => { if (!exited) child.kill(); }, 2000);
            await exitedPromise;
            clearTimeout(timer);
        }
    };
}

module.exports = { startLspClient, LSP_SERVER };
