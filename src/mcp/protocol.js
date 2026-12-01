/**
 * @file protocol.js
 * @description The MCP protocol layer of the TC Toolkit MCP server (roadmap R16), hand-written and
 * dependency-free: newline-delimited JSON-RPC 2.0 over a pair of streams, the `initialize` handshake
 * with protocol-version negotiation, `ping`, `notifications/cancelled`, and the tools / resources /
 * prompts methods dispatched to a registry the caller supplies.
 *
 * Rules this layer keeps:
 *  - stdout carries protocol messages only; everything else goes to the injected `log` (stderr);
 *  - a tool that fails answers with a RESULT carrying `isError: true`; JSON-RPC errors are only for
 *    protocol faults (bad JSON, unknown method, bad params);
 *  - a request the client cancelled gets no response at all (the MCP cancellation rule); its handler
 *    sees `ctx.cancelled` turn true and may stop early, and the callbacks it gave `ctx.onCancelled`
 *    run at once (a long run stops its child process there). When the input ends, every request
 *    still in flight is cancelled the same way before `onClose`;
 *  - progress: a request whose `_meta.progressToken` is set gets `notifications/progress` for each
 *    `ctx.progress(...)` call, with a strictly increasing `progress`; without a token, nothing is sent;
 *  - a request id is a string or an integer; anything else (`null` included) is an invalid request
 *    (-32600), never a notification. Ids are told apart by type, so `77` and `"77"` are two requests;
 *  - before `initialize` only `ping` is served (others get -32600), and `initialize` is accepted once.
 *    A request after the `initialize` response but before `notifications/initialized` is served
 *    (lenient: the client has the server's answer by then);
 *  - a JSON-RPC batch (an array) is refused with -32600: no version this server negotiates has them.
 */

'use strict';

/**
 * The protocol versions this server speaks, newest first. The first is the one it offers.
 * `2025-03-26` is left out on purpose: it is the one version that requires receiving JSON-RPC batches
 * (added in it, removed again in `2025-06-18`), and this server does not take batches. A client asking
 * for it is answered with `2024-11-05` (which predates batching): SDKs of the 2025-03-26 era also speak
 * it, whereas they do not know `2025-06-18` and would disconnect.
 */
const SUPPORTED_PROTOCOL_VERSIONS = Object.freeze(['2025-06-18', '2024-11-05']);

/** JSON-RPC error codes used here. */
const RPC = Object.freeze({
    PARSE_ERROR: -32700,
    INVALID_REQUEST: -32600,
    METHOD_NOT_FOUND: -32601,
    INVALID_PARAMS: -32602,
    INTERNAL_ERROR: -32603,
    RESOURCE_NOT_FOUND: -32002
});

/** A protocol fault, answered as a JSON-RPC error (never used for a tool's own failure). */
class RpcError extends Error {
    /**
     * @param {number} code JSON-RPC error code.
     * @param {string} message
     */
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

/**
 * The version to answer `initialize` with: the client's own when this server speaks it, otherwise
 * the newest this server speaks (the client then decides whether it can continue); `2025-03-26`
 * gets `2024-11-05`.
 * @param {unknown} requested The client's `protocolVersion`.
 * @returns {string}
 */
function negotiateProtocolVersion(requested) {
    if (requested === '2025-03-26') return '2024-11-05';
    return typeof requested === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : SUPPORTED_PROTOCOL_VERSIONS[0];
}

/**
 * @typedef {Object} ToolContext What a tool handler is given besides its arguments.
 * @property {() => boolean} cancelled True once the client cancelled this request.
 * @property {(method: string, params?: Object) => Promise<any>} request Sends a request to the client.
 * @property {Object|null} clientCapabilities The capabilities the client declared in `initialize`.
 * @property {(fn: () => void) => void} onCancelled Runs `fn` once when the client cancels this request
 *   (or the connection closes while it runs); at once when that already happened.
 * @property {(message: string) => void} progress Sends `notifications/progress` when the request
 *   carried a progress token; a no-op otherwise.
 */

/**
 * @typedef {Object} McpRegistry What the server serves. Handlers may be async.
 * @property {{name: string, version: string}} serverInfo
 * @property {string} instructions Sent with the `initialize` result.
 * @property {() => Array<Object>} listTools Tool descriptors (`name`, `description`, `inputSchema`).
 * @property {(name: string, args: Object, ctx: ToolContext) => Promise<{text: string, isError?: boolean}>} callTool
 *   Throws {@link RpcError} only for an unknown tool; any other throw becomes an `isError` result.
 * @property {(ctx: ToolContext) => Promise<Array<Object>>|Array<Object>} listResources
 * @property {(uri: string, ctx: ToolContext) => Promise<{mimeType: string, text: string}|null>} readResource
 * @property {() => Array<Object>} listPrompts
 * @property {(name: string, args: Object) => {description: string, messages: Array<Object>}|null} getPrompt
 * @property {(ctx: ToolContext) => void} [onInitialized] Called on `notifications/initialized`.
 */

/**
 * Serves MCP on a pair of streams until the input ends.
 * @param {Object} opts
 * @param {NodeJS.ReadableStream} opts.input Where requests arrive (stdin).
 * @param {NodeJS.WritableStream} opts.output Where protocol messages go (stdout) — nothing else.
 * @param {McpRegistry} opts.registry
 * @param {(line: string) => void} opts.log Diagnostic lines (stderr).
 * @param {() => void} [opts.onClose] Called once the input ends.
 * @returns {{notify: (method: string, params?: Object) => void, request: (method: string, params?: Object) => Promise<any>,
 *   cancelAll: () => void}} `cancelAll` cancels every request in flight (a signal ends the server).
 */
function serveMcp({ input, output, registry, log, onClose }) {
    /** Requests in flight, by JSON-RPC id (stringified), for cancellation. */
    const inFlight = new Map();
    /** Our own requests to the client, awaiting a response. */
    const pending = new Map();
    let nextOwnId = 1;
    let clientCapabilities = null;
    let initialized = false;
    let buffer = '';
    /** The in-flight key of a request id: its type and value, so `77` and `"77"` stay apart. */
    const keyOf = (id) => `${typeof id}:${id}`;

    const send = (message) => { output.write(JSON.stringify(message) + '\n'); };
    const notify = (method, params) => send(params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params });
    const request = (method, params) => new Promise((resolve, reject) => {
        const id = `tc-toolkit-${nextOwnId++}`;
        pending.set(id, { resolve, reject });
        send(params === undefined ? { jsonrpc: '2.0', id, method } : { jsonrpc: '2.0', id, method, params });
    });

    /**
     * Marks one in-flight request cancelled and runs its cancel callbacks, once.
     * @param {{cancelled: boolean, listeners: Array<() => void>}} entry
     */
    const cancelEntry = (entry) => {
        if (entry.cancelled) return;
        entry.cancelled = true;
        for (const fn of entry.listeners.splice(0)) {
            try { fn(); } catch (e) { log(`cancel callback failed: ${e && e.message ? e.message : e}`); }
        }
    };

    /**
     * The context of one request.
     * @param {string} key Its in-flight key ('' for a notification).
     * @param {Object} [params] Its params (for `_meta.progressToken`).
     * @returns {ToolContext}
     */
    const contextFor = (key, params) => {
        const meta = params && params._meta;
        // MCP: a progress token is a string or a number (any number, not only an integer).
        const token = meta && (typeof meta.progressToken === 'string' || (typeof meta.progressToken === 'number' && Number.isFinite(meta.progressToken)))
            ? meta.progressToken : null;
        let step = 0;
        return {
            cancelled: () => !!(inFlight.get(key) && inFlight.get(key).cancelled),
            onCancelled: (fn) => {
                const entry = inFlight.get(key);
                if (!entry) return;
                if (entry.cancelled) { try { fn(); } catch (e) { /* reported by its owner */ } return; }
                entry.listeners.push(fn);
            },
            progress: (message) => {
                const entry = inFlight.get(key);
                if (token === null || !entry || entry.cancelled) return;
                notify('notifications/progress', { progressToken: token, progress: ++step, message });
            },
            request,
            clientCapabilities
        };
    };

    /**
     * Answers one request, unless it was cancelled meanwhile.
     * @param {string|number} id
     * @param {() => Promise<any>} work
     */
    async function answer(id, work) {
        const key = keyOf(id);
        const entry = { cancelled: false, listeners: [] };
        inFlight.set(key, entry);
        let message;
        try {
            message = { jsonrpc: '2.0', id, result: await work() };
        } catch (e) {
            const code = e instanceof RpcError ? e.code : RPC.INTERNAL_ERROR;
            if (!(e instanceof RpcError)) log(`internal error: ${e && e.stack ? e.stack : e}`);
            message = { jsonrpc: '2.0', id, error: { code, message: e && e.message ? e.message : String(e) } };
        } finally {
            inFlight.delete(key);
        }
        if (entry.cancelled) return;
        send(message);
    }

    /**
     * The handler of one request method.
     * @param {string} method
     * @param {Object} params
     * @param {string} key The request's in-flight key.
     * @returns {Promise<any>}
     */
    async function dispatch(method, params, key) {
        if (method !== 'ping') {
            if (method === 'initialize' && initialized) throw new RpcError(RPC.INVALID_REQUEST, 'Already initialized.');
            if (method !== 'initialize' && !initialized) throw new RpcError(RPC.INVALID_REQUEST, 'Not initialized: send initialize first.');
        }
        if (method === 'initialize') {
            initialized = true;
            clientCapabilities = (params && params.capabilities) || {};
        }
        const ctx = contextFor(key, params);
        switch (method) {
            case 'initialize':
                return {
                    protocolVersion: negotiateProtocolVersion(params && params.protocolVersion),
                    capabilities: {
                        tools: { listChanged: false },
                        resources: { listChanged: false, subscribe: false },
                        prompts: { listChanged: false }
                    },
                    serverInfo: registry.serverInfo,
                    instructions: registry.instructions
                };
            case 'ping':
                return {};
            case 'tools/list':
                return { tools: registry.listTools() };
            case 'tools/call': {
                if (!params || typeof params.name !== 'string') throw new RpcError(RPC.INVALID_PARAMS, 'tools/call needs a tool name.');
                const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
                let outcome;
                try {
                    outcome = await registry.callTool(params.name, args, ctx);
                } catch (e) {
                    if (e instanceof RpcError) throw e;
                    outcome = { text: e && e.message ? e.message : String(e), isError: true };
                }
                return { content: [{ type: 'text', text: outcome.text }], isError: !!outcome.isError };
            }
            case 'resources/list':
                return { resources: await registry.listResources(ctx) };
            case 'resources/templates/list':
                return { resourceTemplates: [] };
            case 'resources/read': {
                if (!params || typeof params.uri !== 'string') throw new RpcError(RPC.INVALID_PARAMS, 'resources/read needs a uri.');
                const r = await registry.readResource(params.uri, ctx);
                if (!r) throw new RpcError(RPC.RESOURCE_NOT_FOUND, `Resource not found: ${params.uri}`);
                return { contents: [{ uri: params.uri, mimeType: r.mimeType, text: r.text }] };
            }
            case 'prompts/list':
                return { prompts: registry.listPrompts() };
            case 'prompts/get': {
                if (!params || typeof params.name !== 'string') throw new RpcError(RPC.INVALID_PARAMS, 'prompts/get needs a prompt name.');
                const p = registry.getPrompt(params.name, params.arguments || {});
                if (!p) throw new RpcError(RPC.INVALID_PARAMS, `Unknown prompt: ${params.name}`);
                return p;
            }
            default:
                throw new RpcError(RPC.METHOD_NOT_FOUND, `Method not found: ${method}`);
        }
    }

    /**
     * Handles one parsed message: a request, a notification, or a response to our own request.
     * @param {any} msg
     */
    function handle(msg) {
        if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0') {
            send({ jsonrpc: '2.0', id: msg && msg.id !== undefined ? msg.id : null, error: { code: RPC.INVALID_REQUEST, message: 'Not a JSON-RPC 2.0 message.' } });
            return;
        }
        const hasId = msg.id !== undefined;
        const validId = typeof msg.id === 'string' || Number.isInteger(msg.id);
        if (typeof msg.method !== 'string') {
            // A response to one of our own requests.
            const waiter = typeof msg.id === 'string' ? pending.get(msg.id) : null;
            if (!waiter) return;
            pending.delete(msg.id);
            if (msg.error) waiter.reject(new Error(msg.error.message || 'client error'));
            else waiter.resolve(msg.result);
            return;
        }
        if (hasId && !validId) {
            send({ jsonrpc: '2.0', id: null, error: { code: RPC.INVALID_REQUEST, message: 'A request id must be a string or an integer.' } });
            return;
        }
        if (!hasId) {
            if (msg.method === 'notifications/cancelled') {
                const id = msg.params && msg.params.requestId;
                const entry = typeof id === 'string' || Number.isInteger(id) ? inFlight.get(keyOf(id)) : null;
                if (entry) cancelEntry(entry);
            } else if (msg.method === 'notifications/initialized') {
                if (registry.onInitialized) {
                    try { registry.onInitialized(contextFor('')); } catch (e) { log(`onInitialized failed: ${e.message}`); }
                }
            }
            // Any other notification needs no action.
            return;
        }
        answer(msg.id, () => dispatch(msg.method, msg.params || {}, keyOf(msg.id)));
    }

    /** Cancels every request in flight. */
    const cancelAll = () => { for (const entry of inFlight.values()) cancelEntry(entry); };

    input.setEncoding && input.setEncoding('utf8');
    input.on('data', (chunk) => {
        buffer += chunk;
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl).replace(/\r$/, '');
            buffer = buffer.slice(nl + 1);
            if (!line.trim()) continue;
            let msg;
            try {
                msg = JSON.parse(line);
            } catch (e) {
                send({ jsonrpc: '2.0', id: null, error: { code: RPC.PARSE_ERROR, message: 'Parse error.' } });
                continue;
            }
            handle(msg);
        }
    });
    input.on('end', () => {
        cancelAll();
        for (const w of pending.values()) w.reject(new Error('connection closed'));
        pending.clear();
        if (onClose) onClose();
    });

    return { notify, request, cancelAll };
}

module.exports = { serveMcp, negotiateProtocolVersion, RpcError, RPC, SUPPORTED_PROTOCOL_VERSIONS };
