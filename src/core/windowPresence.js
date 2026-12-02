/**
 * @file windowPresence.js
 * @description Which VS Code windows can answer the XAE build confirmation (the MCP server asks the
 * user's window, design 2026-12-02-xae-confirm-in-vscode, section 1). Each window publishes a
 * presence file, `<dir>/windows/<pid>.json`, naming the workspace folders it has open and when it
 * was last focused; the server reads them and asks the window that owns the solution being built.
 *
 * Same stale rule as the unsaved-edit state (src/core/unsavedEdits.js): an entry counts only while
 * its process is alive AND its heartbeat is under {@link STALE_MS} old. The writer refreshes it
 * every {@link HEARTBEAT_MS}. An entry without `confirms: 1` (a window that cannot show the
 * confirmation) is ignored, so the server never asks a window that cannot answer.
 *
 * Deliberately free of `vscode`: the extension and the server both run it, and the harness runs it
 * under plain Node.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('./fsio');
const { mcpDir } = require('./mcpConfig');
const { isProcessAlive, pathKey, HEARTBEAT_MS, STALE_MS } = require('./unsavedEdits');

/** The presence format; a reader ignores an entry of another version. */
const PRESENCE_VERSION = 1;

/**
 * @typedef {Object} WindowPresence One window's entry.
 * @property {number} version {@link PRESENCE_VERSION}.
 * @property {number} pid The writing extension host's process id.
 * @property {number} heartbeat When it was last written (ms since the epoch).
 * @property {string[]} folders The window's workspace folders.
 * @property {number} focusedAt When the window was last focused (ms since the epoch).
 * @property {number} confirms 1: the window can show the build confirmation.
 */

/**
 * The folder holding every window's presence file.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
function presenceDir(env = process.env) {
    return path.join(mcpDir(env), 'windows');
}

/**
 * @param {string} dir
 * @param {number} pid
 * @returns {string}
 */
const presenceFile = (dir, pid) => path.join(dir, `${pid}.json`);

/**
 * Writes one window's entry (atomically: a reader never sees half a file).
 * @param {string} dir
 * @param {{pid: number, heartbeat: number, folders: string[], focusedAt: number}} s
 * @returns {void}
 */
function writePresence(dir, s) {
    fs.mkdirSync(dir, { recursive: true });
    /** @type {WindowPresence} */
    const entry = { version: PRESENCE_VERSION, pid: s.pid, heartbeat: s.heartbeat, folders: s.folders, focusedAt: s.focusedAt, confirms: 1 };
    writeFileAtomic(presenceFile(dir, s.pid), JSON.stringify(entry, null, 2));
}

/**
 * Removes one window's entry. Missing is fine.
 * @param {string} dir
 * @param {number} pid
 * @returns {void}
 */
function removePresence(dir, pid) {
    try { fs.rmSync(presenceFile(dir, pid), { force: true }); } catch (_) { /* best effort */ }
}

/**
 * The live entries: readable, of this format, able to confirm, their process alive and their
 * heartbeat fresh.
 * @param {string} dir
 * @param {{now?: number, isAlive?: (pid: number) => boolean}} [opts]
 * @returns {{entries: WindowPresence[], ignored: number}}
 */
function readLivePresence(dir, opts = {}) {
    const now = opts.now === undefined ? Date.now() : opts.now;
    const isAlive = opts.isAlive || isProcessAlive;
    /** @type {WindowPresence[]} */
    const entries = [];
    let ignored = 0;
    let names;
    try { names = fs.readdirSync(dir).filter(n => /^\d+\.json$/.test(n)); } catch (_) { return { entries, ignored }; }
    for (const name of names) {
        let entry;
        try { entry = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch (_) { ignored++; continue; }
        const fresh = entry && entry.version === PRESENCE_VERSION && Number.isFinite(entry.heartbeat)
            && now - entry.heartbeat < STALE_MS && entry.heartbeat - now < STALE_MS;
        if (!fresh || entry.confirms !== 1 || !Array.isArray(entry.folders) || !isAlive(entry.pid)) { ignored++; continue; }
        entries.push(entry);
    }
    return { entries, ignored };
}

/**
 * The window to ask about a solution: one whose folder equals or contains the solution's folder;
 * the most recently focused wins (a tie goes to the later heartbeat).
 * @param {WindowPresence[]} entries {@link readLivePresence}.
 * @param {string} slnPath
 * @returns {WindowPresence|null}
 */
function chooseWindow(entries, slnPath) {
    const target = pathKey(path.dirname(slnPath));
    /** @type {WindowPresence|null} */
    let best = null;
    for (const e of entries) {
        const match = e.folders.some(f => {
            if (typeof f !== 'string') return false;
            const k = pathKey(f);
            return k === target || target.startsWith(k.endsWith(path.sep) ? k : k + path.sep);
        });
        if (!match) continue;
        if (!best || e.focusedAt > best.focusedAt || (e.focusedAt === best.focusedAt && e.heartbeat > best.heartbeat)) best = e;
    }
    return best;
}

/**
 * Removes the entries of processes that are gone (a crashed window never removed its own).
 * @param {string} dir
 * @param {{isAlive?: (pid: number) => boolean}} [opts]
 * @returns {number} How many were removed.
 */
function prunePresence(dir, opts = {}) {
    const isAlive = opts.isAlive || isProcessAlive;
    let removed = 0;
    let names;
    try { names = fs.readdirSync(dir).filter(n => /^\d+\.json$/.test(n)); } catch (_) { return 0; }
    for (const name of names) {
        const pid = Number(name.slice(0, -'.json'.length));
        if (pid === process.pid || isAlive(pid)) continue;
        try { fs.rmSync(path.join(dir, name), { force: true }); removed++; } catch (_) { /* best effort */ }
    }
    return removed;
}

/**
 * Publishes this window's presence: at creation, on `focused()` and `foldersChanged()`, and every
 * `heartbeatMs`. `dispose()` removes the file and stops the timer.
 * @param {{dir: string, folders: () => string[], pid?: number, now?: () => number, heartbeatMs?: number, log?: (line: string) => void}} o
 * @returns {{focused: () => void, foldersChanged: () => void, dispose: () => void}}
 */
function createPresencePublisher(o) {
    const pid = o.pid || process.pid;
    const now = o.now || Date.now;
    const heartbeatMs = o.heartbeatMs || HEARTBEAT_MS;
    const log = o.log || (() => undefined);
    let focusedAt = 0;
    let disposed = false;

    const publish = () => {
        if (disposed) return;
        try {
            writePresence(o.dir, { pid, heartbeat: now(), folders: o.folders(), focusedAt });
        } catch (e) {
            log(`window presence could not be written: ${e && e.message}`);
        }
    };

    publish();
    const timer = setInterval(publish, heartbeatMs);
    if (timer && typeof timer.unref === 'function') timer.unref();

    return {
        focused: () => { focusedAt = now(); publish(); },
        foldersChanged: publish,
        dispose: () => {
            disposed = true;
            clearInterval(timer);
            removePresence(o.dir, pid);
        }
    };
}

module.exports = {
    PRESENCE_VERSION,
    presenceDir,
    presenceFile,
    writePresence,
    removePresence,
    readLivePresence,
    chooseWindow,
    prunePresence,
    createPresencePublisher
};
