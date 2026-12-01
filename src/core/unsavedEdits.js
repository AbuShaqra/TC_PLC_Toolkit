/**
 * @file unsavedEdits.js
 * @description The unsaved-edit state shared by the extension and the MCP server (roadmap R16,
 * phase 3). Each VS Code window publishes the files that hold work the disk does not — pending
 * Manual Sync edits, a dirty document — and every server write tool reads it first and refuses to
 * write a listed file (user decision, 2026-12-01: an agent never overwrites unsaved edits).
 *
 * One JSON file per window, `<dir>/unsaved-edits/<pid>.json`, so two windows never write the same
 * file. `<dir>` is `~/.tc-toolkit/mcp` (where the launcher's `config.json` goes), or the
 * `TC_TOOLKIT_MCP_DIR` environment variable when set (tests point it at a temporary folder).
 *
 * Stale is defined, not guessed: an entry counts only while its process is alive AND its heartbeat
 * is under {@link STALE_MS} old. The writer refreshes the heartbeat every {@link HEARTBEAT_MS} and on
 * every change, and removes its file when nothing is unsaved or the window closes. A window that
 * crashed leaves a file whose process is gone, which is ignored; with no live entry (no VS Code
 * running) nothing is listed and writes proceed.
 *
 * Deliberately free of `vscode`: the extension's publisher (src/unsavedEditsPublisher.js) and the
 * server (src/mcp/writeTools.js) both run it, and the harness runs it under plain Node.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeFileAtomic } = require('./fsio');

/** How often a window refreshes its heartbeat while it lists anything. */
const HEARTBEAT_MS = 30000;
/** An entry whose heartbeat is older than this is ignored (four missed heartbeats). */
const STALE_MS = 120000;
/** The state format; a reader ignores an entry of another version. */
const STATE_VERSION = 1;

/**
 * @typedef {Object} UnsavedFile
 * @property {string} path Absolute file path.
 * @property {'pending'|'dirty'} reason `pending`: Manual Sync edits not yet written; `dirty`: a
 *   document with unsaved changes.
 */

/**
 * @typedef {Object} WindowState One window's entry.
 * @property {number} version {@link STATE_VERSION}.
 * @property {number} pid The writing extension host's process id.
 * @property {number} heartbeat When it was last written (ms since the epoch).
 * @property {string} window What the window has open (its workspace folders), for messages.
 * @property {UnsavedFile[]} files
 */

/**
 * The folder holding every window's entry.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
function stateDir(env = process.env) {
    const base = env.TC_TOOLKIT_MCP_DIR ? path.resolve(env.TC_TOOLKIT_MCP_DIR) : path.join(os.homedir(), '.tc-toolkit', 'mcp');
    return path.join(base, 'unsaved-edits');
}

/**
 * One window's state file.
 * @param {string} dir {@link stateDir}.
 * @param {number} pid
 * @returns {string}
 */
const windowStateFile = (dir, pid) => path.join(dir, `${pid}.json`);

/**
 * Writes one window's entry (atomically: a reader never sees half a file).
 * @param {string} dir
 * @param {{pid: number, heartbeat: number, window: string, files: UnsavedFile[]}} state
 * @returns {void}
 */
function writeWindowState(dir, state) {
    fs.mkdirSync(dir, { recursive: true });
    /** @type {WindowState} */
    const entry = { version: STATE_VERSION, pid: state.pid, heartbeat: state.heartbeat, window: state.window, files: state.files };
    writeFileAtomic(windowStateFile(dir, state.pid), JSON.stringify(entry, null, 2));
}

/**
 * Removes one window's entry (nothing unsaved, or the window closes). Missing is fine.
 * @param {string} dir
 * @param {number} pid
 * @returns {void}
 */
function removeWindowState(dir, pid) {
    try { fs.rmSync(windowStateFile(dir, pid), { force: true }); } catch (_) { /* best effort */ }
}

/**
 * Whether a process runs. `EPERM` means it exists but belongs to someone else: alive.
 * @param {number} pid
 * @returns {boolean}
 */
function isProcessAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (e) {
        return !!(e && /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM');
    }
}

/**
 * The live entries: readable, of this format, their process alive and their heartbeat fresh.
 * @param {string} dir
 * @param {{now?: number, isAlive?: (pid: number) => boolean}} [opts]
 * @returns {{entries: WindowState[], ignored: number}} `ignored` counts dead, expired or unreadable entries.
 */
function readLiveStates(dir, opts = {}) {
    const now = opts.now === undefined ? Date.now() : opts.now;
    const isAlive = opts.isAlive || isProcessAlive;
    /** @type {WindowState[]} */
    const entries = [];
    let ignored = 0;
    let names;
    try { names = fs.readdirSync(dir).filter(n => /^\d+\.json$/.test(n)); } catch (_) { return { entries, ignored }; }
    for (const name of names) {
        let entry;
        try { entry = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch (_) { ignored++; continue; }
        const fresh = entry && entry.version === STATE_VERSION && Number.isFinite(entry.heartbeat)
            && now - entry.heartbeat < STALE_MS && entry.heartbeat - now < STALE_MS;
        if (!fresh || !Array.isArray(entry.files) || !isAlive(entry.pid)) { ignored++; continue; }
        entries.push(entry);
    }
    return { entries, ignored };
}

/**
 * The comparison key of a path: resolved, symbolic links followed where it exists, and case-folded on
 * Windows (TwinCAT projects are Windows projects; the editor and the server may spell a path differently).
 * @param {string} p
 * @returns {string}
 */
function pathKey(p) {
    let abs = path.resolve(p);
    try { abs = fs.realpathSync.native(abs); } catch (_) { /* gone or not yet there: as spelled */ }
    return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

/**
 * @typedef {Object} UnsavedHit
 * @property {string} file The listed file.
 * @property {'pending'|'dirty'} reason
 * @property {string} window The window that lists it.
 */

/**
 * Which of `targets` the live entries list. A target that is a folder also matches every listed file
 * below it (a folder delete would remove them).
 * @param {WindowState[]} entries {@link readLiveStates}.
 * @param {Array<{path: string, isFolder?: boolean}>} targets
 * @returns {UnsavedHit[]}
 */
function findUnsaved(entries, targets) {
    const keys = targets.map(t => ({ key: pathKey(t.path), isFolder: !!t.isFolder }));
    /** @type {UnsavedHit[]} */
    const hits = [];
    for (const entry of entries) {
        for (const f of entry.files) {
            if (!f || typeof f.path !== 'string') continue;
            const k = pathKey(f.path);
            const hit = keys.some(t => t.key === k || (t.isFolder && k.startsWith(t.key.endsWith(path.sep) ? t.key : t.key + path.sep)));
            if (hit) hits.push({ file: f.path, reason: f.reason === 'dirty' ? 'dirty' : 'pending', window: String(entry.window || `process ${entry.pid}`) });
        }
    }
    return hits;
}

/**
 * Removes the entries of processes that are gone (a crashed window never removed its own). Called by
 * the extension at activation; readers ignore such entries anyway.
 * @param {string} dir
 * @param {{isAlive?: (pid: number) => boolean}} [opts]
 * @returns {number} How many were removed.
 */
function pruneDeadStates(dir, opts = {}) {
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

module.exports = {
    HEARTBEAT_MS,
    STALE_MS,
    STATE_VERSION,
    stateDir,
    windowStateFile,
    writeWindowState,
    removeWindowState,
    isProcessAlive,
    readLiveStates,
    findUnsaved,
    pathKey,
    pruneDeadStates
};
