/**
 * @file xaeConfirmResponder.js
 * @description This window's side of the XAE build confirmation (design 2026-12-02-xae-confirm-in-vscode,
 * section 4). It watches the shared confirm folder for requests addressed to this window's pid, writes
 * `received` for each at once, then asks the user one dialog at a time (oldest first) and writes `shown`
 * and the `answer` (src/core/xaeConfirm.js).
 *
 * vscode-free: the extension injects `showModal` (resolves true for "Build now") and `notify`.
 */

'use strict';

const fs = require('fs');
const x = require('./core/xaeConfirm');

const MESSAGE = (/** @type {string} */ what) => `An AI agent asks to build ${what} with the XAE Shell.`;
const DETAIL = 'Headless; it may take several minutes. It never activates or downloads to a PLC.';
const WITHDRAWN = 'That build request was already withdrawn; nothing was built.';

/**
 * @typedef {Object} ResponderOptions
 * @property {string} dir The confirm folder (`confirmDir()`).
 * @property {(message: string, detail: string) => Promise<boolean>} showModal True when the user chose to build.
 * @property {(message: string) => void} notify
 * @property {number} [pid] Defaults to this process.
 * @property {() => number} [now] Defaults to `Date.now`.
 * @property {number} [pollMs] Defaults to 1000.
 * @property {typeof fs.watch} [watch] Defaults to `fs.watch`.
 * @property {(line: string) => void} [log]
 */

/**
 * @param {ResponderOptions} o
 * @returns {{scan: () => Promise<void>, idle: () => Promise<void>, dispose: () => void}}
 */
function createXaeConfirmResponder(o) {
    const pid = o.pid || process.pid;
    const now = o.now || Date.now;
    const log = o.log || (() => undefined);
    let disposed = false;
    /** Ids this responder has received (so each is received and shown once). */
    const seen = new Set();
    /** @type {import('./core/xaeConfirm').ConfirmRequest[]} */
    const queue = [];
    /** @type {Promise<void> | null} */
    let pumping = null;
    /** @type {Promise<void> | null} */
    let scanning = null;
    let again = false;

    /** @param {import('./core/xaeConfirm').ConfirmRequest} req */
    const ask = async (req) => {
        if (disposed || !x.requestExists(o.dir, req.id) || now() >= req.expiresAt) return;
        x.writeShown(o.dir, req.id, pid);
        /** @type {'build'|'cancel'} */
        let answer = 'cancel';
        try {
            answer = (await o.showModal(MESSAGE(req.what), DETAIL)) ? 'build' : 'cancel';
        } catch (e) {
            log(`XAE confirmation dialog failed: ${e && /** @type {Error} */ (e).message}`);
        }
        if (disposed) return;
        if (!x.requestExists(o.dir, req.id)) { o.notify(WITHDRAWN); return; }
        x.writeAnswer(o.dir, req.id, pid, answer);
    };

    const pump = () => {
        if (pumping || !queue.length) return;
        const run = (async () => {
            while (queue.length && !disposed) {
                const req = /** @type {import('./core/xaeConfirm').ConfirmRequest} */ (queue.shift());
                try { await ask(req); } catch (e) { log(`XAE confirmation: ${e && /** @type {Error} */ (e).message}`); }
            }
        })();
        pumping = run;
        void run.then(() => { if (pumping === run) pumping = null; });
    };

    const pass = () => {
        if (disposed) return;
        try {
            x.pruneConfirm(o.dir, { now: now() });
            const list = x.listRequestsFor(o.dir, pid);
            const live = new Set(list.map(r => r.id));
            for (const id of seen) if (!live.has(id) && !queue.some(q => q.id === id)) seen.delete(id);
            for (const req of list) {
                if (seen.has(req.id) || now() >= req.expiresAt) continue;
                seen.add(req.id);
                x.writeReceived(o.dir, req.id, pid);
                queue.push(req);
            }
        } catch (e) {
            log(`XAE confirmation scan: ${e && /** @type {Error} */ (e).message}`);
        }
        pump();
    };

    const scan = () => {
        if (scanning) { again = true; return scanning; }
        scanning = (async () => {
            try {
                do { again = false; pass(); } while (again && !disposed);
            } finally { scanning = null; }
        })();
        return scanning;
    };

    /** @type {{close: () => void} | null} */
    let watcher = null;
    try {
        fs.mkdirSync(o.dir, { recursive: true });
        watcher = (o.watch || fs.watch)(o.dir, () => { void scan(); });
        if (watcher && typeof (/** @type {any} */ (watcher)).on === 'function') {
            /** @type {any} */ (watcher).on('error', (/** @type {Error} */ e) => log(`XAE confirmation watch: ${e && e.message}`));
        }
    } catch (e) {
        log(`XAE confirmation watch: ${e && /** @type {Error} */ (e).message}`);
    }
    const timer = setInterval(() => { void scan(); }, o.pollMs || 1000);
    if (timer && typeof timer.unref === 'function') timer.unref();

    return {
        scan,
        idle: async () => { while (pumping) { const p = pumping; await p; if (pumping === p) pumping = null; } },
        dispose: () => {
            if (disposed) return;
            disposed = true;
            clearInterval(timer);
            try { if (watcher) watcher.close(); } catch (_) { /* already closed */ }
        }
    };
}

module.exports = { createXaeConfirmResponder };
