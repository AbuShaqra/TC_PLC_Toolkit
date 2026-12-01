/**
 * @file unsavedEditsPublisher.js
 * @description Publishes this window's unsaved edits for the MCP server (roadmap R16, phase 3): the
 * files with pending Manual Sync edits and the dirty documents of PLC object and `.plcproj` files, as
 * this window's entry in the shared state (src/core/unsavedEdits.js). The server refuses to write a
 * listed file, so an agent never overwrites work the user has not saved.
 *
 * Written when the set changes (the caller says `changed()` on every event that may change it; an
 * unchanged set writes nothing) and every {@link HEARTBEAT_MS} while it lists anything, so a live
 * window's entry never expires. Nothing unsaved, or the window closing, removes the entry: a window
 * with nothing to protect leaves no file behind.
 *
 * vscode-free: the extension passes `collect` (src/extension wiring reads the pending-edit store and
 * `vscode.workspace.textDocuments`), so the harness runs the timing and file rules under plain Node.
 */

'use strict';

const { HEARTBEAT_MS, writeWindowState, removeWindowState } = require('./core/unsavedEdits');

/**
 * @typedef {Object} PublisherOptions
 * @property {string} dir The state folder (`stateDir()`).
 * @property {() => import('./core/unsavedEdits').UnsavedFile[]} collect This window's unsaved files now.
 * @property {() => string} window What the window has open, for the server's refusal message.
 * @property {number} [pid] Defaults to this process.
 * @property {() => number} [now] Defaults to `Date.now`.
 * @property {number} [heartbeatMs] Defaults to {@link HEARTBEAT_MS}.
 * @property {(line: string) => void} [log] Where a failed write is reported.
 */

/**
 * Creates the publisher. Call `changed()` on every event that may change the set, `dispose()` when
 * the window closes.
 * @param {PublisherOptions} options
 * @returns {{changed: () => void, heartbeat: () => void, dispose: () => void, published: () => string[]}}
 */
function createUnsavedEditsPublisher(options) {
    const pid = options.pid || process.pid;
    const now = options.now || Date.now;
    const heartbeatMs = options.heartbeatMs || HEARTBEAT_MS;
    const log = options.log || (() => undefined);
    /** The signature of what is on disk now ('' = no file). */
    let current = '';
    /** @type {string[]} */
    let paths = [];
    let lastWrite = 0;
    let disposed = false;

    /**
     * Writes or removes the entry. `force` rewrites an unchanged, non-empty set (the heartbeat).
     * @param {boolean} force
     */
    const publish = (force) => {
        if (disposed) return;
        let files;
        try { files = options.collect() || []; } catch (e) { log(`unsaved-edit state: ${e && e.message}`); return; }
        const sorted = files.slice().sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        const signature = sorted.map(f => `${f.reason}:${f.path}`).join('\n');
        try {
            if (sorted.length === 0) {
                if (current !== '') removeWindowState(options.dir, pid);
            } else if (force || signature !== current || now() - lastWrite >= heartbeatMs) {
                writeWindowState(options.dir, { pid, heartbeat: now(), window: options.window(), files: sorted });
                lastWrite = now();
            }
            current = signature;
            paths = sorted.map(f => f.path);
        } catch (e) {
            log(`unsaved-edit state could not be written: ${e && e.message}`);
        }
    };

    const timer = setInterval(() => { if (current !== '') publish(true); }, heartbeatMs);
    if (timer && typeof timer.unref === 'function') timer.unref();

    return {
        changed: () => publish(false),
        heartbeat: () => { if (current !== '') publish(true); },
        published: () => paths.slice(),
        dispose: () => {
            if (disposed) return;
            clearInterval(timer);
            if (current !== '') removeWindowState(options.dir, pid);
            current = '';
            paths = [];
            disposed = true;
        }
    };
}

module.exports = { createUnsavedEditsPublisher };
