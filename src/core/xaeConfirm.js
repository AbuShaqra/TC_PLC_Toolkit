/**
 * @file xaeConfirm.js
 * @description The request/answer exchange behind the XAE build confirmation (design
 * 2026-12-02-xae-confirm-in-vscode, section 2). The MCP server writes `<id>.request.json` into
 * `<mcp dir>/xae-confirm`, naming the window it asks; that window writes `<id>.received.json`
 * (it has the request), `<id>.shown.json` (the dialog is up) and `<id>.answer.json` (the user's
 * choice). The server polls and resolves with an outcome; it never throws for an unanswered
 * request, and it removes all four files on every path.
 *
 * The answer deadline is the request's `expiresAt`. {@link RECEIVED_TIMEOUT_MS} applies only until
 * a `received` (or `answer`) file appears.
 *
 * Deliberately free of `vscode`: the server and the extension both run it.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('./fsio');
const { mcpDir } = require('./mcpConfig');
const { isProcessAlive } = require('./unsavedEdits');

const CONFIRM_VERSION = 1;
const RECEIVED_TIMEOUT_MS = 15000;
const ANSWER_TIMEOUT_MS = 600000;
const POLL_MS = 250;
const ALIVE_CHECK_MS = 2000;

/** @typedef {{version:1, id:string, serverPid:number, windowPid:number, sln:string, what:string, createdAt:number, expiresAt:number}} ConfirmRequest */

const KINDS = ['request', 'received', 'shown', 'answer'];

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
function confirmDir(env = process.env) {
    return path.join(mcpDir(env), 'xae-confirm');
}

/**
 * @param {string} dir
 * @param {string} id
 * @param {string} kind
 * @returns {string}
 */
const fileOf = (dir, id, kind) => path.join(dir, `${id}.${kind}.json`);

/**
 * @param {string} file
 * @returns {any}
 */
function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

/**
 * @param {string} dir
 * @param {string} id
 * @returns {void}
 */
function removeAll(dir, id) {
    for (const k of KINDS) {
        try { fs.rmSync(fileOf(dir, id, k), { force: true }); } catch (_) { /* best effort */ }
    }
}

/**
 * Asks a window to confirm, and waits.
 * @param {{dir: string, windowPid: number, sln: string, what: string, cancelled: () => boolean,
 *   serverPid?: number, newId?: () => string, now?: () => number, sleep?: (ms: number) => Promise<void>,
 *   receivedTimeoutMs?: number, answerTimeoutMs?: number, pollMs?: number,
 *   isAlive?: (pid: number) => boolean, aliveCheckMs?: number}} o
 * @returns {Promise<{outcome: 'build'|'cancel'|'no-response'|'window-gone'|'timeout'|'cancelled', shown: boolean}>}
 */
async function askWindow(o) {
    const now = o.now || Date.now;
    const sleep = o.sleep || ((/** @type {number} */ ms) => new Promise(r => setTimeout(r, ms)));
    const receivedTimeoutMs = o.receivedTimeoutMs === undefined ? RECEIVED_TIMEOUT_MS : o.receivedTimeoutMs;
    const answerTimeoutMs = o.answerTimeoutMs === undefined ? ANSWER_TIMEOUT_MS : o.answerTimeoutMs;
    const pollMs = o.pollMs || POLL_MS;
    const isAlive = o.isAlive || isProcessAlive;
    const aliveCheckMs = o.aliveCheckMs === undefined ? ALIVE_CHECK_MS : o.aliveCheckMs;
    let lastAliveCheck = now();
    const id = (o.newId || crypto.randomUUID)();
    const createdAt = now();
    /** @type {ConfirmRequest} */
    const request = { version: CONFIRM_VERSION, id, serverPid: o.serverPid || process.pid, windowPid: o.windowPid,
        sln: o.sln, what: o.what, createdAt, expiresAt: createdAt + answerTimeoutMs };
    let shown = false;
    try {
        fs.mkdirSync(o.dir, { recursive: true });
        writeFileAtomic(fileOf(o.dir, id, 'request'), JSON.stringify(request, null, 2));
        let received = false;
        for (;;) {
            if (o.cancelled()) return { outcome: 'cancelled', shown };
            if (fs.existsSync(fileOf(o.dir, id, 'shown'))) shown = true;
            const answer = readJson(fileOf(o.dir, id, 'answer'));
            if (answer && answer.id === id && answer.windowPid === o.windowPid
                && (answer.answer === 'build' || answer.answer === 'cancel')) {
                return { outcome: answer.answer, shown };
            }
            if (!received && fs.existsSync(fileOf(o.dir, id, 'received'))) received = true;
            const t = now();
            if (!received && t - createdAt >= receivedTimeoutMs) return { outcome: 'no-response', shown };
            if (t >= request.expiresAt) return { outcome: 'timeout', shown };
            // A window that received the request and then died would otherwise be waited on until expiresAt.
            if (received && t - lastAliveCheck >= aliveCheckMs) {
                lastAliveCheck = t;
                if (!isAlive(o.windowPid)) return { outcome: 'window-gone', shown };
            }
            await sleep(pollMs);
        }
    } finally {
        removeAll(o.dir, id);
    }
}

/**
 * The requests addressed to a window, oldest first.
 * @param {string} dir
 * @param {number} pid
 * @returns {ConfirmRequest[]}
 */
function listRequestsFor(dir, pid) {
    let names;
    try { names = fs.readdirSync(dir).filter(n => n.endsWith('.request.json')); } catch (_) { return []; }
    /** @type {ConfirmRequest[]} */
    const out = [];
    for (const n of names) {
        const r = readJson(path.join(dir, n));
        if (r && r.version === CONFIRM_VERSION && typeof r.id === 'string' && r.windowPid === pid) out.push(r);
    }
    return out.sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * @param {string} dir
 * @param {string} id
 * @returns {boolean}
 */
function requestExists(dir, id) {
    return fs.existsSync(fileOf(dir, id, 'request'));
}

/**
 * @param {string} dir
 * @param {string} id
 * @param {string} kind
 * @param {Object} body
 * @returns {void}
 */
function writeReply(dir, id, kind, body) {
    fs.mkdirSync(dir, { recursive: true });
    writeFileAtomic(fileOf(dir, id, kind), JSON.stringify(Object.assign({ version: CONFIRM_VERSION, id, at: Date.now() }, body), null, 2));
}

/**
 * @param {string} dir
 * @param {string} id
 * @param {number} pid
 * @returns {void}
 */
function writeReceived(dir, id, pid) { writeReply(dir, id, 'received', { windowPid: pid }); }

/**
 * @param {string} dir
 * @param {string} id
 * @param {number} pid
 * @returns {void}
 */
function writeShown(dir, id, pid) { writeReply(dir, id, 'shown', { windowPid: pid }); }

/**
 * @param {string} dir
 * @param {string} id
 * @param {number} pid
 * @param {'build'|'cancel'} answer
 * @returns {void}
 */
function writeAnswer(dir, id, pid, answer) { writeReply(dir, id, 'answer', { windowPid: pid, answer }); }

/**
 * Removes every file of a request whose server is gone or whose deadline passed, and orphan
 * received/shown/answer files that have no request.
 * @param {string} dir
 * @param {{now?: number, isAlive?: (pid: number) => boolean}} [opts]
 * @returns {number} How many files were removed.
 */
function pruneConfirm(dir, opts = {}) {
    const now = opts.now === undefined ? Date.now() : opts.now;
    const isAlive = opts.isAlive || isProcessAlive;
    let names;
    try { names = fs.readdirSync(dir); } catch (_) { return 0; }
    let removed = 0;
    const ids = new Set();
    for (const n of names) {
        const m = /^(.+)\.(request|received|shown|answer)\.json$/.exec(n);
        if (m) ids.add(m[1]);
    }
    for (const id of ids) {
        const req = readJson(fileOf(dir, id, 'request'));
        const dead = !req || !Number.isFinite(req.expiresAt) || now >= req.expiresAt || !isAlive(req.serverPid);
        if (!dead) continue;
        for (const k of KINDS) {
            if (!names.includes(`${id}.${k}.json`)) continue;
            try { fs.rmSync(fileOf(dir, id, k), { force: true }); removed++; } catch (_) { /* best effort */ }
        }
    }
    return removed;
}

module.exports = {
    CONFIRM_VERSION, RECEIVED_TIMEOUT_MS, ANSWER_TIMEOUT_MS, POLL_MS, ALIVE_CHECK_MS,
    confirmDir, askWindow, listRequestsFor, requestExists,
    writeReceived, writeShown, writeAnswer, pruneConfirm
};
